import { config, getBuilding } from "./config.ts";
import { dayInZone } from "./dates.ts";
import { onPage, ruleEvidence } from "./evidence.ts";
import { wholeRule, wholeRules } from "./whole-rule.ts";
import type { Answers, Attempt, Quiz } from "./model.ts";
import { beforeAndSince } from "./learning.ts";
import type { RuleCount } from "./learning.ts";
import type { Store } from "./store.ts";

export async function manager(this: Store, buildingId: string, { includeDemo = true } = {}) {
  const today = dayInZone(getBuilding(buildingId).timeZone, this.now());
  const current = await this.rules(buildingId);
  const counted = (
    await this.db.query<{ count: string; samples: string; first: string | null; last: string | null }>(
      `
      SELECT count(*),count(*) FILTER(WHERE is_demo) AS samples,min(day) AS first,max(day) AS last FROM (
        SELECT is_demo, CASE WHEN demo_days IS NULL THEN arrival_date ELSE to_char($3::date+demo_days,'YYYY-MM-DD') END AS day
        FROM arrivals WHERE building_id=$1 AND ($2::boolean OR NOT is_demo)
      ) AS visible`,
      [buildingId, includeDemo, today],
    )
  ).rows[0];
  const byRule = new Map<string, ReturnType<typeof managerRule>>();
  const earlier = new Map<string, { shown: number; didntKnow: number }>();
  const byQuiz = new Map<string, Map<string, RuleCount>>();
  let firstAttempts = 0,
    earlierAttempts = 0;
  const earlierQuestions = new Set<string>();
  // The writer's non-demo report still requires a live, exact page match.
  const forManager = includeDemo;
  if (forManager || !current.cached) {
    const stands = onPage(current.text);
    const attempts = await this.db.query<Pick<Attempt, "quizId" | "result" | "answers">>(
      `SELECT quiz_id AS "quizId", result, answers FROM attempts
         WHERE number=1 AND submitted_at IS NOT NULL AND arrival_id IN (SELECT id FROM arrivals WHERE building_id=$1 AND ($2::boolean OR NOT is_demo))
         ORDER BY submitted_at DESC, id`,
      [buildingId, includeDemo],
    );
    const versions = new Map<string, Quiz>();
    const retained = new Map<string, Set<string>>();
    for (const attempt of attempts.rows) {
      const quiz = versions.get(attempt.quizId) ?? (await this.quiz(attempt.quizId));
      versions.set(quiz.id, quiz);
      // Check once per quiz version. Even an incorrect option can be the only
      // place that cites a changed rule, and a quote can be just part of a sentence.
      let kept = retained.get(quiz.id);
      if (!kept) {
        const samePage = quiz.rulesHash === current.hash;
        kept = new Set(
          quiz.questions
            .filter((question) => {
              if (samePage || !forManager) return samePage;
              const evidence = [...ruleEvidence(question), ...question.options.map((o) => o.quote)];
              return wholeRules(quiz.rulesText, evidence).every(
                (sentence) => stands(sentence) && wholeRule(current.text, sentence) === sentence,
              );
            })
            .map((q) => q.id),
        );
        retained.set(quiz.id, kept);
      }
      for (const question of quiz.questions)
        if (!kept.has(question.id)) earlierQuestions.add(JSON.stringify([quiz.id, question.id]));
      if (kept.size) firstAttempts++;
      else earlierAttempts++;
      // Count a guest once per rule, even if a quiz asks about it twice.
      const outcomes = new Map<string, "right" | "wrong" | "incomplete" | "unsure" | "leftOpen">();
      const previous = new Map<string, boolean>();
      const seen = new Map<string, Set<string>>();
      for (const [index, question] of quiz.questions.entries()) {
        const id = question.ruleId;
        const scored = attempt.result!.questions.find((q) => q.questionId === question.id)!;
        const outcome = scored.unsure
          ? "unsure"
          : scored.leftOpen
            ? "leftOpen"
            : scored.wrongOptionIds.length
              ? "wrong"
              : scored.missedOptionIds.length
                ? "incomplete"
                : "right";
        if (!kept.has(question.id)) {
          previous.set(id, previous.get(id) || outcome !== "right");
          continue;
        }
        if (!outcomes.has(id) || outcomes.get(id) === "right" || outcome === "wrong") outcomes.set(id, outcome);
        const row = byRule.get(id) ?? managerRule(question, quiz.weights[index]);
        byRule.set(id, row);
        countChoices(row, question, attempt.answers[question.id]);
        // A blank or unsure answer does not say which part the guest missed.
        // Several options or questions may point to the same sentence.
        if (forManager && !scored.unsure && !scored.leftOpen) {
          const counted = seen.get(id) ?? new Set<string>();
          seen.set(id, counted);
          for (const optionId of [...scored.wrongOptionIds, ...scored.missedOptionIds]) {
            const option = question.options.find((o) => o.id === optionId)!;
            const sentence = wholeRule(quiz.rulesText, option.quote);
            if (counted.has(sentence)) continue;
            counted.add(sentence);
            const part = row.parts.get(sentence) ?? { sentence, prompt: question.prompt, guests: 0 };
            part.guests++;
            row.parts.set(sentence, part);
          }
        }
      }
      for (const [id, missed] of previous) {
        if (outcomes.has(id)) continue;
        const before = earlier.get(id) ?? { shown: 0, didntKnow: 0 };
        before.shown++;
        if (missed) before.didntKnow++;
        earlier.set(id, before);
      }
      for (const [id, outcome] of outcomes) {
        const row = byRule.get(id)!;
        row.shown++;
        if (outcome !== "right") row[outcome]++;
        const versionsOf = byQuiz.get(id) ?? new Map<string, RuleCount>(),
          again = quiz.generation?.learned?.find((l) => l.asked && l.ruleId === id);
        const count = versionsOf.get(quiz.id) ?? {
          madeAt: quiz.recordedAt,
          shown: 0,
          didntKnow: 0,
          picks: Object.create(null) as Record<string, number>,
          ...(again && { again: { shown: again.shown, didntKnow: again.didntKnow } }),
        };
        count.shown++;
        if (outcome !== "right") count.didntKnow++;
        for (const question of quiz.questions.filter((q) => q.ruleId === id && kept.has(q.id)))
          for (const wrong of attempt.result!.questions.find((q) => q.questionId === question.id)!.wrongOptionIds) {
            const text = question.options.find((o) => o.id === wrong)!.text;
            count.picks[text] = (count.picks[text] ?? 0) + 1;
          }
        byQuiz.set(id, versionsOf.set(quiz.id, count));
      }
    }
  }
  const rules = [...byRule.values()]
    .map(({ variants, parts, ...row }) => {
      const questions = [...variants.values()].sort((a, b) => b.shown - a.shown);
      const mostCommonWrongPick =
        Object.entries(row.picks).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
      const matches = (o: ManagerQuestion["options"][number]) =>
        !o.correct && o.picked > 0 && o.text === mostCommonWrongPick;
      const example = questions.find((q) => q.options.some(matches)) ?? questions[0];
      const mostCommonWrongQuote = example.options.find(matches)?.quote ?? null;
      const wrongSentence = mostCommonWrongQuote && wholeRule(current.text, mostCommonWrongQuote);
      // On a tie, keep the manager's concrete example of a wrong pick first.
      const mostMissed =
        [...parts.values()].sort(
          (a, b) => b.guests - a.guests || Number(b.sentence === wrongSentence) - Number(a.sentence === wrongSentence),
        )[0] ?? null;
      return {
        ...row,
        mostMissed,
        prompt: mostMissed?.prompt ?? example.prompt,
        quotes: example.quotes,
        questions,
        mostCommonWrongPick,
        mostCommonWrongQuote,
        before: earlier.get(row.ruleId) ?? null,
        again: beforeAndSince([...byQuiz.get(row.ruleId)!.values()]),
        few: row.shown < config.smallSampleSize,
        didntKnow: row.wrong + row.incomplete + row.unsure + row.leftOpen,
      };
    })
    .sort(
      (a, b) =>
        b.didntKnow * a.shown - a.didntKnow * b.shown ||
        b.shown - a.shown ||
        b.wrong - a.wrong ||
        b.weight - a.weight ||
        a.ruleId.localeCompare(b.ruleId),
    );
  return {
    rulesAvailable: !current.cached,
    rulesHash: current.hash,
    rulesReadAt: current.recordedAt,
    firstAttempts,
    earlierAttempts,
    earlierAnswers: earlierQuestions.size,
    totalArrivals: Number(counted.count),
    demoCount: Number(counted.samples),
    firstDay: counted.first,
    lastDay: counted.last,
    rules,
  };
}

type ManagerQuestion = {
  prompt: string;
  shown: number;
  unsure: number;
  leftOpen: number;
  quotes: string[];
  options: { text: string; correct: boolean; quote: string; picked: number }[];
};

function managerRule(question: Quiz["questions"][number], weight: number) {
  return {
    ruleId: question.ruleId,
    section: question.section,
    topics: question.topics,
    weight,
    shown: 0,
    wrong: 0,
    incomplete: 0,
    unsure: 0,
    leftOpen: 0,
    picks: Object.create(null) as Record<string, number>,
    parts: new Map<string, { sentence: string; prompt: string; guests: number }>(),
    variants: new Map<string, ManagerQuestion>(),
  };
}

function countChoices(
  row: ReturnType<typeof managerRule>,
  question: Quiz["questions"][number],
  answer: Answers[string],
) {
  // Local IDs can change between quizzes. Match the prompt, ordered choices and answer key.
  const options = question.options.map((o) => ({
    text: o.text,
    correct: question.correctOptionIds.includes(o.id),
    quote: o.quote,
    picked: 0,
  }));
  const key = JSON.stringify([question.prompt, options.map((o) => [o.text, o.correct])]);
  const variant = row.variants.get(key) ?? {
    prompt: question.prompt,
    quotes: ruleEvidence(question),
    options,
    shown: 0,
    unsure: 0,
    leftOpen: 0,
  };
  row.variants.set(key, variant);
  variant.shown++;
  if (answer.unsure) variant.unsure++;
  else if (answer.leftOpen) variant.leftOpen++;
  else
    for (const [index, option] of question.options.entries()) {
      if (!answer.optionIds.includes(option.id)) continue;
      variant.options[index].picked++;
      if (!variant.options[index].correct) row.picks[option.text] = (row.picks[option.text] ?? 0) + 1;
    }
}
