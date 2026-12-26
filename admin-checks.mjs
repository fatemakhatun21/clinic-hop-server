import assert from "node:assert/strict";

// Uses only patient-smoke's isolated collection handles and generated accounts.
export async function checkAdmin({ db, base, register, operator, owner, other }) {
  const { ensureAdminCollections } = await import("./src/admin/routes.js");
  await ensureAdminCollections();
  const users = db.collection("user");
  const actor = await register("patient");
  await users.updateOne({ _id: actor.id }, { $set: { role: "admin" } });
  const inbox = await fetch(base + "support", { headers: { Authorization: "Bearer " + actor.token } });
  assert.equal(inbox.status, 200);
  assert.equal((await inbox.json()).items[0].subject, "Test booking");

  const professionalProfiles = db.collection("operatorProfiles");
  const before = await professionalProfiles.findOne({ _id: operator.id });
  assert.equal((await fetch(base + "profile")).status, 401);
  for (const account of [actor, operator]) {
    const headers = { Authorization: "Bearer " + account.token, "Content-Type": "application/json" };
    const patch = body => fetch(base + "profile", { headers, method: "PATCH", body: JSON.stringify(body) });
    for (const body of [{ role: "admin" }, { email: "other@example.org" }, { doctorName: "Change" }, { _id: owner.id }]) {
      assert.equal((await patch(body)).status, 400);
    }
    const bio = "Personal " + account.id;
    assert.equal((await patch({ bio })).status, 200);
    const saved = await (await fetch(base + "profile", { headers })).json();
    assert.equal(saved.bio, bio);
    assert.equal(saved._id, String(account.id));
    assert.equal((await fetch(base + "patient/profile", { headers })).status, 403);
  }
  assert.deepEqual(await professionalProfiles.findOne({ _id: operator.id }), before);
  console.log("PASS admin and operator personal profile ownership and professional isolation");

  async function call(path, body, status = 200, account = actor, method = body ? "PATCH" : "GET") {
    const res = await fetch(base + "admin/" + path, {
      method, body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", Authorization: account ? "Bearer " + account.token : "" },
    });
    if (!status) return res.status;
    assert.equal(res.status, status, path + " returned " + res.status);
    if (status !== 200) return;
    if (res.headers.get("content-type") === "image/jpeg") {
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.ok((await res.arrayBuffer()).byteLength);
      return;
    }
    return res.json();
  }

  for (const path of ["overview", "users", "doctors", "appointments", "transactions", "departments"]) {
    await call(path, undefined, 401, null);
    for (const account of [owner, operator]) await call(path, undefined, 403, account);
  }
  await users.insertMany(Array.from({ length: 21 }, (_, i) => ({
    name: "Pagination " + i, email: "page" + i + "@example.org", role: "patient",
  })));
  await db.collection("appointments").insertMany(Array.from({ length: 22 }, (_, i) => ({
    patientId: owner.id, doctorId: operator.id, doctorName: "Pagination Doctor",
    startsAt: new Date(), createdAt: new Date(), specialty: "Pagination specialty",
    status: i === 0 ? "cancelled" : "confirmed",
  })));
  for (const path of ["users?role=patient", "appointments?status=confirmed"]) {
    const first = await call(path + "&q=Pagination");
    const second = await call(path + "&q=Pagination&page=2");
    assert.equal(first.rows.length, 20);
    assert.equal(second.rows.length, 1);
    assert.equal(new Set([...first.rows, ...second.rows].map(row => row._id)).size, 21);
  }
  const stats = await call("overview");
  assert.deepEqual(stats.specialties[0], { _id: "Pagination specialty", count: 21 });
  console.log("PASS user and appointment pagination, filters and specialty ranking");
  assert.equal(stats.users, await users.countDocuments());
  assert.deepEqual(stats.revenue, [{ _id: "BDT", amountMinor: 75000 }]);
  assert.equal(stats.active, await db.collection("appointments").countDocuments({ status: { $in: ["confirmed", "pending", "in_progress"] } }));
  assert.equal((await call("transactions")).total, await db.collection("payments").countDocuments());
  const visits = await call("appointments?q=Approved");
  assert.ok(visits.rows[0].patient.name);
  assert.ok(!JSON.stringify(visits).includes("sharedHistory"));
  await call("appointments/" + visits.rows[0]._id, { status: "completed" }, 404);
  console.log("PASS Admin boundaries, verified revenue, transaction visibility and read-only visits");

  const doctor = "doctors/" + operator.id;
  const pending = (await call("doctors?status=pending")).rows[0];
  assert.ok(!pending.application.license);
  const version = pending.submittedAt;
  for (const type of ["license", "certificate"]) {
    const path = doctor + "/" + type + "?version=" + version;
    await call(path, undefined, 403, owner);
    await call(path);
  }
  const decision = { action: "rejected", reason: "Test decision", version };
  await call(doctor, { ...decision, reason: "" }, 400);
  await call(doctor, decision, 204);
  await call(doctor, decision, 409);
  assert.equal((await fetch(base + "operator/profile", { headers: { Authorization: "Bearer " + operator.token } })).status, 401);
  const profiles = db.collection("operatorProfiles");
  await profiles.updateOne({ _id: operator.id }, { $set: { reviewStatus: "pending", submittedAt: new Date() } });
  await call(doctor, decision, 409);
  const approval = { ...decision, action: "approved", version: (await profiles.findOne({ _id: operator.id })).submittedAt };
  const outcomes = await Promise.all([call(doctor, approval, null), call(doctor, approval, null)]);
  assert.deepEqual(outcomes.sort(), [204, 409]);
  const refreshed = (await call("doctors?q=" + operator.id)).rows[0];
  assert.equal(refreshed.reviewStatus, "approved");
  assert.equal(refreshed.submittedAt, approval.version.toISOString());
  assert.equal((await profiles.findOne({ _id: operator.id })).approved.departmentSlug, "cardiology");
  for (const action of ["disable", "enable"]) {
    await call(doctor, { action }, 204);
    assert.equal((await users.findOne({ _id: operator.id })).operatorVerified, action === "enable");
  }
  console.log("PASS private scans, rejection, stale review, approval, badges and session revocation");

  const entry = { name: "Test specialty", description: "Test", active: true };
  await call("departments", entry, 204, actor, "POST");
  await call("departments", { ...entry, name: " TEST   specialty " }, 409, actor, "POST");
  const item = (await call("departments")).rows.find(row => row.name === entry.name);
  await call("departments/" + item._id, { ...entry, name: "Renamed", active: false }, 204);
  await ensureAdminCollections();
  assert.equal((await (await fetch(base + "departments")).json()).rows.length, 6);
  await call("departments/" + item._id, undefined, 404, actor, "DELETE");
  console.log("PASS department creation, duplicate rejection, editing, deactivation and deletion denial");

  await call("users/" + operator.id, { suspended: true }, 204);
  assert.equal((await users.findOne({ _id: operator.id })).suspended, true);
  await call("users/" + operator.id, { suspended: false }, 204);
  const target = "users/" + other.id;
  await call(target, { role: "admin" }, 409);
  await call(target, { role: "operator" }, 204);
  await call(target, { suspended: true }, 204);
  assert.equal((await call("users?role=operator&status=suspended&q=Test")).total, 1);
  await call(target, { suspended: false }, 204);
  await call(target, { role: "patient" }, 204);
  await users.updateOne({ _id: other.id }, { $set: { emailVerified: true } });
  await call(target, { role: "admin" }, 204);
  await call("overview", undefined, 401, other);
  await call(target, { role: "patient" }, 204);
  const self = "users/" + actor.id;
  await call(self, { suspended: true }, 409);
  await call(self, { role: "patient" }, 409);
  await users.updateOne({ _id: owner.id }, { $set: { role: "admin" } });
  const race = await Promise.all([call(self, { suspended: true }, null, owner),
    call("users/" + owner.id, { role: "patient" }, null)]);
  assert.equal(race.filter(status => status === 204).length, 1);
  assert.equal(await users.countDocuments({ role: "admin", suspended: { $ne: true } }), 1);
  assert.ok(await db.collection("adminAudit").findOne({ actor: actor.id, action: "credential",
    target: operator.id, timestamp: { $type: "date" } }));
  console.log("PASS roles, promotion, filters, suspension, reactivation, concurrent Admin protection and audit");
}
