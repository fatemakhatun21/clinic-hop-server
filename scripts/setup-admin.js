import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { client, connectDB } from "../src/config/db.js";
import { provisionAdmin } from "./provision-admin.js";

try {
  const db = await connectDB();
  console.log(await provisionAdmin(mongodbAdapter(db, { client }), process.env));
} catch {
  console.error("Admin setup failed. Check configuration, database access and existing email ownership.");
  process.exitCode = 1;
} finally {
  await client.close();
}
