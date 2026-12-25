import { validFee } from "../booking/fees.js";
import { ObjectId } from "mongodb";
import { randomBytes } from "node:crypto";
import { client, db } from "../config/db.js";
import { eligible, approved, conflict } from "../booking/reservations.js";
import { callbackOrigin, evidence, hosted, initiate, provider } from "./gateway.js";

const payments = db.collection("payments");
const visits = db.collection("appointments");
const slots = db.collection("slots");
const users = db.collection("user");
const atomic = work => client.withSession(session => session.withTransaction(async () => {
  const result = await work(session);
  if (result.code || result.url) await session.abortTransaction();
  return result;
}));
const pending = { status: "pending", paymentStatus: "unpaid", paymentRequired: true };
const project = { transactionId: 1, appointmentId: 1, amountMinor: 1, currency: 1,
  status: 1, verifiedAt: 1, reviewReason: 1, createdAt: 1, provider: 1, paidAt: 1 };

async function lockReservation(visit, session) {
  if (!visit || visit.status !== "pending" || visit.paymentStatus !== "unpaid" || !visit.paymentRequired ||
      visit.currency !== "BDT" || !(visit.holdExpiresAt > new Date()) || !(visit.startsAt > new Date())) return;
  const { patientId, doctorId, slotId } = visit;
  // Serialize with booking, scheduling, role changes, verification and suspension.
  const guard = { $inc: { bookingVersion: 1 } };
  const profile = await db.collection("operatorProfiles").updateOne({ _id: doctorId, ...approved },
    { $inc: { scheduleVersion: 1 } }, { session });
  if (!profile.matchedCount || !(await users.updateOne({ _id: doctorId, ...eligible }, guard, { session })).matchedCount) return;
  const patient = await users.findOneAndUpdate({ _id: patientId, role: "patient", suspended: { $ne: true } },
    guard, { session, projection: { name: 1, email: 1, phone: 1 } });
  if (!patient) return;
  const slot = await slots.findOne({ _id: slotId, doctorId, appointmentId: visit._id, status: "held",
    startsAt: visit.startsAt, endsAt: visit.endsAt, mode: visit.mode, holdExpiresAt: visit.holdExpiresAt,
    feeMinor: visit.feeMinor, currency: "BDT" }, { session });
  if (!slot || await visits.findOne({ _id: { $ne: visit._id },
    $and: [{ $or: [{ doctorId }, { patientId }] }, conflict(slot)] }, { session, projection: { _id: 1 } })) return;
  return patient;
}

export async function checkout(req, res) {
  const billing = req.body;
  if (!billing || Object.keys(billing).length !== 3 ||
      !["address", "city", "postcode"].every(k => typeof billing[k] === "string" &&
        billing[k].trim() && billing[k].length <= 50 && !/[\x00-\x1f]/.test(billing[k])) ||
      !/^\d{4}$/.test(billing.postcode)) return res.sendStatus(400);
  const attempt = await atomic(async session => {
    const visit = await visits.findOne(req.ownedRecord, { session });
    if (!visit) return { code: 404 };
    const patient = await lockReservation(visit, session);
    if (!patient) return { code: 409 };
    if (!await db.collection("session").findOne({ _id: req.sessionId, userId: patient._id,
      expiresAt: { $gt: new Date() } }, { session })) return { code: 401 };
    if (typeof patient.phone !== "string" || !/^\+?\d{7,15}$/.test(patient.phone.replace(/[ ()-]/g, ""))) {
      return { code: 422, field: "phone" };
    }
    if (!patient.email || patient.email.length > 50) return { code: 422, field: "email" };
    try { callbackOrigin(); } catch { return { code: 503 }; }
    if (!validFee(visit.feeMinor)) return { code: 400 };
    const appointmentId = visit._id;
    const existing = await payments.findOne({ appointmentId, $or: [
      { status: { $in: ["pending", "paid"] } }, { reviewReason: { $exists: true } },
    ] }, { session, sort: { reviewReason: -1 } });
    if (existing) {
      if (existing.status === "pending" && !existing.reviewReason && existing.provider === provider &&
          existing.patientId.equals(patient._id) && existing.amountMinor === visit.feeMinor &&
          existing._id.equals(visit.paymentAttemptId) && hosted(existing.checkoutUrl)) return { url: existing.checkoutUrl };
      return { code: 409 };
    }
    const payment = { _id: new ObjectId(), transactionId: "CH" + randomBytes(14).toString("hex"),
      provider, appointmentId, patientId: visit.patientId, amountMinor: visit.feeMinor, currency: "BDT",
      status: "pending", createdAt: new Date(), expiresAt: visit.holdExpiresAt };
    const claim = await visits.updateOne({ ...req.ownedRecord, ...pending, holdExpiresAt: { $gt: new Date() } },
      { $set: { paymentAttemptId: payment._id, updatedAt: new Date() } }, { session });
    if (!claim.matchedCount) return { code: 409 };
    await payments.insertOne(payment, { session });
    return { payment, patient };
  });
  if (attempt.field) return res.status(422).json({ field: attempt.field });
  if (attempt.code) return res.sendStatus(attempt.code);
  if (attempt.url) return res.json({ url: attempt.url });
  const { payment, patient } = attempt;
  // Never perform external side effects inside a retryable transaction.
  let url;
  try {
    url = await initiate(payment, patient, billing);
  } catch {
    await payments.updateOne({ _id: payment._id, status: "pending", reviewReason: { $exists: false } },
      { $set: { reviewReason: "initialization uncertain", updatedAt: new Date() } });
    return res.sendStatus(503);
  }
  const saved = await payments.updateOne({ _id: payment._id, status: "pending", reviewReason: { $exists: false },
    expiresAt: { $gt: new Date() } }, { $set: { updatedAt: new Date(), ...(url ? { checkoutUrl: url } : { status: "failed" }) } });
  if (!url) return res.sendStatus(502);
  if (!saved.matchedCount) return res.sendStatus(409);
  res.status(201).json({ url });
}

export async function reconcile(payment, validationId) {
  if (payment.status === "paid") return payment;
  const proof = await evidence(payment.transactionId, validationId);
  if (!proof) return null;
  return atomic(async session => {
    const current = await payments.findOne({ _id: payment._id }, { session });
    if (["paid", "refunded"].includes(current.status)) return current;
    const now = new Date();
    const save = fields => payments.findOneAndUpdate({ _id: current._id },
      { $set: { ...fields, updatedAt: now }, $unset: { checkoutUrl: "" } }, { session, returnDocument: "after" });
    if (proof.status !== "validated") {
      if (current.status !== "pending" || current.reviewReason) return current;
      return save({ status: proof.status });
    }
    const trace = { riskLevel: proof.risk === "0" ? 0 : 1, validationId: proof.validationId, bankId: proof.bankId, receivedMinor: proof.amountMinor,
      receivedCurrency: typeof proof.currency === "string" ? proof.currency.slice(0, 5) : null };
    const review = reviewReason => save({ ...trace, reviewReason, status: "pending" });
    if (proof.currencyMismatch || proof.amountMinor !== current.amountMinor || proof.currency !== "BDT" || current.currency !== "BDT" ||
        (proof.reference && proof.reference !== String(current.appointmentId))) return review("amount or reference mismatch");
    if (proof.risk !== "0" || !proof.bankId) return review("risk or incomplete evidence");
    if (current.reviewReason === "expired awaiting reconciliation") return review("late payment");
    if (current.reviewReason && current.reviewReason !== "initialization uncertain") return current;
    const visit = await visits.findOne({ _id: current.appointmentId, patientId: current.patientId }, { session });
    if (current.status !== "pending" || !current._id.equals(visit?.paymentAttemptId) ||
        !validFee(current.amountMinor) || visit.feeMinor !== current.amountMinor || current.expiresAt <= now ||
        !await lockReservation(visit, session)) return review("late or ineligible payment");
    if (await payments.findOne({ appointmentId: current.appointmentId, _id: { $ne: current._id },
      $or: [{ status: "paid" }, { reviewReason: { $exists: true } }] }, { session })) return review("another payment requires review");
    const verifiedAt = new Date();
    if (visit.holdExpiresAt <= verifiedAt) return review("late payment");
    const claim = await slots.updateOne({ _id: visit.slotId, appointmentId: visit._id, status: "held",
      holdExpiresAt: { $gt: verifiedAt } }, { $set: { status: "booked", updatedAt: verifiedAt },
      $unset: { holdExpiresAt: "" } }, { session });
    if (!claim.matchedCount) return review("slot conflict");
    const confirmed = await visits.updateOne({ _id: visit._id, ...pending, paymentAttemptId: current._id },
      { $set: { status: "confirmed", paymentStatus: "paid", confirmedAt: verifiedAt, updatedAt: verifiedAt },
        $unset: { holdExpiresAt: "" } }, { session });
    if (!confirmed.matchedCount) throw new Error("Reservation changed");
    return payments.findOneAndUpdate({ _id: current._id }, {
      $set: { ...trace, status: "paid", paidAt: verifiedAt, verifiedAt, updatedAt: verifiedAt },
      $unset: { checkoutUrl: "", reviewReason: "" },
    }, { session, returnDocument: "after" });
  });
}

export async function readPayment(req, res) {
  const filter = { ...req.ownedRecord, provider };
  const payment = await payments.findOne(filter);
  if (!payment) return res.sendStatus(404);
  if (req.method === "POST" && payment.status === "pending") {
    try { await reconcile(payment); } catch { return res.sendStatus(503); }
  }
  res.json(await payments.findOne(filter, { projection: project }));
}
