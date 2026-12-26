// Opt-in integration suite. All identities and transactions live in isolated, randomly named test collections.

import { ObjectId } from "mongodb";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { once } from "node:events";

const testName = "test_" + randomUUID().replaceAll("-", "");
const origin = "http://localhost:3000";
Object.assign(process.env, {
  CLIENT_URL: origin,
  SUPPORT_SHARED_USER_IDS: String(new ObjectId()),
  BETTER_AUTH_URL: "http://localhost:5000", BETTER_AUTH_SECRET: randomUUID(),
  GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test",
});

let server, client;
const temporary = new Map();
try {
  const database = await import("./src/config/db.js");
  client = database.client;
  const db = await database.connectDB();
  // Redirect all collection handles in this test process before importing Express or Better Auth.
  const collection = db.collection.bind(db);
  const create = db.createCollection.bind(db);
  const prefix = testName + "_";
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  assert.ok(!existing.some(({ name }) => name.startsWith(prefix)));
  db.collection = (name, options) => {
    const handle = collection(prefix + name, options);
    temporary.set(handle.collectionName, handle);
    return handle;
  };
  db.createCollection = (name, options) => {
    const handle = db.collection(name);
    return create(handle.collectionName, options);
  };
  const { ensurePatientCollections } = await import("./src/patient/schema.js");
  await ensurePatientCollections(db);
  await ensurePatientCollections(db);
  const { ensureOperatorCollections } = await import("./src/operator/schema.js");
  await ensureOperatorCollections(db);
  const { default: app } = await import("./src/app.js");
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/api/";

  async function register(role) {
    const signup = await fetch(base + "auth/sign-up/email", {
      method: "POST", headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test", email: randomUUID() + "@example.org", password: "Aa" + randomUUID(),
        requestedRole: role, image: "https://i.ibb.co/test/avatar.png",
      }),
    });
    assert.equal(signup.status, 200);
    // Like a browser, replace earlier cookies with the last value for the same name.
    const jar = new Map();
    for (const header of signup.headers.getSetCookie()) {
      const pair = header.split(";")[0];
      jar.set(pair.split("=")[0], pair);
    }
    const cookie = [...jar.values()].join("; ");
    const grant = await fetch(base + "auth/token", { headers: { origin, cookie } });
    assert.equal(grant.status, 200);
    const { token } = await grant.json();
    return { token, id: new ObjectId((await signup.json()).user.id) };
  }

  async function request(who, path, status = 200, patch) {
    const response = await fetch(base + "patient/" + path, {
      method: patch ? "PATCH" : "GET",
      headers: { origin, "Content-Type": "application/json", Authorization: who ? "Bearer " + who.token : "" },
      body: JSON.stringify(patch),
    });
    assert.equal(response.status, status, path + " returned " + response.status);
    if (status !== 200) return;
    if (path.endsWith("/receipt")) {
      assert.match(response.headers.get("content-disposition"), /^attachment/);
      assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
      return;
    }
    return response.json();
  }

  const owner = await register("patient");
  const other = await register("patient");
  const operator = await register("operator");
  await request(null, "overview", 401);
  await request(operator, "appointments", 403);
  assert.deepEqual(await request(owner, "overview"), { next: null, scheduled: 0, completed: 0, paid: 0, recent: null });
  console.log("PASS guest, operator and empty overview");

  const createdAt = new Date();
  const appointments = db.collection("appointments");
  const visit = { patientId: owner.id, doctorId: new ObjectId(), doctorName: "Test", createdAt,
    startsAt: new Date(Date.now() + 3600000), privateNotes: "omitted" };
  await assert.rejects(appointments.insertOne({ ...visit, status: "invalid" }), { code: 121 });
  const { insertedIds: ids } = await appointments.insertMany(
    ["pending", "confirmed", "completed", "cancelled"].map(status => ({ ...visit, status })));
  const transaction = { appointmentId: ids[1], patientId: owner.id, createdAt,
    amountMinor: 13500, currency: "BDT", transactionId: randomUUID(), status: "paid", gatewayData: "omitted" };
  const payments = db.collection("payments");
  await assert.rejects(payments.insertOne({ ...transaction }), { code: 121 });
  const paid = (await payments.insertOne({ ...transaction, paidAt: createdAt })).insertedId;
  const unpaid = (await payments.insertOne({ ...transaction, transactionId: randomUUID(), status: "pending" })).insertedId;

  const overview = await request(owner, "overview");
  const post = (path, body, who = owner) => fetch(base + path, { method: "POST",
    headers: { origin, "Content-Type": "application/json", Authorization: "Bearer " + who.token },
    body: JSON.stringify(body) });
  const review = { rating: 3, comment: "Private test feedback", publish: false };
  assert.equal((await post("patient/appointments/" + ids[0] + "/review", review)).status, 409);
  assert.equal((await post("patient/appointments/" + ids[2] + "/review", review)).status, 201);
  assert.equal((await request(owner, "appointments?view=completed")).items[0].rating, 3);
  const feed = await (await fetch(base + "feedback")).json();
  assert.deepEqual(feed, { completed: 1, ratings: 1, satisfaction: 0, reviews: [] });

  const ticket = { name: "Test user", email: "test@example.org", subject: "Test booking", message: "Test ticket body" };
  assert.equal((await post("support", { ...ticket, status: "closed" })).status, 400);
  const receipt = await post("support", ticket);
  assert.equal(receipt.status, 201);
  assert.deepEqual(Object.keys(await receipt.json()), ["ticket"]);
  assert.equal((await fetch(base + "support")).status, 401);
  assert.equal((await fetch(base + "support", { headers: { Authorization: "Bearer " + owner.token } })).status, 403);
  const guide = { topic: "prepare", scenario: "skin", locale: "en", accepted: true };
  assert.equal((await post("assistant/guide/chat", guide, operator)).status, 403);
  assert.equal((await post("assistant/guide/chat", { ...guide, symptoms: "private" })).status, 400);
  assert.equal((await post("assistant/guide/chat", guide)).status, 200);
  console.log("PASS private feedback, ticket validation, ticket privacy and guided lesson boundaries");
  assert.deepEqual([overview.scheduled, overview.completed, overview.paid], [2, 1, 1]);
  assert.equal("privateNotes" in overview.next, false);
  assert.equal("gatewayData" in overview.recent, false);
  assert.equal((await request(owner, "appointments?view=completed")).items.length, 1);
  assert.equal((await request(owner, "appointments?view=upcoming")).items.length, 2);
  assert.equal((await request(other, "appointments")).items.length, 0);
  assert.equal((await request(other, "payments")).items.length, 0);
  assert.equal((await request(owner, "payments")).items.length, 2);
  assert.equal(overview.recent.appointment.doctorName, "Test");
  assert.ok(!JSON.stringify(overview.recent).includes("privateNotes"));
  const foreign = await appointments.insertOne({ ...visit, patientId: other.id, doctorName: "Foreign appointment", status: "cancelled" });
  await payments.updateOne({ _id: unpaid }, { $set: { appointmentId: foreign.insertedId } });
  const missing = (await request(owner, "payments")).items.find(item => item._id === String(unpaid));
  assert.equal(missing.appointment, null);
  await appointments.deleteOne({ _id: foreign.insertedId });
  await payments.updateOne({ _id: unpaid }, { $set: { appointmentId: ids[1] } });
  await payments.updateOne({ _id: paid }, { $set: { provider: "sslcommerz-sandbox" } });
  await request(owner, "payments/" + paid + "/receipt", 404);
  await payments.updateOne({ _id: paid }, { $set: { verifiedAt: createdAt, reviewReason: "test" } });
  await request(owner, "payments/" + paid + "/receipt", 404);
  await payments.updateOne({ _id: paid }, { $unset: { provider: "", verifiedAt: "", reviewReason: "" } });
  await request(owner, "payments/" + paid + "/receipt");
  await request(other, "payments/" + paid + "/receipt", 404);
  await request(owner, "payments/" + unpaid + "/receipt", 404);
  console.log("PASS schema, projections, totals, filters and receipt ownership");

  const cancel = id => "appointments/" + id + "/cancel";
  await request(other, cancel(ids[0]), 404, {});
  await request(operator, cancel(ids[0]), 403, {});
  for (const id of [ids[1], ids[2], ids[3]]) await request(owner, cancel(id), 409, {});
  await request(owner, cancel(ids[0]), 200, {});
  await request(owner, cancel(ids[0]), 409, {});
  assert.equal((await request(owner, "overview")).scheduled, 1);
  console.log("PASS pending-only cancellation, ownership and repeat rejection");

  for (const patch of [{ role: "admin" }, { suspended: false }, { patientId: other.id },
    { email: "other@example.org" }, { phone: "wrong" }, { bio: "x".repeat(501) }, { image: "https://example.org" }]) {
    await request(owner, "profile", 400, patch);
  }
  const fields = { name: "Edited", phone: "+880123456789", bio: "Test bio", image: "https://i.ibb.co/test/profile.webp" };
  await request(owner, "profile", 200, fields);
  const profile = await request(owner, "profile");
  for (const [key, value] of Object.entries(fields)) assert.equal(profile[key], value);
  assert.equal((await request(other, "profile")).name, "Test");
  console.log("PASS profile persistence, validation and escalation prevention");
  const { checkOperator } = await import("./operator-checks.mjs");
  await checkOperator({ db, base, operator, register, owner, other });
  const { checkAdmin } = await import("./admin-checks.mjs");
  await checkAdmin({ db, base, operator, register, owner, other });
  const { checkBooking } = await import("./booking-checks.mjs");
  await checkBooking({ db, base, register });
} finally {
  server?.close();
  try {
    for (const [name, handle] of temporary) {
      assert.ok(name.startsWith(testName + "_"));
      await handle.drop();
    }
  } finally {
    await client?.close();
  }
}
