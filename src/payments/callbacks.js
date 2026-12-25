import express from "express";
import { rateLimit } from "express-rate-limit";
import { origins } from "../config/auth.js";
import { db } from "../config/db.js";
import { provider } from "./gateway.js";
import { reconcile } from "./service.js";

export const callbacks = express.Router();
callbacks.use(rateLimit({ windowMs: 60000, limit: 120, legacyHeaders: false }));
callbacks.post("/:event", express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 120 }),
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { event } = req.params;
    if (!["success", "fail", "cancel", "ipn"].includes(event)) return res.sendStatus(404);
    if (!req.is("application/x-www-form-urlencoded")) return res.sendStatus(415);
    const { tran_id, val_id } = req.body ?? {};
    const transactionId = tran_id ?? req.query.ref;
    if (typeof transactionId !== "string" || !/^CH[a-f0-9]{28}$/.test(transactionId) ||
        (req.query.ref !== undefined && req.query.ref !== transactionId) ||
        (val_id && (typeof val_id !== "string" || !/^[a-zA-Z0-9.:_-]{1,80}$/.test(val_id)))) return res.sendStatus(400);
    const payment = await db.collection("payments").findOne({ provider, transactionId });
    if (!payment) return res.sendStatus(404);
    let result;
    try { result = await reconcile(payment, val_id || undefined); }
    catch { if (event === "ipn") return res.sendStatus(503); }
    if (event === "ipn") return res.sendStatus(result ? 200 : 503);
    const outcome = { paid: "success", failed: "failure", cancelled: "cancel" }[result?.status] || "pending";
    res.redirect(303, origins[0] + "/payment/" + outcome + "?id=" + payment._id);
  });
callbacks.use((err, req, res, next) => res.sendStatus(err.status === 413 ? 413 : err.status === 400 ? 400 : 503));
