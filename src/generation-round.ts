import { AppError, config } from "./config.ts";
import type { AiClients } from "./ai-clients.ts";
import { outputSchema } from "./generation-request.ts";
import type { GenerationStore } from "./generation-store.ts";
import type { CheckedCandidate, GenerationReport } from "./generation-types.ts";
import { checkCandidate } from "./generation-validation.ts";
import type { askAgain } from "./learning.ts";
import type { Question } from "./model.ts";
import type { PulledRule } from "./pulled-rules.ts";
import { namesToLeave, takenOut } from "./pulled-rules.ts";
import { providerCall } from "./provider-call.ts";
import { sameRule } from "./rule-identity.ts";
import type { rulesForWriter } from "./rule-registry.ts";
import { logged } from "./run-log.ts";

export type RoundContext = {
  clients: AiClients;
  jobs: GenerationStore;
  id: string;
  report: GenerationReport;
  checked: CheckedCandidate[];
  rules: { text: string };
  round: number;
  known: ReturnType<typeof rulesForWriter>;
  recovery: () => { rule: string; reasons: string[] }[];
  missing: () => string[];
  notAsked: () => ReturnType<typeof askAgain>;
  findRetests: (signal: AbortSignal) => Promise<void>;
  testsBelief: (question: Question) => boolean;
  pulled: PulledRule[];
  update: () => void;
};

/** Has the writer write once, then checks every question. Only what passes gets into `checked`. */
export async function runWriterRound(context: RoundContext, signal: AbortSignal) {
  const {
    clients,
    jobs,
    id,
    report,
    checked,
    rules,
    round,
    known,
    recovery,
    missing,
    notAsked,
    findRetests,
    testsBelief,
    pulled,
    update,
  } = context;
  const recover = recovery(),
    topics = missing();
  // One question for each topic that has to be asked, with room for a second one, so that a single unclear answer doesn't cost the topic.
  const count =
    round === 0
      ? Math.max(config.generation.candidateCount, topics.length + config.minQuestions)
      : Math.max(config.minQuestions - checked.length, topics.length * 2, recover.length, notAsked().length, 1) +
        config.generation.refillExtra;
  const retry = notAsked().map((a) => ({ ...a.forWriter, rule: round ? `${a.forWriter.rule}-2` : a.forWriter.rule }));
  report.step = "write";
  update();
  await jobs.checkpoint(id, report);
  const askedFor = (c: CheckedCandidate) => retry.some((r) => r.rule === c.candidate.rule);
  const questions = await logged(id, "write", report.steps, async () => {
    const reply = await providerCall(
      "writer",
      report.calls,
      signal,
      (s) =>
        clients.write(
          rules.text,
          count,
          [...namesToLeave(pulled, rules.text), ...checked.map((c) => c.candidate.rule)],
          topics,
          s,
          recover,
          retry,
          known,
        ),
      (value) => {
        if (!outputSchema.safeParse(value.output).success)
          throw new AppError(502, "writer_form", "The AI returned an incomplete set of questions.");
      },
    );
    // One too many is no reason to lose them all. The checks are paid for as many as were asked for.
    return outputSchema.parse(reply.output).questions.slice(0, count);
  });
  report.written += questions.length;
  report.step = "check";
  update();
  await jobs.checkpoint(id, report);
  await logged(id, "check", report.steps, async () => {
    // A few at a time, in a fixed order: the same answers always give the same set.
    for (let from = 0; from < questions.length; from += config.generation.judgeConcurrency) {
      const batch = await Promise.all(
        questions.slice(from, from + config.generation.judgeConcurrency).map((q) =>
          checked.some((c) => c.candidate.rule === q.rule)
            ? {
                kind: "rejected" as const,
                code: "same_rule" as const,
                rule: q.rule,
                reasons: ["This rule is already covered."],
                candidate: q,
              }
            : // Before the checks, because those cost money.
              takenOut(q, rules.text, pulled)
              ? {
                  kind: "rejected" as const,
                  code: "taken_out" as const,
                  rule: q.rule,
                  reasons: ["The manager took a question about this rule out."],
                  candidate: q,
                }
              : checkCandidate(clients, report.calls, rules.text, q, signal),
        ),
      );
      for (const entry of batch) {
        if (entry.kind === "rejected") {
          const { kind: _, ...rejection } = entry;
          report.rejections.push(rejection);
          continue;
        }
        const { kind: _, ...passed } = entry;
        const twins = checked.filter((c) => sameRule(c.question, passed.question, rules.text)),
          [twin] = twins;
        if (!twin) {
          checked.push(passed);
          continue;
        }
        // A question written because of an old mistake goes before another one about the same rule. Otherwise a second try could never get in.
        const better = twins.length === 1 && askedFor(passed) && !askedFor(twin) && !testsBelief(twin.question),
          [kept, out] = better ? [passed, twin] : [twin, passed];
        if (better) checked[checked.indexOf(twin)] = passed;
        // One rule, and the page confirmed the topics of both.
        kept.question.topics = [...new Set([...(kept.question.topics ?? []), ...(out.question.topics ?? [])])];
        report.rejections.push({
          code: "same_rule",
          rule: out.candidate.rule,
          reasons: ["Asks about the same rule."],
          candidate: out.candidate,
          verdicts: out.verdicts,
        });
      }
      signal.throwIfAborted();
      report.accepted = checked.length;
      update();
      await jobs.checkpoint(id, report);
    }
    await findRetests(signal);
  });
}
