import { personalProfile } from "../personal-profile.js";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../config/db.js";
import { requireJwt, requireRole } from "../middlewares/authorization.js";
import { downloadDocument } from "../operator/visits.js";
import { reserve, cancel } from "../booking/reservations.js";
import { rateLimit } from "express-rate-limit";
import { checkout, readPayment } from "../payments/service.js";
import { withAppointments } from "../payments/presentation.js";
import { sendReceipt } from "./receipt.js";
import { requireIndividual } from "../clinical-access.js";
import { clinicalFields, patientRecord } from "../operator/medical-records.js";

export const patient = Router();
patient.use(requireJwt, requireRole("patient"));
// Payment results and receipts also carry appointment metadata.
patient.use(["/overview", "/appointments", "/history", "/payments"], requireIndividual);

const visits = db.collection("appointments");
const payments = db.collection("payments");
const visitFields = { feeMinor: 1, currency: 1, paymentStatus: 1, holdExpiresAt: 1, cancellationReason: 1, "documents.prescription.issuedAt": 1, "documents.notes.issuedAt": 1, doctorName: 1, specialty: 1, clinic: 1, mode: 1, startsAt: 1, status: 1 };
const paymentFields = { provider: 1, verifiedAt: 1, reviewReason: 1, appointmentId: 1, transactionId: 1, createdAt: 1, paidAt: 1, currency: 1, amountMinor: 1, status: 1 };
const upcoming = () => ({ startsAt: { $gte: new Date() }, status: { $in: ["pending", "confirmed"] } });

patient.get("/overview", async (req, res) => {
  const patientId = req.auth.userId;
  const future = { patientId, ...upcoming() };
  const [next, scheduled, completed, paid, recent] = await Promise.all([
    visits.findOne(future, { sort: { startsAt: 1 }, projection: visitFields }),
    visits.countDocuments(future),
    visits.countDocuments({ patientId, status: "completed" }),
    payments.countDocuments({ patientId, status: "paid" }),
    payments.findOne({ patientId }, { sort: { createdAt: -1 }, projection: paymentFields }),
  ]);
  const [latest] = await withAppointments(recent ? [recent] : [], patientId);
  res.json({ next, scheduled, completed, paid, recent: latest ?? null });
});

async function list(req, res, collection, filter, projection, sort) {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
  const items = await collection.find({ patientId: req.auth.userId, ...filter }, { projection })
    .sort(sort).skip((page - 1) * 10).limit(11).toArray();
  if (collection === visits) {
    const completed = items.filter(item => item.status === "completed");
    if (completed.length) {
      const reviews = await db.collection("reviews").find({
        patientId: req.auth.userId, appointmentId: { $in: completed.map(item => item._id) },
      }, { projection: { appointmentId: 1, rating: 1 } }).toArray();
      for (const item of completed) item.rating = reviews.find(r => r.appointmentId.equals(item._id))?.rating;
    }
  }
  const pageItems = items.slice(0, 10);
  res.json({ items: collection === payments ? await withAppointments(pageItems, req.auth.userId) : pageItems,
    hasMore: items.length > 10 });
}

patient.post("/appointments", reserve);

patient.get("/history", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
  const issued = { $type: "date" };
  const records = await visits.find({ patientId: req.auth.userId, $or: [
    { status: "completed" },
    { status: "in_progress", "documents.prescription.issuedAt": issued },
    { status: "in_progress", "documents.notes.issuedAt": issued },
  ] }, { projection: { ...clinicalFields, doctorId: 1, doctorName: 1, specialty: 1, mode: 1,
    clinic: 1, startsAt: 1, status: 1 } }).sort({ startsAt: -1, _id: -1 }).skip((page - 1) * 10).limit(11).toArray();
  res.json({ items: records.slice(0, 10).map(patientRecord), hasMore: records.length > 10 });
});

patient.get("/appointments", (req, res) => {
  const view = req.query.view ?? "all";
  if (!["all", "upcoming", "completed", "cancelled"].includes(view)) return res.sendStatus(400);
  const filter = view === "upcoming" ? upcoming() : view === "all" ? {} : { status: view };
  return list(req, res, visits, filter, visitFields, { startsAt: view === "upcoming" ? 1 : -1, _id: -1 });
});

patient.get("/payments", (req, res) =>
  list(req, res, payments, {}, paymentFields, { createdAt: -1, _id: -1 }));

patient.param("id", (req, res, next, value) => {
  if (!ObjectId.isValid(value)) return res.sendStatus(400);
  req.ownedRecord = { _id: new ObjectId(value), patientId: req.auth.userId };
  next();
});

patient.get("/appointments/:id/documents/:type", downloadDocument);

patient.patch("/appointments/:id/cancel", cancel);

patient.post("/appointments/:id/review", async (req, res) => {
  const { rating, comment, publish } = req.body ?? {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof comment !== "string" ||
      comment.length > 400 || typeof publish !== "boolean" || Object.keys(req.body).length !== 3 ||
      (publish && (!comment.trim() || /@|https?:|\d{5}/i.test(comment)))) return res.sendStatus(400);
  const visit = await visits.findOne(req.ownedRecord, { projection: { status: 1 } });
  if (!visit) return res.sendStatus(404);
  if (visit.status !== "completed") return res.sendStatus(409);
  try {
    await db.collection("reviews").insertOne({ appointmentId: visit._id, patientId: req.auth.userId,
      rating, comment: comment.trim(), publish, createdAt: new Date() });
    res.status(201).json({ rating });
  } catch (error) {
    if (error.code === 11000) return res.sendStatus(409);
    throw error;
  }
});

const paymentLimit = rateLimit({ windowMs: 60000, limit: 12, keyGenerator: req => String(req.auth.userId) });
patient.post("/appointments/:id/checkout", paymentLimit, checkout);
patient.get("/payments/:id", readPayment);
patient.post("/payments/:id/verify", paymentLimit, readPayment);

patient.get("/payments/:id/receipt", async (req, res) => {
  const payment = await payments.findOne({ ...req.ownedRecord, status: "paid" }, { projection: paymentFields });
  if (!payment || payment.reviewReason || (payment.provider && !(payment.verifiedAt instanceof Date))) return res.sendStatus(404);
  const [receipt] = await withAppointments([payment], req.auth.userId);
  sendReceipt(res, receipt, req.auth.userId);
});

patient.use("/profile", personalProfile);

patient.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Unable to complete the patient request." });
});
