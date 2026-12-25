import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { hashPassword } from "better-auth/crypto";

class ResetError extends Error {}

async function prompt() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY || process.argv.length !== 2) {
    throw new ResetError("Run in an interactive terminal without arguments or redirection.");
  }

  // Readline handles editing in raw mode. Discard all echoes, including paste and redraw.
  const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 });
  rl.on("SIGINT", () => rl.close());
  const lines = rl[Symbol.asyncIterator]();
  async function ask(label) {
    stdout.write(label);
    const { value, done } = await lines.next();
    stdout.write("\n");
    if (done || rl.closed) throw new ResetError("Cancelled. No changes made.");
    return value;
  }

  try {
    if (!stdin.isRaw) throw new ResetError("Hidden input unavailable. No changes made.");
    stdout.write("All entries are hidden. Press Ctrl+C to cancel.\n");
    const email = (await ask("Admin email: ")).trim().toLowerCase();
    if (!email) throw new ResetError("Email is required.");
    const password = await ask("New password (16–128 characters, uppercase and lowercase): ");
    if (password.length < 16 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password)) {
      throw new ResetError("Password does not meet the admin requirements.");
    }
    if (password !== await ask("Confirm new password: ")) {
      throw new ResetError("Passwords do not match. No changes made.");
    }
    return { email, password };
  } finally {
    rl.close();
    stdin.pause();
  }
}

async function reset() {
  const { email, password } = await prompt();
  const hash = await hashPassword(password);
  const { client, db } = await import("../src/config/db.js");
  try {
    await client.connect();
    return await client.withSession(session => session.withTransaction(async () => {
      const users = await db.collection("user").find({ email }, {
        session, projection: { role: 1 },
      }).limit(2).toArray();
      if (users.length !== 1 || users[0].role !== "admin") {
        throw new ResetError("No unique Admin account found. No changes made.");
      }
      const userId = users[0]._id;
      const accounts = db.collection("account");
      const filter = { userId, providerId: "credential" };
      const credentials = await accounts.find(filter, {
        session, projection: { _id: 1 },
      }).limit(2).toArray();
      if (credentials.length !== 1) {
        throw new ResetError("Expected one existing password account. No changes made.");
      }
      const update = await accounts.updateOne({
        ...filter, _id: credentials[0]._id, password: { $type: "string", $ne: "" },
      }, { $set: { password: hash } }, { session });
      if (update.modifiedCount !== 1) throw new ResetError("Password update refused. No changes made.");
      const revoked = await db.collection("session").deleteMany({ userId }, { session });
      return revoked.deletedCount;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
  } finally {
    await client.close();
  }
}

try {
  const count = await reset();
  console.log(`Admin password reset. Sessions revoked: ${count}.`);
} catch (error) {
  // Never print driver errors, queries, credentials or connection details.
  console.error(error instanceof ResetError ? error.message :
    "Reset could not be confirmed. Check database configuration and transaction support.");
  process.exitCode = 1;
}
