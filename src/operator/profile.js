import { resolveDepartment } from "../booking/departments.js";
import express from "express";
import sharp from "sharp";
import { rateLimit } from "express-rate-limit";
import { db } from "../config/db.js";

const profiles = db.collection("operatorProfiles");
const fields = ["specialization", "qualifications", "clinic", "location", "bio", "licenseNumber"];
const files = ["license", "certificate"];

export async function profile(req, res) {
  const record = await profiles.findOne({ _id: req.auth.userId }, {
    projection: { "application.license": 0, "application.certificate": 0, "approved.license": 0, "approved.certificate": 0 },
  });
  const data = record?.application ?? record?.approved ?? {};
  res.json({
    details: Object.fromEntries([...fields, "experience", "departmentSlug"].map(key => [key, data[key] ?? ""])),
    reviewReason: record?.reviewStatus === "rejected" ? record.reviewReason : undefined,
    reviewStatus: record?.reviewStatus ?? "not submitted",
    verified: req.auth.operatorVerified && record?.active === true && !!record.approved?.clinic,
  });
}

async function scan(file) {
  if (!file?.size || file.size > 4 * 1024 * 1024) throw new Error();
  const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 20000000, failOn: "warning" });
  const metadata = await image.metadata();
  if (!["jpeg", "png"].includes(metadata.format) || file.type !== "image/" + metadata.format || metadata.pages > 1) throw new Error();
  return image.rotate().resize(2400, 2400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
}

export const submitProfile = [
  rateLimit({ windowMs: 900000, limit: 10, legacyHeaders: false, standardHeaders: "draft-8" }),
  express.raw({ type: "multipart/form-data", limit: "9mb", inflate: false }),
  async (req, res) => {
    const application = {};
    try {
      if (!Buffer.isBuffer(req.body)) return res.sendStatus(415);
      const form = await new Response(req.body, { headers: { "Content-Type": req.get("content-type") } }).formData();
      const allowed = [...fields, "experience", "departmentSlug", ...files];
      if ([...form.keys()].some(key => !allowed.includes(key) || form.getAll(key).length !== 1)) return res.sendStatus(400);
      for (const field of fields) {
        const value = form.get(field)?.trim();
        if (!value || value.length > (field === "bio" ? 1500 : 180)) return res.sendStatus(400);
        application[field] = value;
      }
      if (!/^\d{1,2}$/.test(form.get("experience")) || Number(form.get("experience")) > 80) return res.sendStatus(400);
      application.experience = Number(form.get("experience"));
      if (form.has("departmentSlug")) {
        const slug = form.get("departmentSlug");
        if (typeof slug !== "string" || !slug.trim() || slug.length > 80) return res.sendStatus(400);
        application.departmentSlug = slug;
      }
      for (const field of files) application[field] = await scan(form.get(field));
    } catch {
      return res.sendStatus(400);
    }
    const slug = await resolveDepartment(application);
    if (slug === false) return res.sendStatus(400);
    if (slug) application.departmentSlug = slug;
    const user = await db.collection("user").findOne({ _id: req.auth.userId }, { projection: { name: 1 } });
    application.doctorName = user.name;
    // Only admin review may replace approved or change active.
    await profiles.updateOne({ _id: req.auth.userId }, {
      $set: { application, reviewStatus: "pending", submittedAt: new Date() },
    }, { upsert: true });
    res.json({ reviewStatus: "pending" });
  },
];

export async function requireActiveProfile(req, res, next) {
  const record = await profiles.findOne({ _id: req.auth.userId, active: true }, { projection: { "approved.clinic": 1 } });
  if (!record?.approved?.clinic) return res.sendStatus(403);
  next();
}
