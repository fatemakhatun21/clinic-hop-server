import express from "express";
import { rateLimit } from "express-rate-limit";
import { db } from "./config/db.js";
import { origins } from "./config/auth.js";
import { requireJwt, requireRole } from "./middlewares/authorization.js";

export const community = express.Router();
const tickets = db.collection("supportTickets");

community.get("/feedback", async (req, res) => {
  const [summary] = await db.collection("appointments").aggregate([
    { $match: { status: "completed" } },
    { $project: { patientId: 1 } },
    { $lookup: { from: db.collection("reviews").collectionName, localField: "_id",
      foreignField: "appointmentId", as: "review", pipeline: [
        { $match: { rating: { $in: [1, 2, 3, 4, 5] } } },
        { $project: { patientId: 1, rating: 1, publish: 1, comment: 1, createdAt: 1 } },
      ] } },
    { $set: { review: { $first: "$review" } } },
    { $facet: {
      consultations: [{ $count: "total" }],
      ratings: [
        { $match: { $expr: { $eq: ["$patientId", "$review.patientId"] } } },
        { $group: { _id: null, total: { $sum: 1 }, positive: { $sum: { $cond: [{ $gte: ["$review.rating", 4] }, 1, 0] } } } },
      ],
      reviews: [
        { $match: { $expr: { $eq: ["$patientId", "$review.patientId"] },
          "review.publish": true, "review.comment": { $type: "string", $ne: "" } } },
        { $sort: { "review.createdAt": -1, _id: -1 } }, { $limit: 10 },
        { $project: { _id: 0, quote: "$review.comment", rating: "$review.rating" } },
      ],
    } },
  ]).toArray();
  const ratings = summary.ratings[0];
  res.set("Cache-Control", "no-store").json({ completed: summary.consultations[0]?.total ?? 0,
    ratings: ratings?.total ?? 0, satisfaction: ratings ? Math.round(1000 * ratings.positive / ratings.total) / 10 : null,
    reviews: summary.reviews });
});

community.post("/support", rateLimit({ windowMs: 60000, limit: 5 }),
  express.json({ limit: "12kb", inflate: false }), async (req, res) => {
    if (!origins.includes(req.get("origin"))) return res.sendStatus(403);
    const limits = { name: [2, 80], email: [3, 254], subject: [5, 120], message: [10, 2000] };
    const data = {};
    if (Object.keys(req.body ?? {}).length !== 4) return res.sendStatus(400);
    for (const [key, [min, max]] of Object.entries(limits)) {
      const value = req.body[key];
      if (typeof value !== "string" || value.trim().length < min || value.length > max) return res.sendStatus(400);
      data[key] = value.trim();
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return res.sendStatus(400);
    const { insertedId } = await tickets.insertOne({ ...data, status: "open", createdAt: new Date() });
    res.set("Cache-Control", "no-store").status(201).json({ ticket: insertedId });
  });

community.get("/support", requireJwt, requireRole("admin"), async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
  const items = await tickets.find({}, { projection: { name: 1, email: 1, subject: 1, message: 1, createdAt: 1, status: 1 } })
    .sort({ _id: -1 }).skip((page - 1) * 20).limit(21).toArray();
  res.json({ items: items.slice(0, 20), hasMore: items.length > 20 });
});

community.use((error, req, res, next) => res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 503));
