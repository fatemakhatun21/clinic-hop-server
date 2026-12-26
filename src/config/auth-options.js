import { accessTokens } from "./jwt.js";
import { APIError, createAuthMiddleware } from "better-auth/api";

export const origins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",").map((url) => new URL(url.trim()).origin);

const publicPaths = new Set([
  "/token", "/jwks",
  "/sign-in/social", "/callback/:id",
  "/sign-up/email", "/sign-in/email", "/get-session", "/sign-out", "/update-user",
]);

function invalid(message) {
  throw new APIError("BAD_REQUEST", { message });
}

function validateProfile({ name, image }, required) {
  if ((required || name !== undefined) && (typeof name !== "string" || !name.trim())) {
    invalid("Enter your full name.");
  }
  if (!required && image === undefined) return;
  const url = typeof image === "string" && URL.parse(image);
  if (!url || !/^https?:\/\//i.test(image) || /\s/.test(image) || url.username || url.password) {
    invalid("Enter a full HTTP or HTTPS image URL.");
  }
}

export const authOptions = {
  plugins: [accessTokens],
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins: origins,

  advanced: {
    ...(process.env.BETTER_AUTH_URL?.startsWith("https://")
      ? {
          useSecureCookies: true,
          defaultCookieAttributes: {
            sameSite: "none",
            secure: true,
            httpOnly: true,
          },
        }
      : {}),
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      requireEmailVerification: true,
    },
  },
  account: {
    accountLinking: { enabled: false },
    encryptOAuthTokens: true,
  },
  onAPIError: { errorURL: origins[0] + "/login" },
  emailAndPassword: { enabled: true, minPasswordLength: 6 },
  user: {
    additionalFields: {
      role: { type: "string", input: false, defaultValue: "patient" },
      suspended: { type: "boolean", input: false, defaultValue: false },
      operatorVerified: { type: "boolean", input: false, defaultValue: false },
    },
  },
  hooks: {
    before: createAuthMiddleware(async ({ path, body, params }) => {
      if (!publicPaths.has(path)) throw new APIError("NOT_FOUND");
      if (path === "/callback/:id" && params.id !== "google") throw new APIError("NOT_FOUND");
      if (path === "/sign-in/social") {
        // Only allow the browser redirect flow with the default Google scopes.
        if (body.provider !== "google" || body.idToken || body.additionalData ||
            body.additionalParams || body.scopes) invalid("Use Google sign-in.");
      }
      if (path === "/update-user") {
        if (Object.keys(body).some((key) => !["name", "image"].includes(key))) {
          invalid("Only name and image can be updated.");
        }
        validateProfile(body, false);
      }
      if (path !== "/sign-up/email") return;
      validateProfile(body, true);
      if (!["patient", "operator"].includes(body.requestedRole) ||
          "role" in body || "operatorVerified" in body || "suspended" in body) {
        invalid("Choose Patient or Doctor / Operator.");
      }
      const { password } = body;
      if (password.length < 6 || !/[A-Z]/.test(password) || !/[a-z]/.test(password)) {
        invalid("Use at least six characters with uppercase and lowercase letters.");
      }
    }),
    // Session secrets stay in HttpOnly cookies. Only /token returns a bearer JWT.
    after: createAuthMiddleware(async (ctx) => {
      const result = ctx.context.returned;
      if (result?.user && result.session) {
        const { id, userId, expiresAt } = result.session;
        return ctx.json({ user: result.user, session: { id, userId, expiresAt } });
      }
      if (result?.user && "token" in result) return ctx.json({ user: result.user });
    }),
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          const operator = ctx?.path === "/sign-up/email" && ctx.body.requestedRole === "operator";
          return { data: { ...user, role: operator ? "operator" : "patient", operatorVerified: false } };
        },
      },
    },
  },
};
