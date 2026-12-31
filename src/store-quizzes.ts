import { AppError, getBuilding } from "./config.ts";
import { sourceHash } from "./rules.ts";
import type { Quiz } from "./model.ts";
import type { RulesState } from "./rule-source.ts";
import type { Store } from "./store.ts";
import { managedRules } from "./managed-rules.ts";

export async function quiz(this: Store, id: string): Promise<Quiz> {
  const result = await this.db.query<{ definition: Quiz }>("SELECT definition FROM quiz_versions WHERE id=$1", [id]);
  if (!result.rows[0]) throw new AppError(404, "quiz_not_found", "That quiz is not available.");
  return result.rows[0].definition;
}
export async function currentQuiz(this: Store, buildingId: string): Promise<Quiz> {
  getBuilding(buildingId);
  const result = await this.db.query<{ quiz_id: string }>("SELECT quiz_id FROM current_quizzes WHERE building_id=$1", [
    buildingId,
  ]);
  if (!result.rows[0]) throw new AppError(503, "quiz_unavailable", "The questions are not ready yet.");
  return this.quiz(result.rows[0].quiz_id);
}
export async function rules(this: Store, buildingId: string): Promise<RulesState> {
  const edited = await managedRules(this.db, buildingId);
  if (edited) return edited;
  if (this.rulesReader) return this.rulesReader(buildingId);
  const now = this.now().toISOString();
  try {
    const text = this.source(buildingId);
    this.lastRead.set(buildingId, { text, readAt: now, failedSince: null });
    return {
      text,
      hash: sourceHash(text),
      cached: false,
      recordedAt: null as string | null,
      failedSince: null as string | null,
      confirmed: true,
    };
  } catch {
    const seen = (
      await this.db.query<{ body: string; at: string }>(
        "SELECT body,seen_at::text AS at FROM rule_pages WHERE building_id=$1 ORDER BY seen_at DESC LIMIT 1",
        [buildingId],
      )
    ).rows[0];
    const local = this.lastRead.get(buildingId);
    const remembered =
      seen && (!local || Date.parse(seen.at) > Date.parse(local.readAt))
        ? {
            text: seen.body,
            readAt: seen.at,
            failedSince: local?.failedSince ?? null,
          }
        : local;
    const quiz = remembered ? null : await this.currentQuiz(buildingId);
    const last = remembered ?? { text: quiz!.rulesText, readAt: quiz!.recordedAt, failedSince: null as string | null };
    last.failedSince ??= now;
    return {
      text: last.text,
      hash: sourceHash(last.text),
      cached: true,
      recordedAt: last.readAt,
      failedSince: last.failedSince,
      confirmed: !!remembered,
    };
  }
}
export async function availableQuiz(this: Store, buildingId: string, known?: RulesState) {
  const quiz = await this.currentQuiz(buildingId),
    rules = known ?? (await this.rules(buildingId));
  if (rules.hash !== quiz.rulesHash)
    throw new AppError(
      503,
      "rules_changed",
      "These questions are paused while the house rules are checked. You can still read the house rules.",
    );
  return quiz;
}
