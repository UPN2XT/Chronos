import { assertProductionConfig } from "./config.js";
import mongoose from "mongoose";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function connectDatabase() {
  loadApiEnvironment();
  assertProductionConfig();
  await mongoose.connect(
    process.env.MONGODB_URI ??
      "mongodb://localhost:27017/chronos?replicaSet=rs0&directConnection=true",
  );
  return mongoose.connection;
}

export function loadApiEnvironment() {
  const envPath = fileURLToPath(new URL("../../.env", import.meta.url));
  if (existsSync(envPath)) process.loadEnvFile(envPath);
}
