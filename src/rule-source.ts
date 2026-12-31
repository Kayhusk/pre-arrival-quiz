import { AppError, config, getBuilding } from "./config.ts";
import type { Database } from "./database.ts";
import { sourceHash, readRules } from "./rules.ts";
import { bounded } from "./deadline.ts";
import { failure, logLine } from "./run-log.ts";
import { managedRules } from "./managed-rules.ts";

export type RulesState = {
  text: string;
  hash: string;
  version?: string;
  cached: boolean;
  recordedAt: string | null;
  failedSince?: string | null;
  allowCached?: boolean;
  /** False for a quiz stand-in, rather than a successfully read source page. */
  confirmed?: boolean;
};
type SourceRow = {
  source_url: string;
  rules_text: string | null;
  rules_hash: string | null;
  checked_at: string | null;
  failed_since: string | null;
  last_error: string | null;
  tried: number | null;
};

export async function fetchMarkdown(
  address: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  headers: Record<string, string> = {},
) {
  // Only the owner's configured address is fetched. Redirects cannot carry access codes elsewhere.
  const response = await fetcher(address, {
    signal,
    redirect: "error",
    headers: { accept: "text/markdown, text/plain", ...headers },
  });
  if (response.status !== 200)
    throw new AppError(502, "rules_fetch_failed", "The rules address did not return a rules page.");
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!["text/markdown", "text/plain", "text/x-markdown"].includes(type))
    throw new AppError(502, "rules_format", "The rules address must return Markdown or plain text.");
  const declared = Number(response.headers.get("content-length"));
  if (declared > config.generation.sourceLimitBytes) {
    await response.body?.cancel();
    throw new AppError(502, "rules_too_large", "The rules page is too large.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > config.generation.sourceLimitBytes)
          throw new AppError(502, "rules_too_large", "The rules page is too large.");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new AppError(502, "rules_encoding", "The rules page must use UTF-8.");
  }
  if (!text.trim() || text.includes("\0") || /<\s*(!doctype|html|head|body)\b/i.test(text))
    throw new AppError(502, "rules_format", "The rules address returned an empty page or HTML instead of Markdown.");
  return text;
}

export class RuleSource {
  db: Database;
  origin: string;
  fetcher: typeof fetch;
  now: () => Date;
  authorization?: string;
  private reading = new Map<string, Promise<RulesState>>();
  readLocal?: (buildingId: string) => string;
  constructor(
    db: Database,
    origin: string,
    options: { fetcher?: typeof fetch; now?: () => Date; accessCode?: string } = {},
  ) {
    this.db = db;
    this.origin = origin;
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? (() => new Date());
    // A supplied transport replaces source IO for tests. Production relative URLs name bundled rules.
    if (!options.fetcher) this.readLocal = readRules;
    if (options.accessCode)
      this.authorization = "Basic " + Buffer.from("demo:" + options.accessCode).toString("base64");
  }
  /** For page views: what was read, or tried in vain, within the last seconds. The database keeps it, so every server instance and every new quiz agree on it. */
  async recent(buildingId: string): Promise<RulesState> {
    const edited = await managedRules(this.db, buildingId);
    if (edited) return edited;
    const building = getBuilding(buildingId),
      row = await this.row(buildingId),
      age = this.now().getTime() - (row?.tried ?? -Infinity);
    if (
      !(this.readLocal && building.rulesUrl.startsWith("/")) &&
      row &&
      row.source_url === building.rulesUrl &&
      age >= 0 &&
      age < config.rulesMemorySeconds * 1000
    )
      return this.saved(buildingId, row);
    // Whoever comes while the address is being read waits for that same answer.
    const current =
      this.reading.get(buildingId) ?? this.refresh(buildingId).finally(() => this.reading.delete(buildingId));
    this.reading.set(buildingId, current);
    return current;
  }
  /** Always asks the address. */
  async refresh(buildingId: string, signal?: AbortSignal): Promise<RulesState> {
    const edited = await managedRules(this.db, buildingId);
    if (edited) return edited;
    const building = getBuilding(buildingId),
      address = new URL(building.rulesUrl, this.origin);
    const stamp = this.now().toISOString();
    try {
      const local = this.readLocal && building.rulesUrl.startsWith("/");
      const reader: typeof fetch = local
        ? async () => {
            if (![`/raw-rules/${buildingId}`, `/rules/${buildingId}`].includes(address.pathname))
              throw new AppError(
                502,
                "rules_relative_path",
                "This relative rules address is not a bundled rules page.",
              );
            return new Response(this.readLocal!(buildingId), {
              headers: { "content-type": "text/markdown; charset=utf-8" },
            });
          }
        : this.fetcher;
      const text = await bounded(
        (s) =>
          fetchMarkdown(
            address.href,
            s,
            reader,
            address.origin === this.origin && this.authorization ? { authorization: this.authorization } : {},
          ),
        config.generation.sourceTimeoutMs,
        signal,
      );
      const hash = sourceHash(text);
      await this.db.query(
        `INSERT INTO rule_sources(building_id,source_url,rules_text,rules_hash,checked_at,tried_at) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT(building_id) DO UPDATE SET source_url=$2,rules_text=$3,rules_hash=$4,checked_at=$5,tried_at=$6,failed_since=NULL,last_error=NULL`,
        [buildingId, building.rulesUrl, text, hash, stamp, this.now().toISOString()],
      );
      return { text, hash, cached: false, recordedAt: stamp, confirmed: true };
    } catch (error) {
      // A quiz that ran out of time says nothing about the address.
      if (signal?.aborted) throw error;
      const code = error instanceof AppError ? error.code : "rules_unreachable";
      logLine({ step: "rules-page", building: buildingId, ok: false, ...failure(error) });
      await this.db.query(
        `INSERT INTO rule_sources(building_id,source_url,failed_since,last_error,tried_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT(building_id) DO UPDATE SET failed_since=CASE WHEN rule_sources.source_url=$2 THEN COALESCE(rule_sources.failed_since,$3) ELSE $3 END,
          rules_text=CASE WHEN rule_sources.source_url=$2 THEN rule_sources.rules_text END,rules_hash=CASE WHEN rule_sources.source_url=$2 THEN rule_sources.rules_hash END,
          checked_at=CASE WHEN rule_sources.source_url=$2 THEN rule_sources.checked_at END,source_url=$2,last_error=$4,tried_at=$5`,
        [buildingId, building.rulesUrl, stamp, code, this.now().toISOString()],
      );
      return this.saved(buildingId, (await this.row(buildingId))!);
    }
  }
  private async row(buildingId: string) {
    return (
      await this.db.query<SourceRow>(
        "SELECT source_url,rules_text,rules_hash,checked_at::text,failed_since::text,last_error,(extract(epoch FROM tried_at)*1000)::float8 AS tried FROM rule_sources WHERE building_id=$1",
        [buildingId],
      )
    ).rows[0] as SourceRow | undefined;
  }
  /** The outcome of the last reading, without asking the address. */
  private async saved(buildingId: string, row: SourceRow): Promise<RulesState> {
    if (row.rules_text !== null && row.rules_hash) {
      const page = { text: row.rules_text, hash: row.rules_hash, recordedAt: row.checked_at, confirmed: true };
      return row.failed_since
        ? { ...page, cached: true, failedSince: row.failed_since, allowCached: true }
        : { ...page, cached: false };
    }
    const seen = (
      await this.db.query<{ body: string; hash: string; at: string }>(
        "SELECT body,hash,seen_at::text AS at FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC LIMIT 1",
        [buildingId],
      )
    ).rows[0];
    if (seen)
      return {
        text: seen.body,
        hash: seen.hash,
        recordedAt: seen.at,
        cached: true,
        failedSince: row.failed_since,
        allowCached: true,
        confirmed: true,
      };
    // The quiz stays readable but cannot create a new update draft.
    const previous = (
      await this.db.query<{ definition: { rulesText: string; rulesHash: string; recordedAt: string } }>(
        `SELECT q.definition FROM quiz_versions q JOIN current_quizzes c ON c.quiz_id=q.id WHERE c.building_id=$1`,
        [buildingId],
      )
    ).rows[0]?.definition;
    if (previous)
      return {
        text: previous.rulesText,
        hash: previous.rulesHash,
        cached: true,
        recordedAt: previous.recordedAt,
        failedSince: row.failed_since,
        allowCached: true,
        confirmed: false,
      };
    throw new AppError(
      502,
      row.last_error ?? "rules_unreachable",
      "The rules address is unavailable, and no checked rules have been saved.",
    );
  }
}
