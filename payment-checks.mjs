// Called only with patient-smoke's isolated database and generated identities.
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

export async function checkPayments({ db, base, patient, other, admin, register }) {
  const doctor = await register("operator");
  const payments = db.collection("payments");
  const visits = db.collection("appointments");
  const slots = db.collection("slots");
  const users = db.collection("user");
  await users.updateOne({ _id: doctor.id }, { $set: { operatorVerified: true } });
  await users.updateMany({ _id: { $in: [patient.id, other.id] } }, { $set: { phone: "01700000000" } });
  const approved = { doctorName: "Sandbox test", clinic: "Test clinic", specialization: "Test" };
  await db.collection("operatorProfiles").insertOne({ _id: doctor.id, approved, active: true, reviewStatus: "approved" });
  Object.assign(process.env, { SSLCOMMERZ_STORE_ID: "test", SSLCOMMERZ_STORE_PASSWORD: "test",
    SSLCOMMERZ_IS_LIVE: "false", SSLCOMMERZ_CALLBACK_ORIGIN: "http://localhost:5000" });
  const local = globalThis.fetch;
  const billing = {};
  let sessions = 0;
  let fields;
  let response;
  globalThis.fetch = async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin, "https://sandbox.sslcommerz.com");
    assert.equal(options.redirect, "error");
    if (target.pathname === "/gwprocess/v4/api.php") {
      sessions++;
      fields = Object.fromEntries(options.body);
      return Response.json({ status: "SUCCESS", GatewayPageURL: target.origin + "/checkout/test" });
    }
    return Response.json(response);
  };
  function api(path, who, body, method = body ? "POST" : "GET") {
    return local(base + path, { method, redirect: "manual", headers: {
      Authorization: who ? "Bearer " + who.token : "", "Content-Type": "application/json",
    }, body: body ? JSON.stringify(body) : undefined });
  }
  function callback(event, tran_id, val_id) {
    return local(base + "payments/sslcommerz/" + event, { method: "POST", redirect: "manual",
      body: new URLSearchParams({ tran_id, status: "VALID", amount: "99999", ...(val_id && { val_id }) }) });
  }
  let sequence = 0;
  async function book(who = patient, reuse, feeMinor = 60000) {
    const now = new Date();
    const start = Date.now() + (++sequence + 10) * 86400000;
    const slot = reuse ?? { _id: new ObjectId(), doctorId: doctor.id, ...approved, mode: "online",
      status: "available", startsAt: new Date(start), endsAt: new Date(start + 1800000), feeMinor,
      currency: "BDT", updatedAt: now };
    if (!reuse) await slots.insertOne(slot);
    const res = await api("patient/appointments", who, { slotId: slot._id, version: slot.updatedAt, symptoms: "private intake", ...(sequence === 1 ? { history: "" } : {}) });
    assert.equal(res.status, 201);
    const id = new ObjectId((await res.json())._id);
    assert.equal((await db.collection("appointments").findOne({ _id: id })).sharedHistory, "");
    const path = "patient/appointments/" + id;
    return { id, slotId: slot._id, path, pay: path + "/checkout" };
  }
  const proof = (tran_id, changes = {}) => ({ tran_id, status: "VALID", currency: "BDT", amount: "600.00",
    risk_level: "0", bank_tran_id: "bank" + tran_id, val_id: "v" + tran_id, ...changes });
  try {
    const a = await book();
    assert.equal((await api(a.pay, null, billing)).status, 401);
    assert.equal((await api(a.pay, admin, billing)).status, 403);
    assert.equal((await api(a.pay, other, billing)).status, 404);
    assert.equal((await api(a.pay, patient, { ...billing, amount: 1 })).status, 400);
    await users.updateOne({ _id: patient.id }, { $unset: { phone: "" } });
    assert.equal(sessions, 0);
    process.env.SSLCOMMERZ_IS_LIVE = "true";
    assert.equal((await api(a.pay, patient, billing)).status, 503);
    process.env.SSLCOMMERZ_IS_LIVE = "false";
    const race = await Promise.all([api(a.pay, patient, billing), api(a.pay, patient, billing)]);
    assert.ok(race.some(r => r.status === 201));
    assert.ok(race.every(r => [200, 201, 409].includes(r.status)));
    const resumed = await api(a.pay, patient, billing);
    assert.equal(resumed.status, 200);
    assert.equal(sessions, 1);
    assert.equal((await payments.findOne({ appointmentId: a.id })).syntheticCustomer, true);
    assert.equal(fields.cus_email, "checkout@example.com");
    assert.equal(fields.cus_phone, "01000000000");
    assert.equal(fields.total_amount, "600.00");
    assert.equal(fields.value_a, String(a.id));
    assert.ok(!JSON.stringify(fields).includes("private intake"));
    assert.equal((await api(a.path + "/cancel", patient, {}, "PATCH")).status, 409);
    const tx = fields.tran_id;
    const payment = await payments.findOne({ transactionId: tx });
    const detail = "patient/payments/" + payment._id;
    assert.equal((await api(detail, other)).status, 404);
    response = proof("wrong");
    assert.equal((await callback("ipn", tx, "wrong")).status, 503);
    assert.equal((await visits.findOne({ _id: a.id })).status, "pending");
    response = proof(tx);
    const replies = await Promise.all(["ipn", "success", "ipn"].map(event => callback(event, tx, response.val_id)));
    assert.deepEqual(replies.map(r => r.status), [200, 303, 200]);
    assert.match(replies[1].headers.get("location"), /payment\/success/);
    assert.equal((await slots.findOne({ _id: a.slotId })).status, "booked");
    assert.equal((await visits.findOne({ _id: a.id })).status, "confirmed");
    const paidRecord = await (await api(detail, patient)).json();
    assert.equal(paidRecord.status, "paid");
    assert.ok(paidRecord.verifiedAt);
    assert.equal(paidRecord.appointment.status, "confirmed");
    assert.equal(paidRecord.appointment.clinic, approved.clinic);
    assert.doesNotMatch(JSON.stringify(paidRecord), /private intake|symptomLogs|sharedHistory|patientId|bankId|validationId|documents/);
    assert.equal((await api(detail + "/receipt", patient)).headers.get("content-type"), "application/pdf");
    assert.equal((await api(detail + "/receipt", other)).status, 404);
    assert.equal((await api(a.pay, patient, billing)).status, 409);
    console.log("PASS mocked checkout ownership, sandbox guard, price, concurrency, validation, duplicate IPNs, PDF");

    const b = await book();
    for (const status of ["FAILED", "CANCELLED"]) {
      assert.equal((await api(b.pay, patient, billing)).status, 201);
      response = { APIConnect: "DONE", element: [{ tran_id: fields.tran_id, status }] };
      const result = await callback(status === "FAILED" ? "fail" : "cancel", fields.tran_id);
      assert.match(result.headers.get("location"), status === "FAILED" ? /payment\/failure/ : /payment\/cancel/);
    }
    assert.equal((await api(b.path + "/cancel", patient, {}, "PATCH")).status, 200);
    for (const changes of [{ amount: "0.01" }, { currency: "USD" }, { risk_level: "1" }]) {
      const c = await book();
      assert.equal((await api(c.pay, patient, billing)).status, 201);
      response = proof(fields.tran_id, changes);
      assert.equal((await callback("ipn", response.tran_id, response.val_id)).status, 200);
      const record = await payments.findOne({ transactionId: response.tran_id });
      assert.ok(record.reviewReason && !record.verifiedAt);
      assert.equal((await visits.findOne({ _id: c.id })).status, "pending");
    }
    const late = await book();
    assert.equal((await api(late.pay, patient, billing)).status, 201);
    const elapsed = { $set: { holdExpiresAt: new Date(0) } };
    await visits.updateOne({ _id: late.id }, elapsed);
    await slots.updateOne({ _id: late.slotId }, elapsed);
    await (await import("./src/booking/reservations.js")).expireReservations();
    const replacement = await book(other, await slots.findOne({ _id: late.slotId }));
    assert.equal((await api(replacement.pay, other, { address: "Private" })).status, 400);
    response = proof(fields.tran_id, { status: "VALIDATED" });
    await callback("ipn", response.tran_id, response.val_id);
    assert.equal((await visits.findOne({ _id: late.id })).status, "cancelled");
    assert.equal((await visits.findOne({ _id: replacement.id })).status, "pending");
    assert.ok((await slots.findOne({ _id: late.slotId })).appointmentId.equals(replacement.id));
    const stats = await (await api("analytics/operator", doctor)).json();
    assert.equal(stats.revenue[0].amountMinor, 60000);
    const audit = await (await api("admin/transactions?q=" + response.tran_id, admin)).json();
    assert.equal(audit.rows[0].reviewReason, "late payment");
    assert.equal(audit.rows[0].bankId, response.bank_tran_id);
    assert.ok(!audit.rows[0].checkoutUrl);
    const act = action => api("operator/appointments/" + a.id, doctor, { action }, "PATCH");
    assert.equal((await act("present")).status, 204);
    assert.equal((await act("start")).status, 409);
    assert.equal((await visits.findOne({ _id: a.id })).status, "confirmed");
    await visits.updateOne({ _id: a.id }, { $set: { startsAt: new Date(Date.now() + 15 * 60000) } });
    for (const action of ["start", "complete"]) {
      assert.equal((await api("operator/appointments/" + a.id, doctor, { action }, "PATCH")).status, 204);
    }
    for (const fee of [1000, 50000000]) {
      const edge = await book(other, undefined, fee);
      const invalid = fee === 1000 ? 999 : fee + 1;
      for (const amount of [invalid, fee]) {
        await slots.updateOne({ _id: edge.slotId }, { $set: { feeMinor: amount } });
        await visits.updateOne({ _id: edge.id }, { $set: { feeMinor: amount } });
        assert.equal((await api(edge.pay, other, billing)).status, amount === fee ? 201 : 400);
      }
      assert.equal(fields.total_amount, (fee / 100).toFixed(2));
    }
    console.log("PASS paid attendance and completion, booking and mocked checkout fee limits");
    console.log("PASS mocked failure, cancellation, retry, risk review, amount/currency mismatch, expiry, late IPN and earnings");
  } finally {
    globalThis.fetch = local;
  }
}
