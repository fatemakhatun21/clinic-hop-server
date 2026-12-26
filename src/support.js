import { ObjectId } from "mongodb";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { db } from "./config/db.js";
import { origins } from "./config/auth.js";
import { requireJwt, requireRole } from "./middlewares/authorization.js";

export const support = express.Router();
const tickets = db.collection("supportTickets");
const json = express.json({ limit: "12kb", inflate: false });
const statuses = ["open", "in_progress", "resolved", "closed"];

function configuredIds(key) {
  const ids = process.env[key]?.split(",").map(value => value.trim().toLowerCase()) ?? [];
  return ids.every(id => /^[a-f0-9]{24}$/.test(id)) ? ids : [];
}

// A shared password cannot establish which evaluator submitted a message.
// Without a configured demo boundary even an Admin sees only this session.
function scope(req) {
  const id = String(req.auth.userId);
  const shared = configuredIds("SUPPORT_SHARED_USER_IDS");
  const sessionOnly = !shared.length || shared.includes(id);
  const staff = !sessionOnly && req.auth.role === "admin" && configuredIds("SUPPORT_STAFF_IDS").includes(id);
  const owner = { ownerId: req.auth.userId,
    ...(sessionOnly ? { ownerSession: req.sessionId } : { $or: [
      { sessionOnly: false }, { ownerSession: req.sessionId },
    ] }) };
  return { sessionOnly, staff, owner, inbox: staff ? {} : { ownerId: req.auth.userId, ownerSession: req.sessionId } };
}

function origin(req, res, next) {
  if (!origins.includes(req.get("origin"))) return res.sendStatus(403);
  next();
}

support.post("/", rateLimit({ windowMs: 60000, limit: 5 }), origin,
  (req, res, next) => req.get("authorization") !== undefined ? requireJwt(req, res, next) : next(),
  json, async (req, res) => {
    const limits = { name: [2, 80], email: [3, 254], subject: [5, 120], message: [10, 2000] };
    const data = {};
    if (Object.keys(req.body ?? {}).length !== 4) return res.sendStatus(400);
    for (const [key, [min, max]] of Object.entries(limits)) {
      const value = req.body[key];
      if (typeof value !== "string" || value.trim().length < min || value.length > max) return res.sendStatus(400);
      data[key] = value.trim();
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return res.sendStatus(400);
    const ownership = req.auth ? { ownerId: req.auth.userId, ownerSession: req.sessionId,
      sessionOnly: scope(req).sessionOnly } : {};
    const { insertedId } = await tickets.insertOne({ ...data, ...ownership,
      status: "open", createdAt: new Date(), version: 0, events: [] });
    res.set("Cache-Control", "no-store").status(201).json({ ticket: insertedId });
  });

support.use(requireJwt);

function list(admin) {
  return async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const { status } = req.query;
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000 ||
        (status !== undefined && !statuses.includes(status)) ||
        Object.keys(req.query).some(key => !["page", "status"].includes(key))) return res.sendStatus(400);
    const { owner, inbox, sessionOnly, staff } = scope(req);
    const filter = { ...(admin ? inbox : owner), ...(status && { status }) };
    const items = await tickets.find(filter, { projection: {
      subject: 1, message: 1, status: 1, createdAt: 1, updatedAt: 1, version: 1, ownerId: 1,
      "events.status": 1, "events.at": 1, "events.reply": 1,
    } }).sort({ _id: -1 }).skip((page - 1) * 20).limit(21).toArray();
    res.json({ items: items.slice(0, 20).map(({ ownerId, ...ticket }) =>
      ({ version: 0, events: [], ...ticket, linked: Boolean(ownerId) })),
      hasMore: items.length > 20, sessionOnly: admin ? !staff : sessionOnly });
  };
}

support.get("/mine", list(false));
support.get("/", requireRole("admin"), list(true));
support.patch("/:id", requireRole("admin"), origin,
  rateLimit({ windowMs: 60000, limit: 30, keyGenerator: req => String(req.auth.userId) }),
  json, async (req, res) => {
    const { status, version, reply } = req.body ?? {};
    if (!ObjectId.isValid(req.params.id) || !statuses.includes(status) ||
        !Number.isSafeInteger(version) || version < 0 || typeof reply !== "string" || reply.length > 2000 ||
        Object.keys(req.body).length !== 3) return res.sendStatus(400);
    const filter = { ...scope(req).inbox, _id: new ObjectId(req.params.id) };
    const current = await tickets.findOne(filter, { projection: { status: 1, version: 1 } });
    if (!current) return res.sendStatus(404);
    if ((current.version ?? 0) !== version) return res.sendStatus(409);
    const text = reply.trim();
    if ((!text && status === current.status) ||
        (current.status === "closed" && (status !== "open" || text))) return res.sendStatus(400);
    const at = new Date();
    const event = { at, status, actorId: req.auth.userId, ...(text && { reply: text }) };
    const result = await tickets.updateOne({ ...filter, status: current.status,
      version: version === 0 ? { $in: [null, 0] } : version },
      { $set: { status, updatedAt: at }, $inc: { version: 1 }, $push: { events: event } });
    res.sendStatus(result.modifiedCount ? 204 : 409);
  });
