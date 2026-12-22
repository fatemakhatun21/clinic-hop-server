import dns from "node:dns/promises";

dns.setServers(["8.8.8.8", "1.1.1.1"]);

import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.DB_NAME;

if (!uri || !dbName) {
  throw new Error("Missing MongoDB configuration");
}

export const client = new MongoClient(uri);
export const db = client.db(dbName);

export async function connectDB() {
  await client.connect();
  await db.command({ ping: 1 });

  console.log("MongoDB connected successfully");

  return db;
}
