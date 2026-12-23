import { ensurePatientCollections } from "./patient/schema.js";
import { ensureOperatorCollections } from "./operator/schema.js";
import { ensureAdminCollections } from "./admin/routes.js";
import { startExpiry } from "./booking/reservations.js";
import app from "./app.js";
import { connectDB } from "./config/db.js";

const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid PORT configuration");
}

async function startServer() {
  try {
    const db = await connectDB();
    await ensurePatientCollections(db);
    await ensureOperatorCollections(db);
    await ensureAdminCollections();
    await startExpiry();

    app.listen(port, () => {
      console.log(`Server running on port ${port}`);
    });
  } catch {
    console.error("Server startup failed. Check the environment and MongoDB connection.");
    process.exit(1);
  }
}

startServer();
