import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import sharp from "sharp";
import { registrationPhoto } from "./src/registration-photo.js";

test("registration photo validation, re-encoding and upload limits", async (t) => {
  const origin = "http://localhost:3000";
  const app = express();
  app.post("/photo", registrationPhoto([origin]));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  const request = globalThis.fetch;
  const send = (body, type = "image/png", source = origin) =>
    request("http://127.0.0.1:" + server.address().port + "/photo", {
      method: "POST", body, headers: { origin: source, "Content-Type": type },
    });

  const previous = process.env.IMGBB_API_KEY;
  process.env.IMGBB_API_KEY = "test-only";
  t.after(() => {
    if (previous === undefined) delete process.env.IMGBB_API_KEY;
    else process.env.IMGBB_API_KEY = previous;
  });
  const image = "https://i.ibb.co/example/profile.webp";
  const host = t.mock.method(globalThis, "fetch", async (url, { body }) => {
    assert.equal(url, "https://api.imgbb.com/1/upload");
    const meta = await sharp(Buffer.from(await body.get("image").arrayBuffer())).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.width, 768);
    assert.equal(meta.exif, undefined);
    return Response.json({ success: true, data: { url: image, delete_url: "private" } });
  });

  const photo = sharp({ create: { width: 900, height: 400, channels: 3, background: "teal" } });
  const png = await photo.png().withMetadata().toBuffer();
  assert.equal((await send(png, "image/png", "https://example.org")).status, 403);
  assert.equal((await send(png, "image/svg+xml")).status, 415);
  assert.equal((await send(png, "image/jpeg")).status, 415);
  assert.equal((await send("invalid")).status, 422);
  assert.equal((await send(png.subarray(0, 50))).status, 422);
  assert.equal((await send(Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
  assert.equal(host.mock.callCount(), 0);
  for (const format of ["png", "jpeg", "webp"]) {
    const result = await send(await photo.toFormat(format).toBuffer(), "image/" + format);
    assert.deepEqual(await result.json(), { image });
  }
  host.mock.mockImplementation(async () => { throw new Error("host unavailable"); });
  assert.equal((await send(png)).status, 502);
  assert.equal((await send(png)).status, 502);
  assert.equal((await send(png)).status, 429);
  assert.equal(host.mock.callCount(), 5);
});
