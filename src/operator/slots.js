import { Router } from "express";
import { ObjectId } from "mongodb";
import { client, db } from "../config/db.js";

import { validFee } from "../booking/fees.js";

const slots = db.collection("slots");
const appointments = db.collection("appointments");
export const schedule = Router();

function parseSlot(body) {
  if (!body || Object.keys(body).some(key => !["date", "start", "end", "feeMinor", "mode"].includes(key))) return;
  const { date, start, end, feeMinor, mode } = body;
  if (![date, start, end].every(value => typeof value === "string") || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      ![start, end].every(value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)) ||
      !validFee(feeMinor) ||
      !["online", "in_person"].includes(mode)) return;
  const day = new Date(date);
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date) return;
  const startsAt = new Date(date + "T" + start + ":00+06:00");
  const endsAt = new Date(date + "T" + end + ":00+06:00");
  if (startsAt <= new Date() || endsAt <= startsAt) return;
  return { startsAt, endsAt, mode, feeMinor, currency: "BDT" };
}

schedule.get("/", async (req, res) => {
  const rows = await slots.find({ doctorId: req.auth.userId, endsAt: { $gt: new Date() } }, {
    projection: { startsAt: 1, endsAt: 1, mode: 1, feeMinor: 1, clinic: 1, status: 1 },
  }).sort({ startsAt: 1 }).toArray();
  // A slot can still be in the schedule until its end but cannot be booked after its start.
  const now = new Date();
  res.json(rows.map(row => row.status === "available" && row.startsAt <= now
    ? { ...row, status: "expired" } : row));
});

async function changeSlot(req, res) {
  const doctorId = req.auth.userId;
  const remove = req.method === "DELETE";
  const values = remove ? null : parseSlot(req.body);
  if (!remove && !values) return res.sendStatus(400);
  if (req.params.id && !ObjectId.isValid(req.params.id)) return res.sendStatus(400);
  const id = req.params.id && new ObjectId(req.params.id);
  const result = await client.withSession(session => session.withTransaction(async () => {
    // A shared write makes overlapping range checks serialize even across server processes.
    const profile = await db.collection("operatorProfiles").findOneAndUpdate(
      { _id: doctorId, active: true }, { $inc: { scheduleVersion: 1 } },
      { session, projection: { "approved.clinic": 1, "approved.doctorName": 1 } },
    );
    const user = await db.collection("user").findOne(
      { _id: doctorId, role: "operator", operatorVerified: true, suspended: { $ne: true } },
      { session, projection: { name: 1 } });
    if (!user || !profile?.approved?.clinic) return 403;
    const now = new Date();
    if (id) {
      const slot = await slots.findOne({ _id: id, doctorId }, { session });
      if (!slot) return 404;
      if (slot.status !== "available" || slot.startsAt <= now || slot.appointmentId ||
          await appointments.findOne({ slotId: id, status: { $ne: "cancelled" } }, { session, projection: { _id: 1 } })) return 409;
      if (remove) {
        await slots.deleteOne({ _id: id, doctorId, status: "available" }, { session });
        return 204;
      }
    }
    if (values.startsAt <= now) return 400;
    const overlap = { doctorId, startsAt: { $lt: values.endsAt }, endsAt: { $gt: values.startsAt } };
    if (id) overlap._id = { $ne: id };
    if (await slots.findOne(overlap, { session, projection: { _id: 1 } })) return 409;
    const data = { ...values, doctorId, doctorName: profile.approved.doctorName || user.name,
      clinic: profile.approved.clinic, updatedAt: now };
    if (id) {
      await slots.updateOne({ _id: id, doctorId, status: "available" }, { $set: data }, { session });
      return 204;
    }
    const { insertedId } = await slots.insertOne({ ...data, status: "available", createdAt: now }, { session });
    return { id: insertedId };
  }));
  if (typeof result === "number") return res.sendStatus(result);
  res.status(201).json(result);
}

schedule.post("/", changeSlot);
schedule.put("/:id", changeSlot);
schedule.delete("/:id", changeSlot);
