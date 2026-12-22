import express from "express";
import { toNodeHandler } from "better-auth/node";
import { auth, origins } from "./config/auth.js";
import { registrationPhoto } from "./registration-photo.js";
import cors from "cors";

const app = express();

app.disable("x-powered-by");

app.use(
  cors({
    origin: origins,
    credentials: true,
  })
);

app.all("/api/auth/*splat", toNodeHandler(auth));

app.post("/api/registration/photo", registrationPhoto(origins));

app.use(express.json());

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
