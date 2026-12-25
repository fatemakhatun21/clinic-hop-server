import { Router } from "express";
import { db } from "./config/db.js";

// Both mounts require a live JWT. Only the signed-in account can be read or edited.
export const personalProfile = Router();
const owner = req => ({ _id: req.auth.userId, role: req.auth.role, suspended: { $ne: true } });

const profileFields = { name: 1, email: 1, image: 1, phone: 1, bio: 1 };
personalProfile.get("/", async (req, res) => {
  const user = await db.collection("user").findOne(owner(req), { projection: profileFields });
  if (!user) return res.sendStatus(404);
  res.json(user);
});

personalProfile.patch("/", async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length ||
      Object.entries(body).some(([key, value]) => !["name", "phone", "bio", "image"].includes(key) || typeof value !== "string")) {
    return res.sendStatus(400);
  }
  const changes = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, value.trim()]));
  const { name, phone, bio, image } = changes;
  if ((name !== undefined && (!name || name.length > 100)) || bio?.length > 500 ||
      (phone && (!/^\+?[\d ()-]{7,24}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, "")))) ||
      (image !== undefined && (image.length > 500 || !/^https:\/\/i\.ibb\.co\/[\w./-]+$/.test(image)))) {
    return res.sendStatus(400);
  }
  const user = await db.collection("user").findOneAndUpdate(
    owner(req),
    { $set: { ...changes, updatedAt: new Date() } },
    { projection: profileFields, returnDocument: "after" },
  );
  if (!user) return res.sendStatus(403);
  res.json(user);
});

personalProfile.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Unable to complete the profile request." });
});
