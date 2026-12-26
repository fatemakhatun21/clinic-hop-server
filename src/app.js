import { fileURLToPath } from "node:url";
import { community } from "./community.js";
import { personalProfile } from "./personal-profile.js";
import express from "express";
import { toNodeHandler } from "better-auth/node";
import { auth, origins } from "./config/auth.js";
import { registrationPhoto } from "./registration-photo.js";
import { requireJwt, requireRole, roles } from "./middlewares/authorization.js";
import { patient } from "./patient/routes.js";
import { operator } from "./operator/routes.js";
import cors from "cors";

import { assistant } from "./assistant/routes.js";
import { callbacks } from "./payments/callbacks.js";
import { directory } from "./booking/directory.js";
import { admin, publicDepartments } from "./admin/routes.js";

const app = express();

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (process.env.NODE_ENV === "production") res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});
app.get("/googlec8e062d19f3e2c9d.html", (req, res) => {
  res.sendFile(
    fileURLToPath(
      new URL("../googlec8e062d19f3e2c9d.html", import.meta.url)
    )
  );
});
app.use(
  cors({
    origin: origins,
    credentials: true,
  })
);

app.all("/api/auth/*splat", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}, toNodeHandler(auth));

app.post("/api/registration/photo", registrationPhoto(origins));

app.use("/api/payments/sslcommerz", callbacks);
app.use("/api/assistant", assistant);
app.use("/api", community);
app.use(express.json());
app.use("/api/doctors", directory);
app.use("/api/patient", patient);
app.use("/api/profile", requireJwt, requireRole(...roles), personalProfile);
app.use("/api/admin", admin);
app.get("/api/departments", publicDepartments);
app.use("/api", operator);

function accountAccess(req, res) {
  res.json(req.auth);
}

app.get("/api/access/profile", requireJwt, accountAccess);
for (const role of roles) {
  app.get("/api/access/dashboard/" + role, requireJwt, requireRole(role), accountAccess);
}

app.get("/", (req, res) => {
  res.json({
    name: "ClinicHop API",
    message: "ClinicHop server is running",
    status: "success",
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
  });
});

export default app;
