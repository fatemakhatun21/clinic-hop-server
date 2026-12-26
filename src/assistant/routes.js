import express from "express";
import { rateLimit } from "express-rate-limit";
import { requireJwt, requireRole, roles } from "../middlewares/authorization.js";
import { scenarios, topics } from "./lessons.js";
import { answer } from "./gemini.js";
import { guide } from "./guide.js";
import { configured, educate } from "./education.js";

export const assistant = express.Router();

function evaluator(req, res, next) {
  // Supervised Bangladesh-only workstation. Never infer location from client-supplied headers.
  const allowed = (process.env.AI_DEMO_BD_ADULT_IDS || "").split(",").map(id => id.trim());
  const local = ["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
  if (process.env.AI_DEMO_ENABLED !== "true" || process.env.AI_DEMO_REGION !== "BD" ||
      !local || req.get("forwarded") || req.get("x-forwarded-for") || req.get("x-real-ip") ||
      !allowed.includes(String(req.auth.userId))) return res.sendStatus(403);
  if (Object.keys(req.query).length) return res.sendStatus(400);
  next();
}

assistant.use(requireJwt, requireRole(...roles));
function remoteDemo(req) {
  return (process.env.AI_GUIDE_GEMINI_IDS || "").split(",")
    .some(id => /^[a-f\d]{24}$/i.test(id.trim()) && id.trim().toLowerCase() === String(req.auth.userId));
}

const catalog = (req, res) => res.json({
  ...(req.path === "/guide/catalog" && { education: configured(), gemini: !configured() && remoteDemo(req) }),
  scenarios: Object.entries(scenarios).map(([id, { title, story, department }]) => ({ id, title, story, department })),
  topics: Object.entries(topics).map(([id, label]) => ({ id, label })),
});

const budget = rateLimit({ limit: 20, windowMs: 60000, keyGenerator: () => "demo", legacyHeaders: false });
const perUser = rateLimit({ limit: 5, windowMs: 60000,
  keyGenerator: req => String(req.auth.userId), standardHeaders: "draft-8", legacyHeaders: false });

const parse = express.json({ limit: "1kb", inflate: false });
function validate(req, res, next) {
  const { scenario, topic, locale, accepted, previous } = req.body ?? {};
  const interactive = req.path === "/guide/chat" && remoteDemo(req);
  if (interactive && (!Array.isArray(previous) || previous.length > 3 ||
      previous.some(id => typeof id !== "string" || !Object.hasOwn(topics, id)))) return res.sendStatus(400);
  if (accepted !== true || Object.keys(req.body).length !== (interactive ? 5 : 4) ||
      typeof scenario !== "string" || !Object.hasOwn(scenarios, scenario) ||
      typeof topic !== "string" || !Object.hasOwn(topics, topic) ||
      !["en", "bn"].includes(locale)) return res.sendStatus(400);
  next();
}

assistant.use("/guide", requireRole("patient"), (req, res, next) =>
  Object.keys(req.query).length ? res.sendStatus(400) : next());
assistant.get("/guide/catalog", catalog);
assistant.post("/guide/questions", perUser, budget, express.json({ limit: "5kb", inflate: false }), async (req, res) => {
  const { status, ...result } = await educate(req.body);
  if (status !== 200) return res.sendStatus(status);
  res.json(result);
});
assistant.post("/guide/chat", parse, perUser, budget, validate, async (req, res) => {
  if (remoteDemo(req)) {
    const result = await answer(req.body, true);
    if (result.status !== 200) return res.sendStatus(result.status);
    return res.json({ text: result.text, next: result.next, department: scenarios[req.body.scenario].department, model: "gemini" });
  }
  res.json(await guide(req.body));
});

assistant.use(evaluator);
assistant.get("/catalog", catalog);
assistant.post("/chat", parse, perUser, budget, validate, async (req, res) => {
  const { scenario, topic, locale } = req.body;
  const result = await answer({ scenario, topic, locale });
  if (result.status !== 200) return res.sendStatus(result.status);
  res.json({ text: result.text, department: scenarios[scenario].department });
});

assistant.use((error, req, res, next) => {
  res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 503);
});
