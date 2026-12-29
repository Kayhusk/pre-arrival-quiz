import { createHash, randomUUID } from "node:crypto";
import { AppError } from "./config.ts";
import type { Database, Queries } from "./database.ts";

export const requestId = () => randomUUID();
export type RequestIdentity = { key: string; role: string; path: string };
function canonical(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key]))
      .join(",") +
    "}"
  );
}
export function checkedRequestKey(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(value))
    throw new AppError(400, "request_id_required", "Open a fresh form and try again.");
  return value;
}
/** Only short database work belongs here. A paid job stores its durable run ID, then runs outside this transaction. */
export async function idempotent<T>(
  db: Database,
  identity: RequestIdentity,
  body: unknown,
  work: (tx: Queries) => Promise<T>,
): Promise<T> {
  const key = checkedRequestKey(identity.key),
    hash = createHash("sha256").update(canonical(body)).digest("hex");
  return db.transaction(async (tx) => {
    await tx.query("INSERT INTO request_results(key,role,path,body_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [
      key,
      identity.role,
      identity.path,
      hash,
    ]);
    const row = (
      await tx.query<{ role: string; path: string; body_hash: string; response: T | null }>(
        "SELECT role,path,body_hash,response FROM request_results WHERE key=$1 FOR UPDATE",
        [key],
      )
    ).rows[0];
    if (row.role !== identity.role || row.path !== identity.path || row.body_hash !== hash)
      throw new AppError(409, "request_id_reused", "This form was already used for something else. Open a fresh form.");
    if (row.response !== null) return row.response;
    const result = await work(tx);
    if (result === undefined) throw new Error("An idempotent operation must return a stored result.");
    await tx.query("UPDATE request_results SET response=$2 WHERE key=$1", [key, JSON.stringify(result)]);
    return result;
  });
}

/** Let a domain operation join a short transaction without opening a second one. */
export function joinedDatabase(tx: Queries): Database {
  return {
    query: <T>(sql: string, params?: unknown[]) => tx.query<T>(sql, params),
    exec: (sql) => tx.exec(sql),
    transaction: (work) => work(tx),
    close: async () => {},
  };
}
