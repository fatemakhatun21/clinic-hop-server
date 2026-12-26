import { resolveDepartment } from "./departments.js";
import { validFee } from "./fees.js";
import { ObjectId } from "mongodb";
import { provider } from "../payments/gateway.js";
import { client, db } from "../config/db.js";
import { individualAccount } from "../clinical-access.js";

const slots = db.collection("slots");
const visits = db.collection("appointments");
const users = db.collection("user");
const options = session => ({ session, projection: { _id: 1 } });
const transaction = work => client.withSession(session => session.withTransaction(async () => {
  const result = await work(session);
  // Denied attempts must also roll back the concurrency guard writes.
  if (typeof result === "number" && result >= 400) await session.abortTransaction();
  return result;
}));

export const eligible = { role: "operator", operatorVerified: true, suspended: { $ne: true } };
export const approved = { active: true, "approved.clinic": { $type: "string", $ne: "" },
  "approved.doctorName": { $type: "string", $ne: "" } };

// Legacy visits may have only a start time. Never reuse a linked slot or overlap a known visit.
export function conflict(slot) {
  return { status: { $ne: "cancelled" }, $or: [
    { slotId: slot._id },
    { startsAt: { $gte: slot.startsAt, $lt: slot.endsAt } },
    { startsAt: { $lt: slot.startsAt }, endsAt: { $gt: slot.startsAt } },
  ] };
}

async function release(filter, expired) {
  return transaction(async session => {
    const now = new Date();
    const visit = await visits.findOne(filter, { session, projection: {
      status: 1, slotId: 1, doctorId: 1, paymentRequired: 1, paymentStatus: 1, holdExpiresAt: 1,
    } });
    if (!visit) return 404;
    if (visit.status !== "pending" || (visit.paymentStatus && visit.paymentStatus !== "unpaid")) return 409;
    const payments = db.collection("payments");
    if (expired) {
      // Close the local hold without asserting the outcome of a potentially late gateway charge.
      await payments.updateMany({ appointmentId: visit._id, provider, status: "pending",
        reviewReason: { $exists: false } }, { $set: { reviewReason: "expired awaiting reconciliation",
        updatedAt: now }, $unset: { checkoutUrl: "" } }, { session });
    }
    if (await payments.findOne({ appointmentId: visit._id,
      ...(expired && { $or: [{ provider: { $ne: provider } }, { status: "paid" }] }),
      status: { $in: ["pending", "paid"] } }, options(session))) return 409;

    if (visit.paymentRequired || visit.holdExpiresAt) {
      if (visit.paymentStatus !== "unpaid" || !(visit.holdExpiresAt instanceof Date)) return 409;
      const slot = { _id: visit.slotId, doctorId: visit.doctorId, status: "held",
        appointmentId: visit._id, holdExpiresAt: visit.holdExpiresAt };
      if (await visits.findOne({ slotId: visit.slotId, _id: { $ne: visit._id },
        status: { $ne: "cancelled" } }, options(session))) return 409;
      const result = await slots.updateOne(slot, {
        $set: { status: "available", updatedAt: now }, $unset: { appointmentId: "", holdExpiresAt: "" },
      }, { session });
      if (!result.matchedCount) return 409;
    }
    await visits.updateOne({ _id: visit._id, status: "pending" }, { $set: {
      status: "cancelled", cancelledAt: now, updatedAt: now, cancellationReason: expired ? "expired" : "patient",
    } }, { session });
    return 200;
  });
}

export async function cancel(req, res) {
  const code = await release(req.ownedRecord, false);
  if (code !== 200) return res.sendStatus(code);
  res.json({ status: "cancelled" });
}

const due = () => ({ status: "pending", paymentRequired: true, paymentStatus: "unpaid",
  holdExpiresAt: { $lte: new Date() } });

let sweeping;
export async function expireReservations() {
  if (!sweeping) {
    sweeping = (async () => {
      // A cursor lets blocked payment attempts coexist with releasable holds.
      for await (const { _id } of visits.find(due(), { projection: { _id: 1 } })) {
        await release({ _id, ...due() }, true);
      }
    })().finally(() => { sweeping = undefined; });
  }
  return sweeping;
}

export async function startExpiry() {
  await visits.createIndex({ status: 1, holdExpiresAt: 1 });
  await expireReservations();
  setInterval(() => expireReservations().catch(() => console.error("Reservation cleanup failed")), 30000).unref();
}

export async function reserve(req, res) {
  const { slotId, version, symptoms, history = "", followUpOf } = req.body ?? {};
  if (typeof slotId !== "string" || !ObjectId.isValid(slotId) ||
      typeof version !== "string" || !Number.isFinite(Date.parse(version)) ||
      typeof symptoms !== "string" || !symptoms.trim() || symptoms.length > 1500 ||
      typeof history !== "string" || history.length > 2000 ||
      (followUpOf !== undefined && (typeof followUpOf !== "string" || !ObjectId.isValid(followUpOf))) ||
      Object.keys(req.body).some(k => !["slotId", "version", "symptoms", "history", "followUpOf"].includes(k))) {
    return res.sendStatus(400);
  }
  await expireReservations();
  const patientId = req.auth.userId;
  const result = await transaction(async session => {
    const slot = await slots.findOne({ _id: new ObjectId(slotId) }, { session });
    if (!slot) return 404;
    if (!validFee(slot.feeMinor) || slot.currency !== "BDT" || slot.status !== "available" || slot.appointmentId || slot.startsAt <= new Date() ||
        slot.updatedAt?.toISOString() !== version) return 409;
    const { doctorId, startsAt, endsAt, feeMinor, currency, mode } = slot;
    if (!individualAccount(doctorId)) return 403;
    const source = followUpOf && new ObjectId(followUpOf);
    if (source && !await visits.findOne({ _id: source, patientId, doctorId, status: "completed",
      "followUp.recommendedAt": { $type: "date" }, startsAt: { $lt: startsAt } }, options(session))) return 404;

    // Serialize with scheduling, verification, role changes and other bookings by this patient.
    const profile = await db.collection("operatorProfiles").findOneAndUpdate(
      { _id: doctorId, ...approved }, { $inc: { scheduleVersion: 1 } },
      { session, projection: { "approved.doctorName": 1, "approved.specialization": 1, "approved.departmentSlug": 1, "approved.clinic": 1 } });
    if (!profile) return 409;
    const departmentSlug = await resolveDepartment(profile.approved, session, { booking: true });
    if (departmentSlug === false) return 409;
    if (!(await users.updateOne({ _id: doctorId, ...eligible },
      { $inc: { bookingVersion: 1 } }, { session })).matchedCount) return 409;
    if (!(await users.updateOne({ _id: patientId, role: "patient", suspended: { $ne: true } },
      { $inc: { bookingVersion: 1 } }, { session })).matchedCount ||
      !await db.collection("session").findOne({ _id: req.sessionId, userId: patientId,
        expiresAt: { $gt: new Date() } }, options(session))) return 403;

    if (await visits.findOne({ $and: [{ $or: [{ doctorId }, { patientId }] }, conflict(slot)] }, options(session))) return 409;
    const now = new Date();
    const holdExpiresAt = new Date(Math.min(+startsAt, +now + 15 * 60000));
    if (holdExpiresAt <= now) return 409;
    const _id = new ObjectId();
    const claim = await slots.updateOne({ _id: slot._id, status: "available", appointmentId: { $exists: false },
      startsAt: { $gt: now }, updatedAt: slot.updatedAt },
    { $set: { status: "held", appointmentId: _id, holdExpiresAt, updatedAt: now } }, { session });
    if (!claim.matchedCount) return 409;
    const { doctorName, specialization, clinic } = profile.approved;
    const summary = { _id, status: "pending", paymentStatus: "unpaid", holdExpiresAt, feeMinor, currency };
    await visits.insertOne({ ...summary, slotId: slot._id, doctorId, patientId, doctorName, clinic,
      ...(source && { followUpOf: source }),
      ...(departmentSlug && { departmentSlug }), ...(specialization && { specialty: specialization }), startsAt, endsAt, mode, paymentRequired: true,
      sharedHistory: history.trim(), symptomLogs: [{ text: symptoms.trim(), recordedAt: now }],
      createdAt: now, updatedAt: now }, { session });
    return summary;
  });
  if (typeof result === "number") return res.sendStatus(result);
  res.status(201).json(result);
}
