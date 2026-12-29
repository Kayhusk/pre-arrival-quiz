import { Pool } from "pg";
import type { Database, Queries } from "./database.ts";
import { config } from "./config.ts";

export class PostgresDatabase implements Database {
  pool: Pool;
  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: config.postgres.maxConnections,
      connectionTimeoutMillis: config.postgres.connectionTimeoutMs,
      idleTimeoutMillis: config.postgres.idleTimeoutMs,
    });
    this.pool.on("error", () => console.error("postgres_pool_error"));
  }
  async query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
    // No query name: no named prepared statements, session settings or temporary tables.
    const result = await this.pool.query(sql, params);
    return { rows: result.rows as T[] };
  }
  async exec(sql: string) {
    return this.pool.query(sql);
  }
  async transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query("BEGIN");
      const tx: Queries = {
        async query<R>(sql: string, params?: unknown[]) {
          return { rows: (await client.query(sql, params)).rows as R[] };
        },
        async exec(sql: string) {
          return client.query(sql);
        },
      };
      const result = await work(tx);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        broken = true;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }
  async close() {
    await this.pool.end();
  }
}
