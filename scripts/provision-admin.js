import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";

// This instance is never mounted on Express. Only the local script may create admins.
export async function provisionAdmin(database, env) {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  const name = env.ADMIN_NAME?.trim() || "ClinicHop Admin";
  if (!email || !password || password.length < 16 || password.length > 128 ||
      !/[A-Z]/.test(password) || !/[a-z]/.test(password)) {
    throw new Error("Invalid admin configuration");
  }

  const setup = betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database,
    plugins: [admin()],
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
  });
  const { internalAdapter } = await setup.$context;
  const existing = await internalAdapter.findUserByEmail(email, { includeAccounts: true });
  if (existing) {
    if (existing.user.role !== "admin" ||
        !existing.accounts.some(account => account.providerId === "credential")) {
      throw new Error("Account conflict");
    }
    return "Admin already exists. No changes made.";
  }

  await setup.api.createUser({ body: { email, password, name, role: "admin" } });
  return "Admin created.";
}
