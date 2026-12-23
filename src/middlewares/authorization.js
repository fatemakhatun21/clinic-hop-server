import { errors } from "jose";
import { ObjectId } from "mongodb";
import { auth } from "../config/auth.js";
import { verifyAccessToken } from "../config/jwt.js";
import { db } from "../config/db.js";

export const roles = ["patient", "operator", "admin"];

function unauthorized(res) {
  return res.set("WWW-Authenticate", "Bearer").status(401).json({ error: "Authentication required" });
}

function forbidden(res) {
  return res.status(403).json({ error: "Access denied" });
}

export async function requireJwt(req, res, next) {
  res.set("Cache-Control", "no-store");
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.get("authorization"))?.[1];
  if (!token) return unauthorized(res);

  try {
    // Read the plugin's public JWKS in process, never a URL supplied by a caller.
    const { payload } = await verifyAccessToken(token, await auth.api.getJwks());
    const { sub, sid } = payload;
    if (![sub, sid].every(id => typeof id === "string" && ObjectId.isValid(id))) {
      return unauthorized(res);
    }

    const userId = new ObjectId(sub);
    const [session, user] = await Promise.all([
      db.collection("session").findOne(
        { _id: new ObjectId(sid), userId, expiresAt: { $gt: new Date() } },
        { projection: { _id: 1 } },
      ),
      db.collection("user").findOne(
        { _id: userId },
        { projection: { role: 1, suspended: 1, operatorVerified: 1 } },
      ),
    ]);
    if (!session || !user) return unauthorized(res);
    if (user.suspended || !roles.includes(user.role)) return forbidden(res);
    req.sessionId = new ObjectId(sid);
    req.auth = { userId, role: user.role, operatorVerified: user.operatorVerified === true };
  } catch (error) {
    if (error instanceof errors.JOSEError) return unauthorized(res);
    return res.status(503).json({ error: "Authorization unavailable" });
  }
  next();
}

export function requireRole(...allowed) {
  if (!allowed.length || !allowed.every(role => roles.includes(role))) {
    throw new Error("Invalid role policy");
  }
  return (req, res, next) => {
    if (!req.auth) return unauthorized(res);
    if (!allowed.includes(req.auth.role)) return forbidden(res);
    next();
  };
}

export function requireVerifiedOperator(req, res, next) {
  if (!req.auth) return unauthorized(res);
  if (req.auth.role !== "operator" || !req.auth.operatorVerified) return forbidden(res);
  next();
}
