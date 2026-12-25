import express from "express";
import { rateLimit } from "express-rate-limit";
import { requireJwt, requireRole, roles } from "../middlewares/authorization.js";
import { scenarios, topics } from "./lessons.js";
import { answer } from "./gemini.js";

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

assistant.use(requireJwt, requireRole(...roles), evaluator);
assistant.get("/catalog", (req, res) => res.json({
  scenarios: Object.entries(scenarios).map(([id, { title, story, department }]) => ({ id, title, story, department })),
  topics: Object.entries(topics).map(([id, label]) => ({ id, label })),
}));

const budget = rateLimit({ limit: 20, windowMs: 60000, keyGenerator: () => "demo", legacyHeaders: false });
const perUser = rateLimit({ limit: 5, windowMs: 60000,
  keyGenerator: req => String(req.auth.userId), standardHeaders: "draft-8", legacyHeaders: false });

assistant.post("/chat", express.json({ limit: "1kb", inflate: false }), perUser, budget, async (req, res) => {
  const { scenario, topic, locale, accepted } = req.body ?? {};
  if (accepted !== true || Object.keys(req.body).length !== 4 ||
      typeof scenario !== "string" || !Object.hasOwn(scenarios, scenario) ||
      typeof topic !== "string" || !Object.hasOwn(topics, topic) ||
      !["en", "bn"].includes(locale)) return res.sendStatus(400);
  const result = await answer({ scenario, topic, locale });
  if (result.status !== 200) return res.sendStatus(result.status);
  res.json({ text: result.text, department: scenarios[scenario].department });
});

assistant.use((error, req, res, next) => {
  res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 503);
});
