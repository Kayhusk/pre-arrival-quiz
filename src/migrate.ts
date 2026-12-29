import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Database } from "./database.ts";

export async function migrate(db: Database) {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  const directory = new URL("../migrations/", import.meta.url);
  const files = (await readdir(directory))
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name))
    .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]) || a.localeCompare(b));
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = (
      await db.query<{ checksum: string }>("SELECT checksum FROM schema_migrations WHERE version=$1", [file])
    ).rows[0];
    if (existing) {
      if (existing.checksum !== checksum) throw new Error(`Applied migration changed: ${file}`);
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations(version,checksum) VALUES ($1,$2)", [file, checksum]);
    });
  }
}
