import { checkedOrigin } from "../config/origin.js";

const sandbox = "https://sandbox.sslcommerz.com";
export const provider = "sslcommerz-sandbox";
const validId = value => typeof value === "string" && /^[a-zA-Z0-9._:-]{1,80}$/.test(value);

function credentials() {
  const { SSLCOMMERZ_STORE_ID: store_id, SSLCOMMERZ_STORE_PASSWORD: store_passwd, SSLCOMMERZ_IS_LIVE } = process.env;
  if (!store_id || !store_passwd || SSLCOMMERZ_IS_LIVE !== "false") throw new Error("Sandbox disabled");
  return { store_id, store_passwd };
}

export function callbackOrigin() {
  credentials();
  const url = new URL(checkedOrigin(process.env.SSLCOMMERZ_CALLBACK_ORIGIN || process.env.BETTER_AUTH_URL));
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("Invalid callback origin");
  }
  return url.origin;
}

export function hosted(url) {
  const parsed = typeof url === "string" && URL.parse(url);
  return parsed && parsed.origin === sandbox && !parsed.username && !parsed.password;
}

// No redirects or raw error logging: validation URLs contain the merchant password.
async function request(path, fields, post = false) {
  const params = new URLSearchParams({ ...credentials(), ...fields });
  const response = await fetch(sandbox + path + (post ? "" : "?" + params), {
    method: post ? "POST" : "GET", body: post ? params : undefined,
    redirect: "error", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Sandbox unavailable");
  return response.json();
}

export async function initiate(payment) {
  const base = callbackOrigin() + "/api/payments/sslcommerz/";
  const callback = event => base + event + "?ref=" + payment.transactionId;
  const result = await request("/gwprocess/v4/api.php", {
    tran_id: payment.transactionId, total_amount: (payment.amountMinor / 100).toFixed(2), currency: "BDT",
    success_url: callback("success"), fail_url: callback("fail"), cancel_url: callback("cancel"), ipn_url: base + "ipn",
    value_a: String(payment.appointmentId), shipping_method: "NO", num_of_item: "1",
    product_name: "Service reservation", product_category: "Service", product_profile: "general",
    cus_add1: "Demo Street 1", cus_city: "Dhaka", cus_postcode: "1000", cus_country: "Bangladesh",
    cus_name: "ClinicHop Demo", cus_email: "checkout@example.com", cus_phone: "01000000000",
  }, true);
  if (result.status === "FAILED") return null;
  if (result.status !== "SUCCESS" || !hosted(result.GatewayPageURL)) throw new Error("Invalid checkout");
  return result.GatewayPageURL;
}

const valid = status => ["VALID", "VALIDATED"].includes(status);

export async function evidence(transactionId, validationId) {
  const params = { format: "json", v: "1" };
  if (validationId !== undefined && !validId(validationId)) return null;
  if (!validationId) {
    // A browser failure/cancel redirect is only a hint. Query the merchant's order independently.
    const result = await request("/validator/api/merchantTransIDvalidationAPI.php", { ...params, tran_id: transactionId });
    if (result.APIConnect !== "DONE") return null;
    const rows = (Array.isArray(result.element) ? result.element : [result]).filter(row => row.tran_id === transactionId);
    const success = rows.find(row => valid(row.status));
    if (!success) {
      if (!rows.length || !rows.every(row => ["FAILED", "CANCELLED", "CANCEL"].includes(row.status))) return null;
      return { status: rows[0].status === "FAILED" ? "failed" : "cancelled" };
    }
    validationId = success.val_id;
    if (!validId(validationId)) return null;
  }
  const result = await request("/validator/api/validationserverAPI.php", { ...params, val_id: validationId });
  if (!valid(result.status) || result.tran_id !== transactionId || result.val_id !== validationId) return null;
  const amount = String(result.amount);
  return {
    status: "validated", validationId, bankId: validId(result.bank_tran_id) ? result.bank_tran_id : null,
    amountMinor: /^\d{1,8}(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null,
    currencyMismatch: Boolean(result.currency_type && result.currency_type !== "BDT"),
    currency: result.currency, risk: String(result.risk_level), reference: result.value_a,
  };
}
