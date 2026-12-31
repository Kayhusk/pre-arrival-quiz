import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding } from "./config.ts";
import { dayInZone } from "./dates.ts";
import type { Database, Queries } from "./database.ts";
import type { Quiz } from "./model.ts";
import { validateQuiz } from "./quizzes.ts";
import { saveRules } from "./rule-registry.ts";
import type { KnownRule, RuleMatch } from "./rule-registry.ts";
import { assertNotPulled } from "./withdraw.ts";
import { managedRules } from "./managed-rules.ts";

/** A finished set of questions with the proof for its rule ids. `missing`: topics the building wants asked and no question passed about. */
export type Draft = { quiz: Quiz; matches: RuleMatch[]; known: KnownRule[]; missing: string[] };

export type GenerationRun = {
  id: string;
  buildingId: string;
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "active" | "pending" | "failed" | "expired";
  rulesHash: string | null;
  quizId: string | null;
  report: Record<string, unknown>;
};
const columns = `id,building_id AS "buildingId",started_at::text AS "startedAt",finished_at::text AS "finishedAt",status,rules_hash AS "rulesHash",quiz_id AS "quizId",report`;
type Lock = { run_id: string; started_at: string; expires_at: string };
export class GenerationStore {
  db: Database;
  now: () => Date;
  online: boolean;
  constructor(db: Database, now = () => new Date(), online = false) {
    this.db = db;
    this.now = now;
    this.online = online;
  }
  async reserve(buildingId: string) {
    const building = getBuilding(buildingId),
      stamp = this.now(),
      id = randomUUID();
    if (this.online && (!Number.isSafeInteger(config.hostedDailyQuizLimit) || config.hostedDailyQuizLimit <= 0))
      throw new AppError(
        503,
        "hosted_limit_required",
        "Online quiz-making needs its daily spending limit in settings. No AI call was made.",
      );
    const expires = new Date(
      stamp.getTime() + config.generation.totalTimeoutMs + config.generation.leaseGraceMs,
    ).toISOString();
    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO generation_runs(id,building_id,started_at,status,base_quiz_id) VALUES ($1,$2,$3,'running',(SELECT quiz_id FROM current_quizzes WHERE building_id=$2))`,
        [id, buildingId, stamp.toISOString()],
      );
      await tx.query(
        `INSERT INTO generation_locks(building_id,run_id,started_at,expires_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [buildingId, id, stamp.toISOString(), expires],
      );
      const lock = (
        await tx.query<Lock>(
          "SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1 FOR UPDATE",
          [buildingId],
        )
      ).rows[0];
      if (lock.run_id !== id && Date.parse(lock.expires_at) > stamp.getTime())
        throw new AppError(
          409,
          "generation_busy",
          `A quiz is being made since ${new Date(lock.started_at).toISOString()}. Please wait.`,
        );
      if (lock.run_id !== id) {
        await tx.query(`UPDATE generation_runs SET status='expired',finished_at=$2 WHERE id=$1 AND status='running'`, [
          lock.run_id,
          stamp.toISOString(),
        ]);
        await tx.query("UPDATE generation_locks SET run_id=$2,started_at=$3,expires_at=$4 WHERE building_id=$1", [
          buildingId,
          id,
          stamp.toISOString(),
          expires,
        ]);
      }
      const budget = await tx.query(
        `INSERT INTO generation_budgets(building_id,day,used) VALUES ($1,$2,1)
        ON CONFLICT(building_id,day) DO UPDATE SET used=generation_budgets.used+1 WHERE generation_budgets.used<$3 RETURNING used`,
        [buildingId, dayInZone(building.timeZone, stamp), config.generation.dailyLimit],
      );
      if (!budget.rows.length)
        throw new AppError(
          429,
          "generation_limit",
          "This building has reached its daily quiz-making limit. Its checked quiz stays available.",
        );
      if (this.online) {
        const global = await tx.query(
          `INSERT INTO hosted_generation_budgets(day,used) VALUES ($1,1)
          ON CONFLICT(day) DO UPDATE SET used=hosted_generation_budgets.used+1 WHERE hosted_generation_budgets.used<$2 RETURNING used`,
          [stamp.toISOString().slice(0, 10), config.hostedDailyQuizLimit],
        );
        if (!global.rows.length)
          throw new AppError(
            429,
            "hosted_generation_limit",
            "The online demo has reached its daily quiz-making limit across all buildings. Its checked quizzes stay available.",
          );
      }
    });
    return id;
  }
  async checkpoint(id: string, report: Record<string, unknown>, hash?: string) {
    await this.db.query(
      `UPDATE generation_runs SET report=$2,rules_hash=COALESCE($3,rules_hash) WHERE id=$1 AND status='running'`,
      [id, JSON.stringify(report), hash ?? null],
    );
  }
  async finish(id: string, report: Record<string, unknown>, quiz?: Quiz, draft?: Pick<Draft, "matches" | "known">) {
    if (quiz) validateQuiz(quiz);
    await this.db.transaction(async (tx) => {
      const row = (
        await tx.query<{ building_id: string; base_quiz_id: string | null; status: string }>(
          "SELECT building_id,base_quiz_id,status FROM generation_runs WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!row) throw new Error("Generation run is missing.");
      const lock = (
        await tx.query<Lock>(
          "SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1 FOR UPDATE",
          [row.building_id],
        )
      ).rows[0];
      if (
        quiz &&
        (!lock ||
          lock.run_id !== id ||
          Date.parse(lock.started_at) + config.generation.totalTimeoutMs <= this.now().getTime())
      )
        throw new AppError(409, "generation_expired", "This quiz-making job expired. No new quiz was activated.");
      if (quiz) {
        if (quiz.buildingId !== row.building_id) throw new Error("Quiz belongs to another building.");
        if (row.status !== "running") throw new AppError(409, "generation_expired", "This run has already finished.");
        await this.activate(tx, quiz, row.base_quiz_id, draft);
      }
      await tx.query(
        `UPDATE generation_runs SET status=$2,finished_at=$3,report=$4,quiz_id=$5 WHERE id=$1 AND status='running'`,
        [id, quiz ? "active" : "failed", this.now().toISOString(), JSON.stringify(report), quiz?.id ?? null],
      );
      await tx.query("DELETE FROM generation_locks WHERE building_id=$1 AND run_id=$2", [row.building_id, id]);
    });
  }
  /** Kept, but not online: the manager decides. */
  async hold(id: string, report: Record<string, unknown>, draft: Draft) {
    validateQuiz(draft.quiz);
    await this.db.transaction(async (tx) => {
      const run = (
        await tx.query<{ building_id: string; status: string }>(
          "SELECT building_id,status FROM generation_runs WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      const lock =
        run &&
        (
          await tx.query<Lock>(
            "SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1 FOR UPDATE",
            [run.building_id],
          )
        ).rows[0];
      if (
        !run ||
        run.status !== "running" ||
        draft.quiz.buildingId !== run.building_id ||
        lock?.run_id !== id ||
        Date.parse(lock.started_at) + config.generation.totalTimeoutMs <= this.now().getTime()
      )
        throw new AppError(409, "generation_expired", "This run has expired. Its questions were not saved.");
      await tx.query(
        `UPDATE generation_runs SET status='pending',finished_at=$2,report=$3,draft=$4,rules_hash=$5 WHERE id=$1 AND status='running'`,
        [id, this.now().toISOString(), JSON.stringify(report), JSON.stringify(draft), draft.quiz.rulesHash],
      );
      await tx.query("DELETE FROM generation_locks WHERE run_id=$1", [id]);
    });
  }
  /** Only the latest held set, while both its source and the current version still stand. */
  async discardDraft(id: string, code: string) {
    await this.db.query(
      `UPDATE generation_runs SET status='failed',draft=NULL,finished_at=$2,report=report || $3::jsonb WHERE id=$1 AND status='pending'`,
      [id, this.now().toISOString(), JSON.stringify({ error: code })],
    );
  }
  async useDraft(id: string) {
    await this.db.transaction(async (tx) => {
      const run = (
        await tx.query<{ building_id: string; base_quiz_id: string | null; status: string; draft: Draft | null }>(
          "SELECT building_id,base_quiz_id,status,draft FROM generation_runs WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!run || run.status !== "pending" || !run.draft)
        throw new AppError(409, "draft_unavailable", "Those questions are no longer waiting. Open the latest page.");
      const latest = (
        await tx.query<{ id: string }>(
          "SELECT id FROM generation_runs WHERE building_id=$1 ORDER BY started_at DESC,sequence DESC LIMIT 1",
          [run.building_id],
        )
      ).rows[0];
      if (latest.id !== id) throw new AppError(409, "stale_quiz", "A newer run has started. Open the latest page.");
      await this.activate(tx, run.draft.quiz, run.base_quiz_id, run.draft);
      await tx.query(`UPDATE generation_runs SET status='active',quiz_id=$2,draft=NULL,finished_at=$3 WHERE id=$1`, [
        id,
        run.draft.quiz.id,
        this.now().toISOString(),
      ]);
    });
    return this.get(id);
  }
  private async activate(tx: Queries, quiz: Quiz, baseId: string | null, proof?: Pick<Draft, "matches" | "known">) {
    validateQuiz(quiz);
    await tx.query("INSERT INTO rule_documents(building_id) VALUES ($1) ON CONFLICT DO NOTHING", [quiz.buildingId]);
    await tx.query("SELECT building_id FROM rule_documents WHERE building_id=$1 FOR SHARE", [quiz.buildingId]);
    const edited = await managedRules(tx, quiz.buildingId);
    const current =
      (
        await tx.query<{ quiz_id: string }>("SELECT quiz_id FROM current_quizzes WHERE building_id=$1 FOR UPDATE", [
          quiz.buildingId,
        ])
      ).rows[0]?.quiz_id ?? null;
    if (current !== baseId)
      throw new AppError(409, "stale_quiz", "The current questions changed. Open the latest page.");
    const source = (
      await tx.query<{ rules_hash: string | null }>(
        "SELECT rules_hash FROM rule_sources WHERE building_id=$1 FOR SHARE",
        [quiz.buildingId],
      )
    ).rows[0];
    if ((edited?.hash ?? source?.rules_hash) !== quiz.rulesHash)
      throw new AppError(409, "rules_changed", "The rules changed. These questions were not used.");
    await assertNotPulled(tx, quiz);
    if (proof) await saveRules(tx, quiz.buildingId, quiz.questions, quiz.rulesText, proof.matches, proof.known);
    await tx.query("INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)", [
      quiz.id,
      quiz.buildingId,
      quiz.rulesHash,
      JSON.stringify(quiz),
    ]);
    await tx.query(
      "INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT(building_id) DO UPDATE SET quiz_id=$2",
      [quiz.buildingId, quiz.id],
    );
  }
  async get(id: string): Promise<GenerationRun | null> {
    const run = (await this.db.query<GenerationRun>(`SELECT ${columns} FROM generation_runs WHERE id=$1`, [id]))
      .rows[0];
    return run ? this.visible(run) : null;
  }
  private async visible(run: GenerationRun): Promise<GenerationRun> {
    if (run.status === "running") {
      const lock = (
        await this.db.query<Lock>(
          "SELECT run_id,started_at::text,expires_at::text FROM generation_locks WHERE building_id=$1",
          [run.buildingId],
        )
      ).rows[0];
      if (!lock || lock.run_id !== run.id || Date.parse(lock.expires_at) <= this.now().getTime())
        return { ...run, status: "expired" };
    }
    return run;
  }
  async latest(buildingId: string): Promise<GenerationRun | null> {
    getBuilding(buildingId);
    const result = await this.db.query<GenerationRun>(
      `SELECT ${columns} FROM generation_runs WHERE building_id=$1 ORDER BY started_at DESC,sequence DESC LIMIT 1`,
      [buildingId],
    );
    const run = result.rows[0];
    return run ? this.visible(run) : null;
  }
}
