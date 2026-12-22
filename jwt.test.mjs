import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

test("rejects incorrect JWT scope, missing claims and unrelated keys", async () => {
  process.env.BETTER_AUTH_URL = "http://localhost:5000";
  const { verifyAccessToken, issuer, audience } = await import("./src/config/jwt.js");
  const { publicKey, privateKey } = await generateKeyPair("EdDSA");
  const jwks = { keys: [{ ...await exportJWK(publicKey), kid: "test" }] };
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: "user", sid: "session", iss: issuer, aud: audience, iat: now, exp: now + 300 };
  const sign = (changes, key = privateKey) => new SignJWT({ ...claims, ...changes })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" }).sign(key);
  await verifyAccessToken(await sign({}), jwks);
  for (const change of [{ iss: "other" }, { aud: "other" }, { sid: undefined }, { exp: undefined }]) {
    await assert.rejects(verifyAccessToken(await sign(change), jwks), { code: "ERR_JWT_CLAIM_VALIDATION_FAILED" });
  }
  const unrelated = await generateKeyPair("EdDSA");
  await assert.rejects(verifyAccessToken(await sign({}, unrelated.privateKey), jwks),
    { code: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
});
