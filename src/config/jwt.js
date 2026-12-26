import { APIError } from "better-auth/api";
import { createLocalJWKSet, jwtVerify } from "jose";
import { jwt } from "better-auth/plugins";
import { checkedOrigin } from "./origin.js";

export const issuer = checkedOrigin(process.env.BETTER_AUTH_URL);
export const audience = issuer + "/api";

export const accessTokens = jwt({
  disableSettingJwtHeader: true,
  jwks: { keyPairConfig: { alg: "EdDSA" } },
  jwt: {
    issuer,
    audience,
    expirationTime: "5m",
    definePayload({ user, session }) {
      if (user.suspended) throw new APIError("FORBIDDEN");
      // Better Auth adds sub, iat, exp, iss and aud. Never copy the session secret.
      return { sid: session.id };
    },
  },
});

export function verifyAccessToken(token, jwks) {
  return jwtVerify(token, createLocalJWKSet(jwks), {
    algorithms: ["EdDSA"], issuer, audience, maxTokenAge: "5m",
    requiredClaims: ["exp", "iat", "sub", "sid"],
  });
}
