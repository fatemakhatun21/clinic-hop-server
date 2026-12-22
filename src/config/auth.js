import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { client, db } from "./db.js";
import { authOptions } from "./auth-options.js";

export { origins } from "./auth-options.js";

export const auth = betterAuth({
  ...authOptions,
  database: mongodbAdapter(db, { client }),
});
