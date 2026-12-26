import assert from "node:assert/strict";
import { ObjectId } from "mongodb";

// Called only inside patient-smoke's disposable collection namespace.
export async function checkSupport({ actor, db, register, base }) {
  const saved = { ...process.env };
  const requester = await register("patient");
  const other = await register("operator");
  const demo = await register("patient");
  await db.collection("user").updateOne({ _id: demo.id }, { $set: { role: "admin" } });
  const ticket = { name: "Synthetic visitor", email: "unverified@example.invalid",
    subject: "Fixture ticket", message: "Synthetic support request" };
  const send = (user, path = "", body, method = body ? "PATCH" : "GET") =>
    fetch(base + "support" + path, { method, headers: { Origin: "http://localhost:3000",
      "Content-Type": "application/json", ...(user && { Authorization: "Bearer " + user.token }) },
      body: JSON.stringify(body) });
  const list = async (user, path = "") => {
    const response = await send(user, path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return (await response.json()).items;
  };
  const add = async user => {
    const response = await send(user, "", ticket, "POST");
    assert.equal(response.status, 201);
    return (await response.json()).ticket;
  };
  try {
    delete process.env.SUPPORT_SHARED_USER_IDS;
    process.env.SUPPORT_STAFF_IDS = [actor.id, demo.id].join(",");
    assert.deepEqual(await list(actor), []);
    process.env.SUPPORT_SHARED_USER_IDS = String(demo.id);
    const [legacy] = await list(actor);
    assert.equal(legacy.subject, "Test booking");
    assert.ok(!legacy.email && !legacy.name && !legacy.ownerId);
    const collection = db.collection("supportTickets");
    await collection.updateOne({ _id: new ObjectId(legacy._id) }, { $unset: { version: "", events: "" } });
    const guest = await add(null);
    const own = await add(requester);
    assert.equal((await send({ token: "invalid" }, "/mine")).status, 401);
    assert.equal((await fetch(base + "support/" + own, { method: "PATCH",
      headers: { Authorization: "Bearer " + actor.token, Origin: "https://untrusted.invalid" } })).status, 403);
    assert.equal((await send(null, "/mine")).status, 401);
    assert.equal((await send(other, "/mine?ownerId=" + requester.id)).status, 400);
    assert.deepEqual(await list(other, "/mine"), []);
    assert.deepEqual((await list(requester, "/mine")).map(t => t._id), [own]);
    assert.deepEqual(await list(demo), []);
    const change = { status: "in_progress", version: 0, reply: "Checking the booking." };
    assert.equal((await send(demo, "/" + own, change)).status, 404);
    assert.equal((await send(requester, "/" + own, change)).status, 403);
    assert.equal((await send(actor, "/" + guest, { ...change, status: "bogus" })).status, 400);
    assert.equal((await send(actor, "/" + guest, { ...change, ownerId: requester.id })).status, 400);
    assert.equal((await send(actor, "/" + legacy._id, change)).status, 204);
    assert.equal((await send(actor, "/" + guest, change)).status, 204);
    assert.equal((await list(requester, "/mine")).length, 1);
    const race = await Promise.all([send(actor, "/" + own, change), send(actor, "/" + own, change)]);
    assert.deepEqual(race.map(res => res.status).sort(), [204, 409]);
    const [current] = await list(requester, "/mine?status=in_progress");
    assert.equal(current.events.length, 1);
    assert.equal(current.events[0].reply, change.reply);
    assert.ok(Date.parse(current.events[0].at));
    assert.doesNotMatch(JSON.stringify(current), /actorId|ownerSession|ownerId|@/);
    const update = (version, status, reply = "") => send(actor, "/" + own, { status, version, reply });
    assert.equal((await update(1, "resolved", "Resolved.")).status, 204);
    assert.equal((await update(2, "closed")).status, 204);
    assert.equal((await update(3, "closed", "Invalid")).status, 400);
    assert.equal((await update(3, "open")).status, 204);
    assert.deepEqual((await list(requester, "/mine"))[0].events.map(e => e.status), ["in_progress", "resolved", "closed", "open"]);
    assert.deepEqual(await list(other, "/mine"), []);
    const ownDemo = await add(demo);
    assert.deepEqual((await list(demo)).map(t => t._id), [ownDemo]);
    await collection.updateOne({ _id: new ObjectId(ownDemo) }, { $set: { ownerSession: new ObjectId() } });
    assert.deepEqual(await list(demo), []);
    assert.deepEqual(await list(demo, "/mine"), []);
    assert.equal((await send(demo, "/" + ownDemo, change)).status, 404);
    console.log("PASS support ownership, guest isolation, demo session boundaries, stale writes, replies, status transitions and legacy records");
  } finally {
    await db.collection("user").updateOne({ _id: demo.id }, { $set: { role: "patient" } });
    for (const key of ["SUPPORT_SHARED_USER_IDS", "SUPPORT_STAFF_IDS"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}
