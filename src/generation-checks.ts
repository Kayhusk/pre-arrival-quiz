import { config } from "./config.ts";
import type { ChoiceReply } from "./ai-clients.ts";
import { candidateSchema } from "./generation-request.ts";
import { normalizeQuote } from "./quizzes.ts";
import { wholeSourceSentences } from "./source-sentences.ts";
export const flat = (s: string) => normalizeQuote(s).replaceAll("*", "").toLowerCase();
export const numbers = (s: string) =>
  [...flat(s).matchAll(/\$?\d+(?::\d\d)?(?:\.\d+)?/g)].map((m) => m[0].replace("$", "").replace(/:00$/, ""));
export function candidateProblems(input: unknown, page: string): string[] {
  const shape = candidateSchema.safeParse(input);
  if (!shape.success) return ["Question does not match the required form."];
  const q = shape.data,
    out: string[] = [];
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(q.rule) || !q.section.trim() || !q.applies.trim() || !q.question.trim())
    out.push("Missing rule, heading, condition or question.");
  if (q.everyone && /^if\b/i.test(q.applies.trim()))
    out.push("A rule for every guest cannot have a conditional heading.");
  if (
    q.options.length !== 4 ||
    new Set(q.options.map((o) => flat(o.text))).size !== 4 ||
    q.options.some((o) => !o.text.trim())
  )
    out.push("Four different nonempty options are required.");
  const right = q.options.filter((o) => o.right).length;
  if (right < 1 || right > config.maxCorrectOptions) out.push("One or two right options are required.");
  if (q.pick === "one" && right !== 1) out.push("Pick one requires exactly one right option.");
  if (answerInWording(q)) out.push("The heading or question gives away a right answer.");
  if (q.sentences.length < 1 || q.sentences.length > 3)
    out.push("One to three complete source sentences are required.");
  const whole = wholeSourceSentences(page);
  for (const s of q.sentences)
    if (!s.trim() || !whole.some((sentence) => normalizeQuote(sentence) === normalizeQuote(s)))
      out.push("A complete source sentence is missing from the rules page.");
  for (const o of q.options) {
    if (!o.quote.trim() || !flat(page).includes(flat(o.quote)))
      out.push("An option quote is missing from the rules page.");
    if (o.right)
      for (const n of numbers(o.text))
        if (![o.quote, q.question].flatMap(numbers).includes(n))
          out.push(`The right option's number ${n} is absent from its quote and question.`);
  }
  return [...new Set(out)];
}
/** Exact answer phrases or a unique answer number must not give the key away before the choices. */
export function answerInWording(q: import("./generation-request.ts").Candidate) {
  const heading = flat(q.applies),
    prompt = flat(q.question);
  return q.options
    .filter((o) => o.right)
    .some((option) => {
      const answer = flat(option.text),
        others = q.options.filter((o) => o !== option);
      if (
        answer.split(/\s+/).length >= 3 &&
        [heading, prompt].some((text) => text.includes(answer)) &&
        !others.some((o) => flat(o.text).includes(answer))
      )
        return true;
      return numbers(option.text).some(
        (n) =>
          !others.some((o) => numbers(o.text).includes(n)) &&
          [heading, prompt].some((text) => numbers(text).includes(n)),
      );
    });
}
export function choiceProbability(reply: ChoiceReply, wanted: string, choices: string[]) {
  const values = Object.values(reply.probabilities);
  return Object.keys(reply.probabilities).sort().join(",") === choices.toSorted().join(",") &&
    values.every((p) => Number.isFinite(p) && p >= 0 && p <= 1) &&
    Math.abs(values.reduce((a, b) => a + b, 0) - 1) <= 0.02
    ? (reply.probabilities[wanted] ?? 0)
    : 0;
}
export function wantedProbability(reply: ChoiceReply, wanted: string) {
  const values = Object.values(reply.probabilities);
  if (
    Object.keys(reply.probabilities).sort().join(",") !== "contradicts,says_nothing,supports" ||
    values.some((p) => !Number.isFinite(p) || p < 0 || p > 1) ||
    Math.abs(values.reduce((a, b) => a + b, 0) - 1) > 0.02
  )
    return 0;
  return reply.probabilities[wanted] ?? 0;
}
