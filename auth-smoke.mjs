// Opt-in integration check. Creates two synthetic accounts and retains them.
import { mock } from "node:test";
import app from "./src/app.js";
import { connectDB, client } from "./src/config/db.js";
import { randomUUID } from "node:crypto";

const server = app.listen(0, "127.0.0.1");
let cookies = new Map();
function check(ok, label) {
  console.log(ok ? "PASS" : "FAIL", label);
  if (!ok) process.exitCode = 1;
}
async function call(path, body, origin = process.env.CLIENT_URL.split(",")[0]) {
  const res = await fetch("http://127.0.0.1:" + server.address().port + "/api/auth/" + path, {
    method: body ? "POST" : "GET",
    headers: { origin, "Content-Type": "application/json",
      cookie: [...cookies].map(([k,v]) => k + "=" + v).join("; ") },
    body: JSON.stringify(body),
  });
  if (res.headers.get("x-content-type-options") !== "nosniff" ||
      res.headers.get("referrer-policy") !== "no-referrer" ||
      res.headers.get("x-frame-options") !== "DENY") throw Error("Missing authentication security headers");
  const headers = res.headers.getSetCookie();
  for (const header of headers) {
    const [key, value] = header.split(";")[0].split("=");
    if (value) cookies.set(key, value);
    else cookies.delete(key);
  }
  const bodyText = await res.text();
  const data = bodyText ? JSON.parse(bodyText) : null;
  console.log(path, res.status, data?.code || "");
  if (path !== "token" && /"(token|password)"\s*:/.test(JSON.stringify(data))) throw Error("Sensitive response");
  return { data, ok: res.ok, headers, status: res.status };
}

try {
  const db = await connectDB();
  const origin = process.env.CLIENT_URL.split(",")[0];
  const google = { provider: "google", callbackURL: origin + "/", errorCallbackURL: origin + "/login" };
  const social = "sign-in/social";
  check((await call(social, { ...google, additionalData: { role: "admin" } })).status === 400, "no social data injection");
  check((await call(social, { ...google, callbackURL: "https://example.invalid/" })).status === 403, "redirect origin");
  check((await call("link-social", google)).status === 404, "public provider linking disabled");
  const start = await call(social, google);
  const authorize = new URL(start.data.url);
  const callback = new URL("/api/auth/callback/google", process.env.BETTER_AUTH_URL);
  check(authorize.origin === "https://accounts.google.com" &&
    authorize.searchParams.get("redirect_uri") === callback.href &&
    authorize.searchParams.has("state"), "Google authorization and callback");
  const cancel = new URL(callback.pathname, "http://127.0.0.1:" + server.address().port);
  cancel.searchParams.set("state", authorize.searchParams.get("state"));
  cancel.searchParams.set("error", "access_denied");
  const redirect = await fetch(cancel, {
    redirect: "manual",
    headers: { cookie: [...cookies].map(([k,v]) => k + "=" + v).join("; ") },
  });
  check(redirect.status === 302 && redirect.headers.get("location").startsWith(google.errorCallbackURL) &&
    !(await call("get-session")).data, "cancelled consent leaves no session");
  cookies.clear();
  async function access(path, bearer) {
    const headers = bearer ? { Authorization: "Bearer " + bearer } : {};
    const res = await fetch("http://127.0.0.1:" + server.address().port + "/api/access/" + path, { headers });
    return res.status;
  }
  check(await access("profile") === 401, "missing JWT");
  check((await call("token")).status === 401, "no anonymous issuance");
  check((await call("admin/create-user", {})).status === 404, "no public admin creation");
  const keys = (await call("jwks")).data.keys;
  check(keys.length && keys.every(key => !key.d && key.kid), "public JWKS");
  const password = "Ab" + randomUUID();
  const signup = "sign-up/email";
  const account = { name: "ClinicHop QA", image: "https://i.ibb.co/test/avatar.png",
    email: randomUUID() + "@example.org", password, requestedRole: "operator" };
  check((await call(signup, account, "https://example.invalid")).status === 403, "origin");
  for (const patch of [{password:"Abc"}, {password:"abcdef"}, {password:"ABCDEF"},
      {image:"https://example.org/avatar.png"}, {image:"http://i.ibb.co/unsafe.png"},
      {requestedRole:"admin"}, {role:"admin"}, {operatorVerified:true}, {suspended:false}]) {
    check((await call(signup, {...account, ...patch})).status === 400, "registration denied");
  }
  for (const role of ["operator", "patient"]) {
    account.email = randomUUID() + "@example.org";
    account.requestedRole = role;
    const result = await call(signup, account);
    check(result.data?.user?.role === role, role);
    if (!result.ok) break;
    const { email } = account;
    const user = await db.collection("user").findOne({email}, {projection:{role:1,operatorVerified:1}});
    check(user?.role === role && user.operatorVerified === false, "stored role and verification");
    check(await db.collection("account").countDocuments({userId:user._id, providerId:"credential",
      password:{$type:"string",$ne:password}}) === 1, "credential stored without plaintext");
    check((await call("update-user",{name:"QA",role:"admin",operatorVerified:true})).status === 400, "profile escalation denied");
    check((await call("get-session")).data?.user?.role === role, "session restored");
    const token = (await call("token")).data.token;
    check(await access("profile", token) === 200, "valid JWT");
    check(await access("dashboard/" + role, token) === 200, "own dashboard");
    check(await access("dashboard/admin", token) === 403, "admin denied");
    check(await access("profile", token + "a") === 401, "tampered JWT");
    if (role === "patient") {
      mock.timers.enable({ apis: ["Date"], now: Date.now() + 301000 });
      try {
        check(await access("profile", token) === 401, "expired JWT");
      } finally {
        mock.timers.reset();
      }
      // Only change this run's randomly named patient and always restore it.
      const own = { _id: user._id, email };
      try {
        await db.collection("user").updateOne(own, { $set: { role: "operator" } });
        check(await access("dashboard/patient", token) === 403, "database role change");
        await db.collection("user").updateOne(own, { $set: { suspended: true } });
        check(await access("profile", token) === 403, "suspended user");
        check((await call("token")).status === 403, "suspended token issuance denied");
      } finally {
        await db.collection("user").updateOne(own, { $set: { role, suspended: false } });
      }
    }
    check((await call("sign-out",{})).ok && !(await call("get-session")).data, "signed out");
    check(await access("profile", token) === 401, "revoked session");
  }
  check((await call(signup,account)).status === 422, "duplicate");
  const login = {email:account.email,password};
  check((await call("sign-in/email",{...login,password:password+"x"})).status === 401,"wrong password");
  for (const rememberMe of [false,true]) {
    const result = await call("sign-in/email",{...login,rememberMe});
    const cookie = result.headers.find(h=>h.includes("session_token="));
    check(result.ok && /HttpOnly/i.test(cookie) && /Max-Age=/i.test(cookie) === rememberMe,"remember "+rememberMe);
    check((await call("get-session")).data?.user?.email === login.email,"reload");
    await call("sign-out",{});
  }
} catch (err) {
  console.error(err.name, err.code, err.stack?.split("\n").find(line=>line.includes("auth-smoke.mjs")));
  process.exitCode = 1;
} finally {
  server.close();
  await client.close();
}
