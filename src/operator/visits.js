import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../config/db.js";
import { sendClinicalPdf } from "./clinical-pdf.js";

const visits = db.collection("appointments");
export const queue = Router();
const open = ["pending", "confirmed", "in_progress"];
const earlyStartMs = 15 * 60 * 1000;
const types = ["prescription", "notes"];

queue.get("/", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
  const history = req.query.view === "history";
  const items = await visits.aggregate([
    { $match: { doctorId: req.auth.userId, status: { $in: history ? ["completed", "cancelled"] : open } } },
    { $sort: { startsAt: history ? -1 : 1, _id: 1 } },
    { $skip: (page - 1) * 20 }, { $limit: 21 },
    { $lookup: { from: db.collection("user").collectionName, localField: "patientId", foreignField: "_id", as: "patient",
      pipeline: [{ $project: { name: 1 } }] } },
    { $project: { patientName: { $first: "$patient.name" }, startsAt: 1, status: 1, attendance: 1, mode: 1, clinic: 1,
      paymentStatus: 1, holdExpiresAt: 1, paymentRequired: 1, feeMinor: 1 } },
  ]).toArray();
  res.json({ items: items.slice(0, 20), more: items.length > 20, serverTime: new Date(), earlyStartMs });
});

queue.param("id", (req, res, next, value) => {
  if (!ObjectId.isValid(value)) return res.sendStatus(400);
  req.assigned = { _id: new ObjectId(value), doctorId: req.auth.userId };
  next();
});

queue.get("/:id", async (req, res) => {
  const visit = await visits.findOne({ ...req.assigned, status: { $in: [...open, "completed"] } }, {
    projection: { sharedHistory: 1, "symptomLogs.text": 1, "symptomLogs.recordedAt": 1,
      "documents.notes.text": 1, "documents.notes.issuedAt": 1,
      "documents.prescription.text": 1, "documents.prescription.issuedAt": 1 },
  });
  if (!visit) return res.sendStatus(404);
  res.json(visit);
});

// Apply the eligibility test to the write itself, including completion and document changes.
const careEligible = { $or: [
  { paymentRequired: { $ne: true }, paymentStatus: { $exists: false }, feeMinor: { $not: { $gt: 0 } } },
  { paymentStatus: "paid", status: { $in: ["confirmed", "in_progress"] } },
] };

async function update(req, res, conditions, changes) {
  const result = await visits.updateOne({ ...req.assigned, ...careEligible, ...conditions }, {
    $set: { ...changes, updatedAt: new Date() },
  });
  if (result.matchedCount) return res.sendStatus(204);
  const owned = await visits.findOne(req.assigned, { projection: { _id: 1 } });
  res.sendStatus(owned ? 409 : 404);
}

queue.patch("/:id", async (req, res) => {
  const action = req.body?.action;
  if (!action || Object.keys(req.body).length !== 1) return res.sendStatus(400);
  if (["present", "absent"].includes(action)) {
    return update(req, res, { status: { $in: ["pending", "confirmed"] } }, { attendance: action });
  }
  if (action === "start") {
    const visit = await visits.findOne(req.assigned, { projection: { status: 1 } });
    if (!visit) return res.sendStatus(404);
    if (!["pending", "confirmed"].includes(visit.status)) return res.sendStatus(409);
    const now = new Date();
    const conditions = { status: visit.status, attendance: "present",
      startsAt: { $type: "date", $lte: new Date(now.getTime() + earlyStartMs) } };

    return update(req, res, conditions, {
      bookingStatus: visit.status, status: "in_progress", startedAt: now,
    });
  }
  if (action === "complete") {
    return update(req, res, { status: "in_progress",
      $and: types.map(type => ({ $or: [
        { ["documents." + type]: { $exists: false } },
        { ["documents." + type + ".issuedAt"]: { $type: "date" } },
      ] })),
    }, { status: "completed", completedAt: new Date() });
  }
  res.sendStatus(400);
});

queue.put("/:id/documents/:type", async (req, res) => {
  const { type } = req.params;
  const { text, issue } = req.body ?? {};
  if (!types.includes(type) || typeof issue !== "boolean" || typeof text !== "string" ||
      !text.trim() || text.length > 5000 || Object.keys(req.body).length !== 2) return res.sendStatus(400);
  const path = "documents." + type;
  const document = { text: text.trim(), authorId: req.auth.userId, updatedAt: new Date() };
  if (issue) document.issuedAt = new Date();
  return update(req, res, { status: "in_progress", [path + ".issuedAt"]: { $exists: false } },
    { [path]: document });
});

queue.delete("/:id/documents/:type", async (req, res) => {
  const { type } = req.params;
  if (!types.includes(type)) return res.sendStatus(400);
  const path = "documents." + type;
  const result = await visits.updateOne({
    ...req.assigned, ...careEligible, status: "in_progress",
    [path]: { $exists: true }, [path + ".issuedAt"]: { $exists: false },
  }, { $unset: { [path]: "" }, $set: { updatedAt: new Date() } });
  res.sendStatus(result.modifiedCount ? 204 : 404);
});

queue.get("/:id/documents/:type", downloadDocument);

export async function downloadDocument(req, res) {
  const { id, type } = req.params;
  if (!ObjectId.isValid(id) || !types.includes(type)) return res.sendStatus(400);
  const owner = req.auth.role === "patient" ? "patientId" : "doctorId";
  const visit = await visits.findOne({
    _id: new ObjectId(id), [owner]: req.auth.userId, status: { $in: ["in_progress", "completed"] },
    ["documents." + type + ".issuedAt"]: { $type: "date" },
  }, { projection: { doctorName: 1, specialty: 1, clinic: 1, mode: 1, patientId: 1, startsAt: 1,
    ["documents." + type + ".text"]: 1, ["documents." + type + ".issuedAt"]: 1 } });
  if (!visit) return res.sendStatus(404);
  const patient = visit.patientId && await db.collection("user").findOne(
    { _id: visit.patientId }, { projection: { name: 1, _id: 0 } });
  res.set("Access-Control-Expose-Headers", "Content-Disposition");
  res.set("Cache-Control", "private, no-store");
  sendClinicalPdf(res, visit, type, patient?.name);
}
