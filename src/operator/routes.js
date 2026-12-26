import { Router } from "express";
import { requireJwt, requireRole, requireVerifiedOperator } from "../middlewares/authorization.js";
import { profile, requireActiveProfile, submitProfile } from "./profile.js";
import { schedule } from "./slots.js";
import { analytics } from "./analytics.js";
import { queue } from "./visits.js";
import { requireIndividual } from "../clinical-access.js";

export const operator = Router();
const identity = [requireJwt, requireRole("operator")];
const verified = [requireVerifiedOperator, requireActiveProfile];

operator.get("/operator/profile", identity, profile);
operator.put("/operator/profile", identity, submitProfile);
operator.use("/slots", identity, verified, schedule);
operator.use("/operator/appointments", identity, requireIndividual, verified, queue);
operator.get("/analytics/operator", identity, verified, analytics);

operator.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.sendStatus(err.status === 413 ? 413 : 500);
});
