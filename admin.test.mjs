import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { provisionAdmin } from "./scripts/provision-admin.js";

test("CLI creates one admin, supports password login and refuses takeover", async () => {
  const records = { user: [], account: [], session: [], verification: [] };
  const database = memoryAdapter(records);
  const env = {
    ADMIN_EMAIL: "setup@example.org", ADMIN_PASSWORD: "Aa" + randomUUID(),
    BETTER_AUTH_URL: "http://localhost:5000", BETTER_AUTH_SECRET: randomUUID(),
  };
  await assert.rejects(provisionAdmin(database, { ...env, ADMIN_PASSWORD: "" }));
  await provisionAdmin(database, env);
  await provisionAdmin(database, { ...env, ADMIN_PASSWORD: "Aa" + randomUUID() });
  assert.equal(records.user.length, 1);
  assert.equal(records.account.length, 1);
  assert.equal(records.session.length, 0);
  assert.equal(records.account[0].password !== env.ADMIN_PASSWORD, true);
  const login = betterAuth({
    database, baseURL: env.BETTER_AUTH_URL, secret: env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true },
    user: { additionalFields: { role: { type: "string", input: false } } },
  });
  const { user } = await login.api.signInEmail({
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  });
  assert.equal(user.role, "admin");
  records.user[0].role = "patient";
  await assert.rejects(provisionAdmin(database, env), /Account conflict/);
  assert.equal(records.user[0].role, "patient");
});
