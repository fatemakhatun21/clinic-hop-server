// Opt-in integration check. Creates two synthetic accounts and retains them.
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
  const headers = res.headers.getSetCookie();
  for (const header of headers) {
    const [key, value] = header.split(";")[0].split("=");
    if (value) cookies.set(key, value);
    else cookies.delete(key);
  }
  const data = res.status === 404 ? null : await res.json();
  console.log(path, res.status, data?.code || "");
  if (/"(token|password)"\s*:/.test(JSON.stringify(data))) throw Error("Sensitive response");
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
  const password = "Ab" + randomUUID();
  const signup = "sign-up/email";
  const account = { name: "ClinicHop QA", image: "https://example.org/avatar.png",
    email: randomUUID() + "@example.org", password, requestedRole: "operator" };
  check((await call(signup, account, "https://example.invalid")).status === 403, "origin");
  for (const patch of [{password:"Abc"}, {password:"abcdef"}, {password:"ABCDEF"},
      {requestedRole:"admin"}, {role:"admin"}, {operatorVerified:true}]) {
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
    check((await call("sign-out",{})).ok && !(await call("get-session")).data, "signed out");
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
