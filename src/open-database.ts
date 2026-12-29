import { mkdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PostgresDatabase } from "./postgres.ts";
import { config } from "./config.ts";
import type { Database } from "./database.ts";

export async function openDatabase(
  purpose: "app" | "migration" = "app",
): Promise<{ db: Database; kind: "pglite" | "postgres" }> {
  const connectionString = purpose === "migration" ? process.env.DATABASE_URL_UNPOOLED : process.env.DATABASE_URL;
  if (connectionString) {
    if (!/^postgres(ql)?:\/\//.test(connectionString))
      throw new Error("The database environment value must be a PostgreSQL connection string.");
    return { db: new PostgresDatabase(connectionString), kind: "postgres" };
  }
  if (process.env.VERCEL || (purpose === "migration" && process.env.DATABASE_URL))
    throw new Error(
      `Missing ${purpose === "migration" ? "DATABASE_URL_UNPOOLED" : "DATABASE_URL"}. Hosted mode requires PostgreSQL; no disk fallback.`,
    );
  const dataDir = process.env.DATA_DIR || config.dataDir;
  await mkdir(dataDir, { recursive: true });
  return { db: new PGlite(dataDir), kind: "pglite" };
}
