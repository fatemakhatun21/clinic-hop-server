import { Router } from "express";
import { ObjectId } from "mongodb";
import { client, db } from "../config/db.js";
import { requireJwt, requireRole, roles } from "../middlewares/authorization.js";
import { catalog as departmentCatalog, matchesName, resolveDepartment } from "../booking/departments.js";
import { registerReports } from "./reports.js";
import { requireIndividual } from "../clinical-access.js";

export const admin = Router();
admin.use(requireJwt, requireRole("admin"));
admin.use(["/appointments", "/transactions"], requireIndividual);
registerReports(admin);

const users = db.collection("user");
const profiles = db.collection("operatorProfiles");
const departments = db.collection("departments");
const activeAdmin = { role: "admin", suspended: { $ne: true } };

export async function ensureAdminCollections() {
  await departments.createIndex({ slug: 1 }, { unique: true });
  await departments.createIndex({ normalized: 1 }, { unique: true });
  const defaults = [
    ["Cardiology", "Heart and circulation"], ["Neurology", "Brain and nervous system"],
    ["Pediatrics", "Care for children and adolescents"], ["Dermatology", "Skin, hair, and nails"],
    ["Orthopedics", "Bones, joints, and movement"], ["General Medicine", "General health and primary care"],
  ];
  for (const [order, [name, description]] of defaults.entries()) {
    const normalized = name.toLowerCase();
    const slug = normalized.replaceAll(" ", "-");
    await departments.updateOne({ slug }, { $setOnInsert: { name, description, normalized, order, active: true } }, { upsert: true });
  }
  await db.collection("adminLocks").updateOne({ _id: "changes" }, { $setOnInsert: { version: 0 } }, { upsert: true });
  await db.collection("adminAudit").createIndex({ actor: 1, timestamp: -1 });
}

class RequestError extends Error {}
function check(condition, status = 400) {
  if (!condition) throw new RequestError(String(status));
}

function change(action, handler) {
  return async (req, res) => {
    const actor = req.auth.userId;
    const target = req.params.id ? ObjectId.createFromHexString(req.params.id) : new ObjectId();
    try {
      const output = await client.withSession(session => session.withTransaction(async () => {
        // Force competing admin transactions to retry against the latest membership snapshot.
        const lock = await db.collection("adminLocks").updateOne({ _id: "changes" }, { $inc: { version: 1 } }, { session });
        check(lock.matchedCount, 503);
        check(await users.findOne({ ...activeAdmin, _id: actor }, { session }), 403);
        check(await db.collection("session").findOne({ _id: req.sessionId, userId: actor, expiresAt: { $gt: new Date() } }, { session }), 401);
        const { details, bytes } = await handler(req, target, session);
        await db.collection("adminAudit").insertOne({ actor, target, action, timestamp: new Date(), ...details }, { session });
        return bytes;
      }));
      if (output) return res.set("X-Content-Type-Options", "nosniff").type("jpeg").send(output);
      res.sendStatus(204);
    } catch (error) {
      res.sendStatus(error instanceof RequestError ? Number(error.message) : error.code === 11000 ? 409 : 503);
    }
  };
}

admin.param("id", (req, res, next, value) => ObjectId.isValid(value) ? next() : res.sendStatus(400));

async function updateAccount(id, fields, session) {
  await users.updateOne({ _id: id }, { $set: { ...fields, updatedAt: new Date() } }, { session });
  await db.collection("session").deleteMany({ userId: id }, { session });
}

admin.patch("/users/:id", change("account", async ({ body, auth }, _id, session) => {
  check(body && Object.keys(body).length === 1);
  const user = await users.findOne({ _id }, { session });
  check(user, 404);
  check(!_id.equals(auth.userId), 409);
  const fields = {};
  if (roles.includes(body.role)) {
    check(!user.suspended && body.role !== user.role, 409);
    check(body.role !== "admin" || user.emailVerified === true, 409);
    fields.role = body.role;
    fields.operatorVerified = false;
    if (user.role === "operator") await profiles.updateOne({ _id }, { $set: { active: false } }, { session });
  } else {
    check(typeof body.suspended === "boolean");
    check(Boolean(user.suspended) !== body.suspended, 409);
    fields.suspended = body.suspended;
  }
  if (user.role === "admin" && !user.suspended) check(await users.countDocuments(activeAdmin, { session }) > 1, 409);
  await updateAccount(_id, fields, session);
  return { details: { fields, previousRole: user.role } };
}));

async function doctor(_id, session) {
  const user = await users.findOne({ _id, role: "operator" }, { session });
  const record = await profiles.findOne({ _id }, { session });
  check(user && record, 404);
  return record;
}

function pending(record, version) {
  check(record.reviewStatus === "pending" && record.application && record.submittedAt?.toISOString() === version, 409);
}

admin.get("/doctors/:id/:file", change("credential", async ({ params, query }, id, session) => {
  check(["license", "certificate"].includes(params.file));
  const record = await doctor(id, session);
  pending(record, query.version);
  const file = record.application[params.file];
  check(file?.buffer, 404);
  return { bytes: Buffer.from(file.buffer), details: { file: params.file, submittedAt: record.submittedAt } };
}));

admin.patch("/doctors/:id", change("verification", async ({ body }, _id, session) => {
  const record = await doctor(_id, session);
  const { action, reason, version } = body ?? {};
  const fields = {};
  if (["approved", "rejected"].includes(action)) {
    pending(record, version);
    check(typeof reason === "string" && reason.trim() && reason.length <= 500);
    fields.reviewStatus = action;
    fields.reviewReason = reason.trim();
    fields.reviewedAt = new Date();
    if (action === "approved") {
      check(record.application.license?.buffer && record.application.certificate?.buffer && record.application.clinic, 409);
      const { license, certificate, ...approved } = record.application;
      const slug = await resolveDepartment(approved, session);
      check(slug !== false, 409);
      if (slug) approved.departmentSlug = slug;
      fields.approved = approved;
      fields.active = true;
    }
  } else {
    check(["enable", "disable"].includes(action));
    check(record.approved?.clinic, 409);
    fields.active = action === "enable";
  }
  await profiles.updateOne({ _id }, { $set: fields }, { session });
  // Rejecting an amendment retains the previously approved listing.
  if (fields.active !== undefined) await updateAccount(_id, { operatorVerified: fields.active }, session);
  else await db.collection("session").deleteMany({ userId: _id }, { session });
  return { details: { decision: action, reason: fields.reviewReason, submittedAt: record.submittedAt } };
}));

function catalog(publicOnly) {
  return async (req, res) => {
    const rows = await departments.find(publicOnly ? { active: true } : {}, {
      projection: { _id: publicOnly ? 0 : 1, name: 1, description: 1, slug: 1, active: 1 },
    }).sort({ order: 1, name: 1 }).toArray();
    res.json({ rows });
  };
}
export const publicDepartments = catalog(true);
admin.get("/departments", catalog(false));

async function saveDepartment({ body }, _id, session, create) {
  const { name, description, active } = body ?? {};
  check(typeof name === "string" && name.trim() && name.length <= 80 &&
    typeof description === "string" && description.trim() && description.length <= 180 && typeof active === "boolean");
  const label = name.trim().normalize("NFKC").replace(/\s+/g, " ");
  const normalized = label.toLowerCase();
  const fields = { name: label, normalized, description: description.trim(), active };
  const entries = await departmentCatalog(session);
  check(!entries.some(entry => !entry._id.equals(_id) && matchesName(entry, label)), 409);
  if (create) {
    const slug = normalized.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
    check(slug && slug.length <= 80 && !entries.some(entry => matchesName(entry, slug)), 409);
    await departments.insertOne({ _id, ...fields, slug, order: 6 }, { session });
  } else {
    const previous = entries.find(entry => entry._id.equals(_id));
    check(previous, 404);
    const update = { $set: fields };
    if (previous.name !== label) update.$addToSet = { aliases: previous.name };
    const result = await departments.updateOne({ _id }, update, { session });
    check(result.matchedCount, 404);
  }
  return { details: { name: label, active } };
}
admin.post("/departments", change("createDepartment", (...args) => saveDepartment(...args, true)));
admin.patch("/departments/:id", change("editDepartment", saveDepartment));

admin.use((error, req, res, next) => res.sendStatus(503));
