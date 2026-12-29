import { AppError, config } from "./config.ts";
import type { AiClients, ChoiceReply } from "./ai-clients.ts";
import type { Candidate } from "./generation-request.ts";
import { candidateProblems, choiceProbability, flat, wantedProbability } from "./generation-checks.ts";
import { toQuestion } from "./generation-question.ts";
import type { CheckedCandidate, Rejection } from "./generation-types.ts";
import { judgeLimits } from "./judge-limits.ts";
import type { CallRecord } from "./provider-call.ts";
import { providerCall } from "./provider-call.ts";
import { normalizeQuote } from "./quizzes.ts";
import { topicsIn } from "./topics.ts";

const relationChoices = ["supports", "contradicts", "says_nothing"],
  wordingChoices = ["valid", "invalid", "unclear"];
const aboutChoices = ["bring", "arrange", "let_in", "arrival_facts", "behaviour", "leaving", "charges"];
/** An answer that isn't a full set of probabilities is no answer. */
const complete = (choices: string[]) => (reply: ChoiceReply) => {
  if (!choices.some((c) => choiceProbability(reply, c, choices) > 0))
    throw new AppError(502, "judge_form", "The second AI gave no usable answer.");
};

/** The heading a sentence stands under. Taken from the page, because this is shown to guests. */
export function headingOf(page: string, sentence: string): string {
  let heading = "",
    title = "";
  const wanted = flat(sentence);
  let block = "";
  for (const line of [...page.split("\n"), "#"]) {
    // Without a space behind it, "#1 rule" is text, as it is for everything else that reads the page.
    const found = line.match(/^\s*(#{1,6})(?:\s+(.*?))?\s*#*\s*$/);
    if (!found) {
      block += " " + line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "");
      continue;
    }
    if (flat(block).includes(wanted)) return heading || title;
    const words = normalizeQuote(found[2] ?? "");
    block = "";
    if (found[1].length === 1 && !title) title = words;
    else heading = words;
  }
  return heading || title;
}
/** What the writer says a question is about counts only if the page's own words agree. Otherwise it could tick off a topic that has to be asked.
 * Where the two don't agree, only the heading can give the topic: a word in the sentence may be there in passing. */
export function provenTopics(candidate: Candidate, heading: string): string[] {
  const named = (text: string) =>
    topicsIn(text)
      .map((t) => t.id)
      .filter((id) => id !== "other");
  const own = named(candidate.sentences.join(" ")),
    above = named(heading),
    both = above.filter((t) => own.includes(t));
  // "Smoking and pets" stands over rules about either. There the sentence has to say which one it is.
  const over = both.length ? both : above,
    agreed = candidate.topics.filter((t) => own.includes(t) || over.includes(t));
  return agreed.length ? agreed : over.length === 1 ? over : ["other"];
}

type Checked = ({ kind: "checked" } & CheckedCandidate) | ({ kind: "rejected" } & Rejection);
/** One written question against the page. Code first, because that costs nothing; then the second AI, which never sees which answer is marked right. */
export async function checkCandidate(
  clients: AiClients,
  calls: CallRecord[],
  page: string,
  written: Candidate,
  signal: AbortSignal,
): Promise<Checked> {
  const problems = candidateProblems(written, page);
  if (problems.length)
    return { kind: "rejected", code: "form", rule: written.rule, reasons: problems, candidate: written };
  const heading = headingOf(page, written.sentences[0]),
    topics = provenTopics(written, heading);
  // Where the page has no heading, our own name for the topic stands in for it. Nobody has checked the one the writer made up.
  const candidate = {
    ...written,
    section: heading || (config.topics.find((t) => t.id === topics[0])?.name ?? "House rules"),
    topics,
  };
  const { wording, quoted } = clients;
  if (!wording || !quoted)
    throw new AppError(503, "judge_missing", "The checks of headings and quotes are not connected.");
  const judge = (work: (s: AbortSignal) => Promise<ChoiceReply>, choices: string[]) =>
    providerCall("judge", calls, signal, work, complete(choices));
  const kept: Pick<Rejection, "verdicts" | "quoteVerdicts" | "wordingVerdicts"> = {};
  try {
    const [wordings, truths] = await Promise.all([
      Promise.all(
        [candidate.applies, candidate.question].map((text) =>
          judge((s) => wording.call(clients, page, text, s), wordingChoices),
        ),
      ),
      Promise.all(
        candidate.options.map((o) =>
          judge((s) => clients.relation(page, candidate.question, o.text, s), relationChoices),
        ),
      ),
    ]);
    kept.wordingVerdicts = wordings;
    kept.verdicts = truths;
    const wanted = (o: Candidate["options"][number]) => (o.right ? "supports" : "contradicts");
    const untrue = candidate.options.flatMap((o, i) =>
      wantedProbability(truths[i], wanted(o)) < judgeLimits.wholePage ? [i + 1] : [],
    );
    if (untrue.length)
      return {
        kind: "rejected",
        code: "option_truth",
        optionNumbers: untrue,
        rule: candidate.rule,
        reasons: untrue.map((n) => `Option ${n}: ${wanted(candidate.options[n - 1])} below ${judgeLimits.wholePage}.`),
        candidate,
        ...kept,
      };
    const badWords = wordings.flatMap((w, i) =>
      choiceProbability(w, "valid", wordingChoices) < judgeLimits.wording ? [i ? "question" : "heading"] : [],
    );
    if (badWords.length)
      return {
        kind: "rejected",
        code: "wording",
        rule: candidate.rule,
        reasons: badWords.map((part) => `The ${part} says something the page doesn't, or gives the answer away.`),
        candidate,
        ...kept,
      };
    // What a guest reads as the reason has to carry the answer without the rest of the page.
    const quotes = await Promise.all(
      candidate.options.map((o) =>
        judge(
          (s) =>
            quoted.call(
              clients,
              [...new Set([...candidate.sentences, o.quote].map(normalizeQuote))].join("\n"),
              `${candidate.applies}: ${candidate.question}`,
              o.text,
              s,
            ),
          relationChoices,
        ),
      ),
    );
    kept.quoteVerdicts = quotes;
    const unbacked = candidate.options.flatMap((o, i) =>
      wantedProbability(quotes[i], wanted(o)) < judgeLimits.quoted ? [i + 1] : [],
    );
    if (unbacked.length)
      return {
        kind: "rejected",
        code: "option_quote",
        optionNumbers: unbacked,
        rule: candidate.rule,
        reasons: unbacked.map((n) => `Option ${n}: true on the page, but the copied sentences alone don't show it.`),
        candidate,
        ...kept,
      };
    const arrivalVerdict = await judge((s) => clients.about(candidate.sentences, s), aboutChoices);
    const before =
      ["bring", "arrange", "let_in"].reduce((sum, k) => sum + (arrivalVerdict.probabilities[k] ?? 0), 0) >=
      judgeLimits.beforeArrival;
    return {
      kind: "checked",
      candidate,
      question: toQuestion(candidate, before),
      verdicts: truths,
      arrivalVerdict,
      quoteVerdicts: quotes,
      wordingVerdicts: wordings,
    };
  } catch (error) {
    if (signal.aborted) throw error;
    return {
      kind: "rejected",
      code: "judge_failed",
      rule: candidate.rule,
      reasons: ["The second AI could not be reached for this question."],
      candidate,
      ...kept,
    };
  }
}
