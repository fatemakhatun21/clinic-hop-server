// Invoked only inside patient-smoke.mjs after test collection isolation.
import assert from "node:assert/strict";
import sharp from "sharp";
import { randomUUID } from "node:crypto";

export async function checkOperator({ db, base, operator, register, owner, other }) {
  const second = await register("operator");
  async function api(who, path, method = "GET", body, expected = 200) {
    const headers = who ? { Authorization: "Bearer " + who.token } : {};
    if (body && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers, body });
    if (expected === null) return res.status;
    assert.equal(res.status, expected, method + " " + path + " returned " + res.status);
    if (!res.ok || res.status === 204) return;
    if (res.headers.has("content-disposition")) {
      assert.match(res.headers.get("content-type"), /^application\/pdf/);
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
      return res.headers.get("content-disposition");
    }
    return res.json();
  }

  const profile = "operator/profile";
  const slot = { date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
    start: "10:00", end: "11:00", feeMinor: 75000, mode: "online" };
  await api(null, profile, "GET", null, 401);
  await api(owner, profile, "GET", null, 403);
  await api(operator, "slots", "POST", slot, 403);
  const form = new FormData();
  for (const field of ["clinic", "location", "bio", "specialization", "qualifications", "licenseNumber"]) form.set(field, "Test");
  form.set("experience", "5");
  const bytes = await sharp({ create: { width: 12, height: 12, channels: 3, background: "white" } }).png().toBuffer();
  for (const field of ["license", "certificate"]) form.set(field, new Blob([bytes], { type: "image/png" }), "test.png");
  form.set("active", "true");
  await api(operator, profile, "PUT", form, 400);
  form.delete("active");
  const { ensureAdminCollections } = await import("./src/admin/routes.js");
  await ensureAdminCollections();
  form.set("departmentSlug", "not-found");
  await api(operator, profile, "PUT", form, 400);
  form.set("departmentSlug", "cardiology");
  form.set("specialization", "Neurology");
  await api(operator, profile, "PUT", form, 400);
  form.set("specialization", "Test");
  await api(operator, profile, "PUT", form);
  assert.equal((await api(operator, profile)).verified, false);
  assert.equal((await api(operator, profile)).details.departmentSlug, "cardiology");
  await api(operator, "analytics/operator", "GET", null, 403);

  for (const actor of [operator, second]) {
    await db.collection("user").updateOne({ _id: actor.id }, { $set: { operatorVerified: true } });
    await db.collection("operatorProfiles").updateOne({ _id: actor.id }, {
      $set: { active: true, approved: { doctorName: "Approved", clinic: "Approved clinic" }, reviewStatus: "approved" },
    }, { upsert: true });
  }
  await api(operator, profile, "PUT", form);
  for (const patch of [{ doctorId: second.id }, { date: "2020-02-30" }, { start: "12:00" }, { feeMinor: -1 }, { mode: "unknown" }]) {
    await api(operator, "slots", "POST", { ...slot, ...patch }, 400);
  }
  const race = await Promise.all(["10:00", "10:15", "10:30"].map(start =>
    api(operator, "slots", "POST", { ...slot, start }, null)));
  assert.deepEqual(race.sort(), [201, 409, 409]);
  const [first] = await api(operator, "slots");
  assert.equal(first.clinic, "Approved clinic");
  const url = "slots/" + first._id;
  const next = await api(operator, "slots", "POST", { ...slot, start: "11:00", end: "12:00" }, 201);
  await api(operator, url, "PUT", { ...slot, end: "11:01" }, 409);
  await api(operator, url, "PUT", slot, 204);
  await api(second, url, "DELETE", null, 404);
  await api(operator, "slots/" + next.id, "DELETE", null, 204);
  console.log("PASS private application, approval boundary, slot CRUD, adjacency, ownership and concurrent overlap");

  const visits = db.collection("appointments");
  const visit = { doctorId: operator.id, doctorName: "Approved", patientId: owner.id,
    startsAt: new Date(), createdAt: new Date(), status: "pending", sharedHistory: "Shared for this visit",
    symptomLogs: [{ text: "Test log", recordedAt: new Date(), private: "hidden" }], privateNotes: "hidden" };
  const { ObjectId } = await import("mongodb");
  const { insertedId } = await visits.insertOne({ ...visit, slotId: new ObjectId(first._id) });
  await api(operator, url, "DELETE", null, 409);
  await api(operator, url, "PUT", slot, 409);
  await visits.insertOne({ ...visit, doctorId: second.id, patientId: other.id });
  const queue = "operator/appointments";
  const path = queue + "/" + insertedId;
  const patient = "patient/appointments/" + insertedId;
  assert.equal((await api(operator, queue)).items.length, 1);
  await api(second, path, "GET", null, 404);
  await api(second, path, "PATCH", { action: "present" }, 404);
  const context = await api(operator, path);
  assert.equal(context.symptomLogs[0].text, "Test log");
  assert.ok(!JSON.stringify(context).includes("hidden"));
  const act = (action, status = 204) => api(operator, path, "PATCH", { action }, status);
  await act("complete", 409);
  await act("absent");
  await act("start", 409);
  await act("present");
  await visits.updateOne({ _id: insertedId }, { $set: { paymentRequired: true } });
  await act("start", 409);
  await visits.updateOne({ _id: insertedId }, { $set: { paymentRequired: false } });
  await act("start");
  await act("start", 409);
  await visits.updateOne({ _id: insertedId }, { $set: { paymentStatus: "unpaid" } });
  await act("complete", 409);
  await api(operator, path + "/documents/notes", "PUT", { text: "Blocked", issue: true, revision: 0 }, 409);
  await visits.updateOne({ _id: insertedId }, { $unset: { paymentStatus: "" } });
  for (const type of ["prescription", "notes"]) {
    const suffix = "/documents/" + type;
    const draft = { text: "Test " + type, issue: false, revision: 0 };
    await api(second, path + suffix, "PUT", draft, 404);
    await api(operator, path + suffix, "PUT", draft, 204);
    await api(owner, patient + suffix, "GET", null, 404);
    await act("complete", 409);
    assert.ok(!JSON.stringify(await api(owner, "patient/history")).includes(draft.text));
    await api(second, path + suffix, "DELETE", { revision: 1 }, 404);
    await api(operator, path + suffix, "DELETE", { revision: 1 }, 204);
    await api(operator, path + suffix, "PUT", draft, 409);
    await api(operator, path + suffix, "PUT", { ...draft, issue: true, revision: 2 }, 204);
    await api(operator, path + suffix, "PUT", draft, 409);
    await api(operator, path + suffix, "DELETE", { revision: 3 }, 409);
    await api(other, patient + suffix, "GET", null, 404);
    await api(second, path + suffix, "GET", null, 404);
    assert.match(await api(operator, path + suffix), /\.pdf/);
    assert.match(await api(owner, patient + suffix), /\.pdf/);
  }
  await act("complete");
  const amend = path + "/amendments";
  const edit = { version: 1, text: "পরীক্ষা 2", reason: "Synthetic correction" };
  await api(second, amend, "POST", edit, 404);
  await api(owner, amend, "POST", edit, 403);
  await api(operator, amend, "POST", { ...edit, reason: " " }, 400);
  const amendments = await Promise.all([1, 2].map(() => api(operator, amend, "POST", edit, null)));
  assert.deepEqual(amendments.sort(), [204, 409]);
  const stored = await visits.findOne({ _id: insertedId });
  assert.ok(stored.prescriptionAmendments[0].authorId.equals(operator.id));
  assert.equal(stored.documents.prescription.text, "Test prescription");
  const history = await api(owner, "patient/history");
  const row = history.items.find(item => item._id === String(insertedId));
  assert.deepEqual(row.prescriptions.map(v => v.text), ["Test prescription", edit.text]);
  assert.equal(row.notes.text, "Test notes");
  assert.ok(!JSON.stringify(history).includes("authorId"));
  assert.ok(!JSON.stringify(await api(other, "patient/history")).includes(edit.text));
  const pdf = patient + "/documents/prescription";
  assert.match(await api(owner, pdf + "?version=1"), /-v1\.pdf/);
  assert.match(await api(owner, pdf), /-v2\.pdf/);
  await api(other, pdf + "?version=2", "GET", null, 404);
  await api(owner, pdf + "?version=3", "GET", null, 404);
  await api(operator, amend, "POST", { ...edit, version: 2, text: "Test v3" }, 204);
  assert.match(await api(owner, pdf + "?version=2"), /-v2\.pdf/);
  assert.match(await api(owner, pdf), /-v3\.pdf/);
  await api(operator, amend, "POST", { ...edit, version: 2, text: "Stale revision" }, 409);
  const shared = process.env.SUPPORT_SHARED_USER_IDS;
  process.env.SUPPORT_SHARED_USER_IDS = [operator.id, owner.id].join(",");
  await api(operator, queue, "GET", null, 403);
  await api(operator, amend, "POST", edit, 403);
  await api(owner, "patient/history", "GET", null, 403);
  await api(owner, pdf, "GET", null, 403);
  await api(owner, "patient/payments", "GET", null, 403);
  await api(owner, "patient/appointments", "GET", null, 403);
  process.env.SUPPORT_SHARED_USER_IDS = "invalid";
  await api(owner, "patient/history", "GET", null, 403);
  process.env.SUPPORT_SHARED_USER_IDS = shared;
  console.log("PASS prescription race, immutable versions, patient history, PDFs and shared account denial");
  await act("present", 409);
  const confirmed = await visits.insertOne({ ...visit, status: "confirmed", attendance: "present" });
  await api(operator, queue + "/" + confirmed.insertedId, "PATCH", { action: "start" }, 204);
  assert.equal((await visits.findOne({ _id: confirmed.insertedId })).bookingStatus, "confirmed");
  console.log("PASS booked slot protection, scoped queue and history, attendance, transitions and document permissions");

  const transaction = { appointmentId: insertedId, patientId: owner.id, createdAt: new Date(), paidAt: new Date(),
    status: "paid", currency: "BDT", amountMinor: 75000 };
  for (const extra of [{ verifiedAt: new Date() }, {}, { verifiedAt: new Date(), patientId: other.id }]) {
    await db.collection("payments").insertOne({ ...transaction, ...extra, transactionId: randomUUID() });
  }
  const reviewPath = "patient/appointments/" + insertedId + "/review";
  const review = { rating: 4, comment: "Test booking feedback", publish: true };
  await api(null, reviewPath, "POST", review, 401);
  await api(operator, reviewPath, "POST", review, 403);
  await api(other, reviewPath, "POST", review, 404);
  await api(owner, reviewPath, "POST", { ...review, rating: 6 }, 400);
  await api(owner, reviewPath, "POST", { ...review, comment: "test@example.org" }, 400);
  const responses = await Promise.all([1, 2].map(() => api(owner, reviewPath, "POST", review, null)));
  assert.deepEqual(responses.sort(), [201, 409]);
  const feedback = await api(null, "feedback");
  assert.deepEqual(feedback.reviews, [{ quote: review.comment, rating: 4 }]);
  assert.equal(feedback.completed, await visits.countDocuments({ status: "completed" }));
  assert.equal(feedback.satisfaction, 50);
  assert.equal(feedback.ratings, 2);
  console.log("PASS review ownership, uniqueness, public consent, ratings and feedback aggregation");
  const stats = await api(operator, "analytics/operator");
  assert.equal(stats.totalAppointments, await visits.countDocuments({ doctorId: operator.id }));
  assert.deepEqual(stats.revenue, [{ currency: "BDT", amountMinor: 75000 }]);
  assert.deepEqual(stats.rating, { average: 4, count: 1 });
  assert.equal(stats.monthly[0].count, 2);
  assert.deepEqual((await api(second, "analytics/operator")).revenue, []);
  await api(owner, "analytics/operator", "GET", null, 403);
  await db.collection("operatorProfiles").updateOne({ _id: operator.id }, { $set: { active: false } });
  await api(operator, "slots", "POST", slot, 403);
  console.log("PASS operator aggregation, verified revenue, rating, monthly count and inactive specialist denial");
}
