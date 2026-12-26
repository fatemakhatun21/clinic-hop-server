import { db } from "../config/db.js";

const visits = db.collection("appointments");
export const clinicalFields = {
  "documents.notes.text": 1, "documents.notes.issuedAt": 1,
  "documents.prescription.text": 1, "documents.prescription.issuedAt": 1,
  "prescriptionAmendments.text": 1, "prescriptionAmendments.reason": 1,
  "prescriptionAmendments.issuedAt": 1, "followUp.date": 1, "followUp.instructions": 1,
  "followUp.recommendedAt": 1, followUpOf: 1,
};

// The original stays at its legacy path. Array order is the immutable version chain.
export function versions(visit) {
  const original = visit.documents?.prescription;
  if (!(original?.issuedAt instanceof Date)) return [];
  return [original, ...(visit.prescriptionAmendments ?? [])].map(({ text, issuedAt, reason }, i) =>
    ({ version: i + 1, text, issuedAt, reason }));
}

export function patientRecord(visit) {
  const { _id, startsAt, doctorName, specialty, mode, clinic, status, followUpOf } = visit;
  const notes = visit.documents?.notes;
  return { _id, startsAt, doctorName, specialty, mode, clinic, status, followUpOf,
    prescriptions: versions(visit),
    ...(notes?.issuedAt instanceof Date && { notes: { text: notes.text, issuedAt: notes.issuedAt } }),
    ...(status === "completed" && visit.followUp?.recommendedAt instanceof Date &&
      { followUp: visit.followUp, doctorId: visit.doctorId }) };
}

const eligible = { $or: [
  { paymentStatus: "paid" },
  { paymentRequired: { $ne: true }, paymentStatus: { $exists: false }, feeMinor: { $not: { $gt: 0 } } },
] };
const validText = (value, max) => typeof value === "string" && value.trim() && value.length <= max;

async function write(req, res, conditions, change) {
  const result = await visits.updateOne({ ...req.assigned, ...eligible, ...conditions },
    { ...change, $currentDate: { updatedAt: true } });
  if (result.matchedCount) return res.sendStatus(204);
  const owned = await visits.findOne(req.assigned, { projection: { _id: 1 } });
  res.sendStatus(owned ? 409 : 404);
}

export async function amend(req, res) {
  const { version, text, reason } = req.body ?? {};
  if (!Number.isSafeInteger(version) || version < 1 || !validText(text, 5000) ||
      !validText(reason, 500) || Object.keys(req.body).length !== 3) return res.sendStatus(400);
  const previous = version === 1 ? "documents.prescription" : "prescriptionAmendments." + (version - 2);
  return write(req, res, {
    status: { $in: ["completed", "in_progress"] },
    "documents.prescription.issuedAt": { $type: "date" },
    [previous + ".issuedAt"]: { $type: "date" },
    [previous + ".text"]: { $ne: text.trim() },
    ["prescriptionAmendments." + (version - 1)]: { $exists: false },
  }, { $push: { prescriptionAmendments: {
    text: text.trim(), reason: reason.trim(), authorId: req.auth.userId, issuedAt: new Date(),
  } } });
}

export async function recommend(req, res) {
  const { date, instructions } = req.body ?? {};
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Dhaka" }).format(new Date());
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= today ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      !validText(instructions, 1500) || Object.keys(req.body).length !== 2) return res.sendStatus(400);
  return write(req, res, { status: "completed", followUp: { $exists: false },
    startsAt: { $lt: new Date(date + "T00:00:00+06:00") } },
  { $set: { followUp: { date, instructions: instructions.trim(), authorId: req.auth.userId, recommendedAt: new Date() } } });
}

export async function reusablePrescription(req, res) {
  const visit = await visits.findOne({ ...req.assigned, ...eligible, status: "in_progress",
    followUpOf: { $type: "objectId" }, "documents.prescription": { $exists: false } },
  { projection: { patientId: 1, followUpOf: 1 } });
  if (!visit) return res.sendStatus(404);
  const source = await visits.findOne({ _id: visit.followUpOf, doctorId: req.auth.userId,
    patientId: visit.patientId, status: "completed", "followUp.recommendedAt": { $type: "date" } },
  { projection: clinicalFields });
  const latest = source && versions(source).at(-1);
  if (!latest) return res.sendStatus(404);
  res.json({ text: latest.text, version: latest.version });
}
