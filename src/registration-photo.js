import express from "express";
import { rateLimit } from "express-rate-limit";
import sharp from "sharp";

const formats = new Map([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const readImage = express.raw({
  type: [...formats.keys()],
  limit: 5 * 1024 * 1024,
  inflate: false,
});

export function registrationPhoto(origins) {
  return [
    (req, res, next) => {
      if (!origins.includes(req.get("origin"))) return res.sendStatus(403);
      next();
    },
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Too many uploads. Try again later." },
    }),
    readImage,
    async (req, res) => {
      const format = formats.get(req.get("content-type")?.split(";")[0].toLowerCase());
      if (!format || !req.body?.length) return res.sendStatus(415);

      let image;
      try {
        const photo = sharp(req.body, { limitInputPixels: 25000000, failOn: "warning" });
        const meta = await photo.metadata();
        if (meta.format !== format || meta.pages > 1) return res.sendStatus(415);
        // Fully decode and strip metadata, including location, before hosting.
        image = await photo.rotate().resize(768, 768, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 86 }).toBuffer();
      } catch {
        return res.sendStatus(422);
      }

      if (!process.env.IMGBB_API_KEY) return res.sendStatus(503);
      const form = new FormData();
      form.set("key", process.env.IMGBB_API_KEY);
      form.set("image", new Blob([image], { type: "image/webp" }), "profile.webp");
      try {
        const response = await fetch("https://api.imgbb.com/1/upload", {
          method: "POST", body: form, signal: AbortSignal.timeout(20000), redirect: "error",
        });
        const result = await response.json();
        const url = URL.parse(result.data?.url);
        if (!response.ok || !result.success || url?.origin !== "https://i.ibb.co" || url.username || url.password) {
          return res.sendStatus(502);
        }
        res.json({ image: url.href });
      } catch {
        res.sendStatus(502);
      }
    },
    (err, req, res, next) => {
      if (res.headersSent) return next(err);
      res.sendStatus(err.status === 413 ? 413 : 400);
    },
  ];
}
