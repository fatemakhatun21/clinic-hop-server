import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

test("Google callback creates patients, preserves roles and refuses email-only links", async (t) => {
  // Exercise the installed callback and session logic without Google credentials or database writes.
  Object.assign(process.env, {
    GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test",
    CLIENT_URL: "http://localhost:3000", BETTER_AUTH_URL: "http://localhost:5000",
    BETTER_AUTH_SECRET: randomUUID(),
  });
  const { authOptions } = await import("./src/config/auth-options.js");
  const records = { user: [], account: [], session: [], verification: [], jwks: [] };
  const local = betterAuth({ ...authOptions, database: memoryAdapter(records), logger: { disabled: true } });
  const context = await local.$context;
  const google = context.socialProviders.find((provider) => provider.id === "google");
  const user = { id: "subject-one", name: "Test", email: "test@example.org", emailVerified: true };
  t.mock.method(google, "validateAuthorizationCode", async () => ({ accessToken: "test-only" }));
  t.mock.method(google, "getUserInfo", async () => ({ user: { ...user }, data: { sub: user.id, email: user.email, email_verified: true } }));

  const base = process.env.BETTER_AUTH_URL + "/api/auth/";
  const origin = process.env.CLIENT_URL;
  const cookies = new Map();
  async function call(path, body) {
    const cookie = [...cookies].map(([key, value]) => key + "=" + value).join("; ");
    const response = await local.handler(new Request(base + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    for (const header of response.headers.getSetCookie()) {
      const [key, value] = header.split(";")[0].split("=");
      if (value) cookies.set(key, value);
      else cookies.delete(key);
    }
    return response;
  }
  async function login() {
    const start = await call("sign-in/social", { provider: "google", callbackURL: origin + "/" });
    const state = new URL((await start.json()).url).searchParams.get("state");
    const callback = await call("callback/google?code=test&state=" + encodeURIComponent(state));
    assert.equal(callback.status, 302);
    return (await call("get-session")).json();
  }

  const first = await login();
  assert.equal(first?.user.role, "patient");
  assert.equal(first.user.operatorVerified, false);
  assert.equal("token" in first.session, false);
  const { verifyAccessToken } = await import("./src/config/jwt.js");
  const { token } = await (await call("token")).json();
  const jwks = await (await call("jwks")).json();
  const { payload } = await verifyAccessToken(token, jwks);
  assert.equal(payload.sub, first.user.id);
  assert.equal(payload.sid, first.session.id);
  assert.equal(payload.exp - payload.iat, 300);
  assert.deepEqual(Object.keys(payload).sort(), ["aud", "exp", "iat", "iss", "sid", "sub"]);
  await call("sign-out", {});
  records.user[0].role = "operator";
  const second = await login();
  assert.equal(second?.user.role, "operator");
  await call("sign-out", {});
  user.id = "different-subject";
  assert.equal(await login(), null);
  assert.equal(records.account.length, 1);
  assert.equal(records.user.length, 1);
});
