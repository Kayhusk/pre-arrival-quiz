import { randomUUID } from "node:crypto";
import { AppError, config, getBuilding, quizSettings } from "./config.ts";
import type { AiClients } from "./ai-clients.ts";
import { bounded } from "./deadline.ts";
import { flat, wantedProbability } from "./generation-checks.ts";
import { ruleNames } from "./generation-names.ts";
import type { Candidate } from "./generation-request.ts";
import { candidateSchema } from "./generation-request.ts";
import { runWriterRound } from "./generation-round.ts";
import { GenerationStore } from "./generation-store.ts";
import type { Draft } from "./generation-store.ts";
import { toQuestion } from "./generation-question.ts";
import type { CheckedCandidate, GenerationReport } from "./generation-types.ts";
import { askAgain, missedRules } from "./learning.ts";
import type { Quiz } from "./model.ts";
import { providerCall } from "./provider-call.ts";
import { namesToLeave, pulledRules } from "./pulled-rules.ts";
import { sameRule } from "./rule-identity.ts";
import { knownRules, rulesForWriter } from "./rule-registry.ts";
import type { RuleSource } from "./rule-source.ts";
import { sourceHash } from "./rules.ts";
import { partsNotTold } from "./rules-page.ts";
import { failure, logged, logLine } from "./run-log.ts";
import { chooseCandidates } from "./selection.ts";
import type { Store } from "./store.ts";
import { requiredTopics } from "./topics.ts";
import { managedRules } from "./managed-rules.ts";
export { candidateProblems, numbers, wantedProbability } from "./generation-checks.ts";
export type { CheckedCandidate, Rejection, GenerationReport } from "./generation-types.ts";

type Counts = (buildingId: string) => ReturnType<Store["manager"]>;
/** Makes one set of questions: read the rules, write, check, once more if something is missing, choose, put online. Each step has its own file; this one keeps the order and the time. */
export class QuizGeneration {
  jobs: GenerationStore;
  source: RuleSource;
  clients: AiClients;
  now: () => Date;
  /** What real guests got wrong. Sample guests teach nothing. */ counts?: Counts;
  constructor(jobs: GenerationStore, source: RuleSource, clients: AiClients, now = () => new Date(), counts?: Counts) {
    this.jobs = jobs;
    this.source = source;
    this.clients = clients;
    this.now = now;
    this.counts = counts;
  }
  ready() {
    return this.clients.ready();
  }
  unavailableReason() {
    return (
      this.clients.unavailableReason?.() ??
      "Live generation needs both AI services. The checked recorded quizzes remain available."
    );
  }

  /** `reserved`: a run that was started before, for example by a page that didn't want to wait. */
  async make(buildingId: string, reserved?: string) {
    if (!this.ready()) throw new AppError(503, "recorded_mode", this.unavailableReason());
    const id = reserved ?? (await this.jobs.reserve(buildingId)),
      started = this.now().getTime(),
      began = performance.now();
    const report: GenerationReport = {
      sourceUrl: new URL(getBuilding(buildingId).rulesUrl, this.source.origin).href,
      settings: {
        ...quizSettings(),
        mustAsk: [...getBuilding(buildingId).mustAsk],
        generation: structuredClone(config.generation),
        hostedDailyQuizLimit: config.hostedDailyQuizLimit,
      },
      written: 0,
      accepted: 0,
      selected: 0,
      rejections: [],
      calls: [],
      step: "rules",
      steps: [],
      durationMs: 0,
      cost: { knownUsd: 0, complete: true, kind: "contains-estimates" },
    };
    const update = () => {
      report.durationMs = this.now().getTime() - started;
      report.cost.knownUsd = report.calls.reduce((s, c) => s + (c.usage.costUsd ?? 0), 0);
      report.cost.complete = report.calls.every((c) => c.usage.costUsd !== null);
    };
    try {
      const draft = await bounded(
        (signal) =>
          this.draft(
            buildingId,
            id,
            report,
            update,
            () =>
              config.generation.totalTimeoutMs - (performance.now() - began) - config.generation.activationReserveMs,
            signal,
          ),
        config.generation.totalTimeoutMs,
      );
      // No network call is held inside the short transaction that puts it online.
      if (draft.missing.length) await this.jobs.hold(id, report, draft);
      else await this.jobs.finish(id, report, draft.quiz, draft);
      logLine({ run: id, step: "end", ms: Math.round(performance.now() - began), ok: true });
      return {
        id,
        status: draft.missing.length ? ("pending" as const) : ("active" as const),
        quizId: draft.missing.length ? null : draft.quiz.id,
        report,
      };
    } catch (error) {
      logLine({ run: id, step: "end", ms: Math.round(performance.now() - began), ok: false, ...failure(error) });
      await this.fail(buildingId, id, report, update, error);
      return { id, status: "failed" as const, quizId: null, report };
    }
  }

  private async draft(
    buildingId: string,
    id: string,
    report: GenerationReport,
    update: () => void,
    timeLeft: () => number,
    signal: AbortSignal,
  ): Promise<Draft> {
    const { clients, jobs } = this;
    const rules = await logged(id, "rules", report.steps, async () => {
      const read = await this.source.refresh(buildingId, signal);
      if (read.cached)
        throw new AppError(502, "rules_unreachable", "The rules address is unavailable. No AI call was made.");
      return read;
    });
    report.rulesHash = rules.hash;
    await jobs.checkpoint(id, report, rules.hash);
    if (clients.prepare) await bounded(() => clients.prepare!(), config.generation.judgeTimeoutMs, signal);

    const required = requiredTopics(buildingId, rules.text);
    const history = (
      await jobs.db.query<{ definition: Quiz }>(
        `SELECT definition FROM quiz_versions WHERE building_id=$1 ORDER BY definition->>'recordedAt' DESC,id`,
        [buildingId],
      )
    ).rows.map((r) => r.definition);
    const known = await knownRules(jobs.db, buildingId, history);
    const counted = await this.counts?.(buildingId);
    const pulled = await pulledRules(jobs.db, buildingId),
      out = namesToLeave(pulled, rules.text);
    const learned =
      counted?.rulesAvailable && counted.rulesHash === rules.hash
        ? missedRules(counted.rules).filter((l) => !out.includes(l.ruleId))
        : [];
    report.strategy = learned.length ? "by risk and past mistakes" : "by risk";
    report.learned = learned;
    const names = ruleNames(
      rules.text,
      known,
      learned,
      askAgain(learned, history, rules.text),
      (truth, question, belief, s) =>
        providerCall("judge", report.calls, s, (inner) => clients.relation(truth, question, belief, inner))
          .then((v) => wantedProbability(v, "contradicts"))
          .catch((error) => {
            if (s.aborted) throw error;
            return 0;
          }),
    );

    const checked: CheckedCandidate[] = [];
    const missing = () => required.filter((topic) => !checked.some((c) => c.question.topics?.includes(topic)));
    const recovery = () => worthAnotherTry(report, checked, rules.text, required);
    for (let round = 0; round < 2; round++) {
      const available = timeLeft();
      if (available <= 0) {
        if (checked.length < config.minQuestions)
          throw new AppError(
            504,
            "generation_timeout",
            "The time limit was reached before enough questions were checked.",
          );
        report.warnings = [
          ...(report.warnings ?? []),
          "Skipped the extra round to keep enough time to put the checked questions online.",
        ];
        break;
      }
      const context = {
        clients,
        jobs,
        id,
        report,
        checked,
        rules,
        round,
        known: rulesForWriter(known, rules.text),
        recovery,
        missing,
        notAsked: names.notAsked,
        findRetests: (s: AbortSignal) => names.find(checked, s),
        testsBelief: names.testsBelief,
        pulled,
        update,
      };
      try {
        await bounded(
          (s) => runWriterRound(context, s),
          round > 0 && checked.length >= config.minQuestions
            ? Math.min(config.generation.refillTimeoutMs, available)
            : available,
          signal,
        );
      } catch (error) {
        if (signal.aborted || checked.length < config.minQuestions) throw error;
        report.warnings = [
          ...(report.warnings ?? []),
          `The extra round or checks did not finish. Kept ${checked.length} checked questions.`,
        ];
        break;
      }
      // Whoever cannot check these questions cannot check the next ones either, and writing them costs the most.
      if (
        !checked.length &&
        report.rejections.some((r) => r.code === "judge_failed") &&
        report.rejections.every((r) => ["judge_failed", "form"].includes(r.code))
      )
        throw new AppError(502, "judge_unreachable", "The second AI could not be reached, so no question was checked.");
      if (checked.length >= config.minQuestions && !missing().length && !recovery().length && !names.notAsked().length)
        break;
    }
    if (checked.length < config.minQuestions)
      throw new AppError(502, "not_enough_checked", "Too few questions passed the checks.");

    return logged(id, "save", report.steps, async () => {
      let { questions: named, matches } = names.assign(checked),
        questions = chooseCandidates(named, config.maxQuestions, true, names.retested(), required);
      const unasked = names.retested().filter((id) => !questions.some((q) => q.ruleId === id));
      if (unasked.length) {
        names.release(unasked);
        ({ questions: named, matches } = names.assign(checked));
        questions = questions.map((q) => named.find((n) => n.id === q.id)!);
      }
      for (const l of learned)
        l.asked = questions.some((q) => q.ruleId === l.ruleId) && names.retested().includes(l.ruleId);
      report.selected = questions.length;
      report.checked = checked.map((c, i) => ({ ...c, question: named[i] }));
      report.newRules = questions
        .map((q) => matches.get(q.id)!)
        .filter((m) => m.how === "new" && known.some((r) => r.id === m.claimed))
        .map((m) => m.claimed);
      const absent = required.filter((topic) => !questions.some((q) => q.topics?.includes(topic)));
      if (absent.length) report.missingTopics = absent;
      const fresh = await this.source.refresh(buildingId, signal);
      if (fresh.cached || fresh.hash !== rules.hash)
        throw new AppError(
          409,
          "rules_changed_during_generation",
          "The rules changed or became unavailable while the questions were being written.",
        );
      signal.throwIfAborted();
      report.step = "done";
      update();
      const quiz: Quiz = {
        id: `${buildingId}-live-${randomUUID()}`,
        buildingId,
        rulesText: rules.text,
        rulesHash: sourceHash(rules.text),
        recordedAt: this.now().toISOString(),
        provenance: "Claude questions checked against the full rules page by code and Jev.",
        questions,
        weights: questions.map((_, i) => config.weightRatio ** i),
        settingsSnapshot: report.settings,
        generation: structuredClone(report),
      };
      return { quiz, matches: questions.map((q) => matches.get(q.id)!), known, missing: absent };
    });
  }

  private async fail(buildingId: string, id: string, report: GenerationReport, update: () => void, error: unknown) {
    report.error = error instanceof AppError ? error.code : "generation_failed";
    report.message =
      error instanceof AppError
        ? error.message
        : "The AI service did not return a checked quiz. No unchecked questions were used.";
    update();
    // A call that broke off may have cost something without saying how much.
    if (
      !["rules_unreachable", "not_enough_checked", "writer_form", "rules_changed_during_generation"].includes(
        report.error,
      )
    )
      report.cost.complete = false;
    const { db } = this.jobs;
    const current = (
      await db.query<{ id: string; rules_hash: string }>(
        `SELECT q.id,q.rules_hash FROM quiz_versions q JOIN current_quizzes c ON c.quiz_id=q.id WHERE c.building_id=$1`,
        [buildingId],
      )
    ).rows[0];
    const edited = await managedRules(db, buildingId);
    const latest =
      edited?.hash ??
      (
        await db.query<{ rules_hash: string | null }>("SELECT rules_hash FROM rule_sources WHERE building_id=$1", [
          buildingId,
        ])
      ).rows[0]?.rules_hash ??
      report.rulesHash;
    report.fallbackQuizId = current && (!latest || current.rules_hash === latest) ? current.id : null;
    await this.jobs.finish(id, report);
  }
}

/** Rules that fell out although a guest should be asked about them: the building wants their topic asked and nothing else covers it, nothing else under their heading passed, or they cost more than what did. */
function worthAnotherTry(report: GenerationReport, checked: CheckedCandidate[], page: string, required: string[]) {
  const passed = checked.map((c) => c.question);
  const untouched = new Set(
    partsNotTold(
      page,
      checked.flatMap((c) => c.candidate.sentences),
    )
      .filter((part) => !part.some)
      .map((part) => flat(part.title)),
  );
  const cost = (c: Candidate) =>
    Math.max(0, ...c.consequences.map((kind) => config.generation.consequenceCosts[kind] ?? 0));
  const again = report.rejections.flatMap((r) => {
    const candidate = candidateSchema.safeParse(r.candidate).data;
    if (!candidate || !["option_truth", "option_quote", "wording"].includes(r.code)) return [];
    const question = toQuestion(candidate, false);
    if (passed.some((q) => sameRule(q, question, page))) return [];
    // In a full set a cheaper rule gets no place, however well it is written the second time.
    if (!chooseCandidates([...passed, question], config.maxQuestions, true, [], required).includes(question)) return [];
    const wanted = required.some(
      (topic) => candidate.topics.includes(topic) && !passed.some((q) => q.topics?.includes(topic)),
    );
    const beside = checked
      .filter((c) => flat(c.candidate.section) === flat(candidate.section))
      .map((c) => cost(c.candidate));
    if (!wanted && !untouched.has(flat(candidate.section)) && cost(candidate) <= Math.max(0, ...beside)) return [];
    const options = (r.optionNumbers ?? []).map((n) => candidate.options[n - 1]?.text).filter(Boolean);
    return [
      { rule: candidate.rule, reasons: [...r.reasons, ...(options.length ? [`Unclear: ${options.join(" / ")}`] : [])] },
    ];
  });
  return again.filter((r, i) => again.findIndex((other) => other.rule === r.rule) === i);
}
