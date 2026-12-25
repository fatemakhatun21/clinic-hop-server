import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../config/db.js";
import { requireJwt, requireRole } from "../middlewares/authorization.js";
import { downloadDocument } from "../operator/visits.js";
import { reserve, cancel } from "../booking/reservations.js";
import { rateLimit } from "express-rate-limit";
import { checkout, readPayment } from "../payments/service.js";
import { sendReceipt } from "./receipt.js";

export const patient = Router();
patient.use(requireJwt, requireRole("patient"));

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
  res.json({ next, scheduled, completed, paid, recent });
});

async function list(req, res, collection, filter, projection, sort) {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return res.sendStatus(400);
  const items = await collection.find({ patientId: req.auth.userId, ...filter }, { projection })
    .sort(sort).skip((page - 1) * 10).limit(11).toArray();
  res.json({ items: items.slice(0, 10), hasMore: items.length > 10 });
}

patient.post("/appointments", reserve);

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

const paymentLimit = rateLimit({ windowMs: 60000, limit: 12, keyGenerator: req => String(req.auth.userId) });
patient.post("/appointments/:id/checkout", paymentLimit, checkout);
patient.get("/payments/:id", readPayment);
patient.post("/payments/:id/verify", paymentLimit, readPayment);

patient.get("/payments/:id/receipt", async (req, res) => {
  const payment = await payments.findOne({ ...req.ownedRecord, status: "paid" }, { projection: paymentFields });
  if (!payment || (payment.provider && !(payment.verifiedAt instanceof Date))) return res.sendStatus(404);
  sendReceipt(res, payment);
});

const profileFields = { name: 1, email: 1, image: 1, phone: 1, bio: 1 };
patient.get("/profile", async (req, res) => {
  const user = await db.collection("user").findOne({ _id: req.auth.userId }, { projection: profileFields });
  if (!user) return res.sendStatus(404);
  res.json(user);
});

patient.patch("/profile", async (req, res) => {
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
    { _id: req.auth.userId, role: "patient", suspended: { $ne: true } },
    { $set: { ...changes, updatedAt: new Date() } },
    { projection: profileFields, returnDocument: "after" },
  );
  if (!user) return res.sendStatus(403);
  res.json(user);
});

patient.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Unable to complete the patient request." });
});
