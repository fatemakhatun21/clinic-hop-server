import assert from "node:assert/strict";
import test from "node:test";
import { checkedOrigin } from "./src/config/origin.js";
import { evidence, hosted, initiate } from "./src/payments/gateway.js";

test("origins require HTTPS outside development", () => {
  assert.equal(checkedOrigin("http://localhost:5000/", false), "http://localhost:5000");
  assert.equal(checkedOrigin("https://api.example.org/", true), "https://api.example.org");
  for (const value of [undefined, "https://localhost", "https://127.0.0.1", "http://api.example.org",
    "https://user@example.org", "https://example.org/path", "https://example.org?query"]) {
    assert.throws(() => checkedOrigin(value, true));
  }
});

test("sandbox uses only synthetic customer fields and validates processor responses", async t => {
  Object.assign(process.env, {
    SSLCOMMERZ_IS_LIVE: "false", SSLCOMMERZ_STORE_ID: "test", SSLCOMMERZ_STORE_PASSWORD: "test",
    SSLCOMMERZ_CALLBACK_ORIGIN: "https://api.example.org",
  });
  const checkout = "https://sandbox.sslcommerz.com/checkout/test";
  const payment = { transactionId: "CHtest", appointmentId: "demo", amountMinor: 15000 };
  const personal = { name: "Private", email: "private@example.org", phone: "Private", address: "Private" };
  let reply = { status: "SUCCESS", GatewayPageURL: checkout };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).origin, "https://sandbox.sslcommerz.com");
    assert.equal(options.redirect, "error");
    if (options.body) {
      const fields = Object.fromEntries(options.body);
      assert.equal(fields.total_amount, "150.00");
      assert.deepEqual(Object.fromEntries(Object.entries(fields).filter(([k]) => k.startsWith("cus_"))), {
        cus_name: "ClinicHop Demo", cus_email: "checkout@example.com", cus_phone: "01000000000",
        cus_add1: "Demo Street 1", cus_city: "Dhaka", cus_postcode: "1000", cus_country: "Bangladesh",
      });
      assert.doesNotMatch(options.body.toString(), /private/i);
    }
    return Response.json(reply);
  });
  assert.equal(await initiate(payment, personal, personal), checkout);
  assert.equal(hosted("https://example.org"), false);
  reply = { status: "SUCCESS", GatewayPageURL: "https://example.org" };
  await assert.rejects(initiate(payment), /Invalid checkout/);
  reply = { status: "VALID", val_id: "validation", tran_id: "other", amount: "150.00", currency: "BDT" };
  assert.equal(await evidence(payment.transactionId, "validation"), null);
  reply.tran_id = payment.transactionId;
  assert.equal((await evidence(payment.transactionId, "validation")).amountMinor, 15000);
});
