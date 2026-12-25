// Called only after patient-smoke redirects MongoDB handles to isolated collections.
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

export async function checkBooking({ db, base, register }) {
  const patient = await register("patient");
  const other = await register("patient");
  const doctor = await register("operator");
  const admin = await register("patient");
  const users = db.collection("user");
  const visits = db.collection("appointments");
  const slots = db.collection("slots");
  const profiles = db.collection("operatorProfiles");
  await users.updateOne({ _id: admin.id }, { $set: { role: "admin" } });
  await users.updateOne({ _id: doctor.id }, { $set: { operatorVerified: true } });
  const approved = { doctorName: "Directory 00", clinic: "Test clinic", specialization: "Neurology",
    location: "Dhaka", qualifications: "Test", licenseNumber: "PRIVATE" };
  const profile = { active: true, reviewStatus: "approved", approved };
  await profiles.insertOne({ _id: doctor.id, ...profile });
  for (let i = 1; i <= 12; i++) {
    const _id = new ObjectId();
    await users.insertOne({ _id, role: "operator", operatorVerified: true, email: _id + "@example.org" });
    await profiles.insertOne({ _id, ...profile, approved: { ...approved, doctorName: "Directory " + String(i).padStart(2, "0") } });
  }

  async function api(path, who, body, expected = 200, method = body ? "POST" : "GET") {
    const res = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined,
      headers: { "Content-Type": "application/json", Authorization: who ? "Bearer " + who.token : "" } });
    if (!expected) return res.status;
    assert.equal(res.status, expected, method + " " + path + " returned " + res.status);
    if (res.ok && expected !== 204) return res.json();
  }
  const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const slot = { date, start: "10:00", end: "10:30", feeMinor: 53000, mode: "online" };
  const { id } = await api("slots", doctor, slot, 201);
  await api("slots", doctor, { ...slot, start: "10:30", end: "11:00", mode: "in_person", feeMinor: 80000 }, 201);
  const { checkAssistant } = await import("./assistant-checks.mjs");
  await checkAssistant({ base, patient, other, doctor, db });
  const detail = "doctors/" + doctor.id;
  const directory = "doctors?name=Directory&specialty=neuro&department=neurology&city=dhaka";
  const first = await api(directory + "&sort=name-asc");
  assert.equal(first.total, 13);
  assert.equal(first.doctors.length, 12);
  assert.equal(first.doctors[0].name, "Directory 00");
  assert.equal((await api(directory + "&sort=name-asc&page=2")).doctors[0].name, "Directory 12");
  const price = await api(directory + "&minFee=700&maxFee=800&sort=fee-desc");
  assert.equal(price.total, 1);
  assert.equal(price.doctors[0].feeMinor, 80000);
  assert.equal((await api(directory + "&maxFee=400")).total, 0);
  assert.equal((await api("doctors?sort=rating-desc")).doctors[0].rating, 4);
  for (const query of ["page=0", "city=a&city=b", "sort=bad", "minFee=-1", "maxFee=1.001",
    "unknown=1", "department=missing", "minFee=2&maxFee=1"]) await api("doctors?" + query, null, null, 400);
  const past = new Date(Date.now() - 86400000);
  await slots.insertOne({ doctorId: doctor.id, doctorName: approved.doctorName, clinic: approved.clinic,
    startsAt: past, endsAt: new Date(+past + 1800000), updatedAt: past, mode: "online",
    status: "available", feeMinor: 1000, currency: "BDT" });
  const original = await api(detail);
  assert.ok(!JSON.stringify(original).includes("PRIVATE"));
  assert.equal(original.doctor.rating, null);
  assert.deepEqual(original.slots.map(s => s.mode), ["online", "in_person"]);
  console.log("PASS live filters, fees, ratings, pagination, validation and private projections");

  const path = "patient/appointments";
  const body = { slotId: id, version: original.slots[0].version, symptoms: "Private symptom", history: "Private history" };
  await api(path, null, body, 401);
  for (const account of [doctor, admin]) await api(path, account, body, 403);
  for (const patch of [{ slotId: "bad" }, { symptoms: " " }, { feeMinor: 1 }, { patientId: other.id },
    { status: "confirmed" }, { doctorId: doctor.id }]) await api(path, patient, { ...body, ...patch }, 400);
  await api(path, patient, { ...body, slotId: new ObjectId() }, 404);
  await api("slots/" + id, doctor, { ...slot, feeMinor: 54000 }, 204, "PUT");
  await api(path, patient, body, 409);
  body.version = (await api(detail)).slots[0].version;
  const race = await Promise.all([patient, other].map(who => api(path, who, body, null)));
  assert.deepEqual([...race].sort(), [201, 409]);
  const [winner, loser] = race[0] === 201 ? [patient, other] : [other, patient];
  await api(path, winner, body, 409);
  await api("slots/" + id, doctor, slot, 409, "PUT");
  assert.equal((await api(detail)).slots.length, 1);
  const visit = (await api(path, winner)).items[0];
  assert.deepEqual([visit.status, visit.paymentStatus, visit.feeMinor], ["pending", "unpaid", 54000]);
  assert.equal((await api("operator/appointments", doctor)).items[0]._id, visit._id);
  const audit = await api("admin/appointments?q=" + visit._id, admin);
  assert.equal(audit.rows[0].paymentStatus, "unpaid");
  assert.ok(!JSON.stringify(audit).includes("Private symptom"));
  const record = "operator/appointments/" + visit._id;
  assert.equal((await api(record, doctor)).symptomLogs[0].text, body.symptoms);
  await api(record, doctor, { action: "present" }, 204, "PATCH");
  await api(record, doctor, { action: "start" }, 409, "PATCH");
  assert.equal(await db.collection("payments").countDocuments({ appointmentId: new ObjectId(visit._id) }), 0);
  const parallel = new ObjectId();
  const source = await slots.findOne({ _id: new ObjectId(id) });
  await slots.insertOne({ _id: parallel, doctorId: new ObjectId(first.doctors[1].id), doctorName: first.doctors[1].name,
    clinic: approved.clinic, startsAt: source.startsAt, endsAt: source.endsAt, feeMinor: 10000, currency: "BDT",
    status: "available", updatedAt: source.updatedAt, mode: "in_person" });
  await api(path, winner, { ...body, slotId: parallel, version: source.updatedAt }, 409);
  const cancel = path + "/" + visit._id + "/cancel";
  await api(cancel, loser, {}, 404, "PATCH");
  await api(cancel, winner, {}, 200, "PATCH");
  await api(cancel, winner, {}, 409, "PATCH");
  console.log("PASS role, ownership, price, stale slot, booking race, dashboards, unpaid start denial and cancellation");

  body.version = (await api(detail)).slots[0].version;
  const held = await api(path, winner, body, 201);
  const _id = new ObjectId(held._id);
  const elapsed = { $set: { holdExpiresAt: new Date(0) } };
  await slots.updateOne({ appointmentId: _id }, elapsed);
  await visits.updateOne({ _id }, elapsed);
  const refreshed = await api(detail);
  assert.equal(refreshed.slots.length, 2);
  assert.equal((await visits.findOne({ _id })).cancellationReason, "expired");
  body.version = refreshed.slots[0].version;
  for (const patch of [{ suspended: true }, { suspended: false, operatorVerified: false }]) {
    await users.updateOne({ _id: doctor.id }, { $set: patch });
    await api(detail, null, null, 404);
    await api(path, winner, body, 409);
  }
  await users.updateOne({ _id: doctor.id }, { $set: { operatorVerified: true } });
  await profiles.updateOne({ _id: doctor.id }, { $set: { active: false } });
  await api(path, winner, body, 409);
  await profiles.updateOne({ _id: doctor.id }, { $set: { active: true } });
  const confirmedId = new ObjectId();
  const linkedSlot = await slots.findOne({ _id: new ObjectId(id) });
  // A legacy confirmed record must block booking even if the slot still says available.
  await visits.insertOne({ _id: confirmedId, patientId: loser.id, doctorId: doctor.id, doctorName: approved.doctorName,
    slotId: linkedSlot._id, startsAt: linkedSlot.startsAt, status: "confirmed", createdAt: new Date() });
  await api(path, winner, body, 409);
  await api(path + "/" + confirmedId + "/cancel", winner, {}, 404, "PATCH");
  await api(path + "/" + confirmedId + "/cancel", loser, {}, 409, "PATCH");
  assert.equal((await api(detail)).slots.length, 1);
  console.log("PASS expiry, rebooking, suspended and unverified exclusion, confirmed reservation protection");

  const adjacent = (await api(detail)).slots[0];
  const next = { ...body, slotId: adjacent.id, version: adjacent.version };
  const editRace = await Promise.all([
    api(path, winner, next, null),
    api("slots/" + adjacent.id, doctor, { ...slot, start: "10:30", end: "11:00" }, null, "PUT"),
  ]);
  assert.ok(["201,409", "409,204"].includes(editRace.join(",")));
  if (editRace[0] === 201) {
    const booked = await visits.findOne({ slotId: new ObjectId(adjacent.id), status: "pending" });
    assert.equal(booked.mode, "in_person");
    await api(path + "/" + booked._id + "/cancel", winner, {}, 200, "PATCH");
  }
  next.version = (await api(detail)).slots[0].version;
  const suspensionRace = await Promise.all([
    api(path, winner, next, null), api("admin/users/" + doctor.id, admin, { suspended: true }, null, "PATCH"),
  ]);
  assert.equal(suspensionRace[1], 204);
  assert.ok([201, 409].includes(suspensionRace[0]));
  await api(detail, null, null, 404);
  await api(path, loser, next, 409);
  console.log("PASS overlapping patient visits, operator edit race and Admin suspension race");
  const { checkPayments } = await import("./payment-checks.mjs");
  await checkPayments({ db, base, patient, other, admin, register });
}
