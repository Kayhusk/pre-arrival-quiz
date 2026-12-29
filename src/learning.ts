import { config } from "./config.ts";
import type { Question, Quiz } from "./model.ts";
import { normalizeQuote } from "./quizzes.ts";
import { support } from "./rule-identity.ts";
import { wholeSourceSentences } from "./source-sentences.ts";
import { subjectName } from "./subjects.ts";

// Guests' mistakes decide which rules a new quiz asks about again. They never decide what is right:
// the rules page alone does, and every question passes the same checks.

export type Count = { shown: number; didntKnow: number };
/** One rule in one quiz version. `again`: what was known when that version asked about the rule again. */
export type RuleCount = Count & { madeAt: string; picks: Record<string, number>; again?: Count };
/** A rule most guests missed, with the numbers of the moment. `asked`: the new quiz has a question that somebody with the same wrong belief gets wrong. `contradicts`: how sure the judge was of that. */
export type Learned = Count & {
  ruleId: string;
  subject: string;
  /** The wrong answer they share, if enough of them do. */ wrongPick: string | null;
  /** How many picked it. */ pickedBy?: number;
  asked: boolean;
  contradicts?: number;
};
/** What the writer gets to read about such a rule. Nothing in it was typed by a guest. */
export type AskAgain = {
  rule: string;
  sentences: string[];
  guests_asked: number;
  guests_who_missed_it: number;
  shared_wrong_answer: { text: string; picked_by: number } | null;
  earlier_questions: string[];
};
type Row = Count & {
  ruleId: string;
  quotes: string[];
  section: string;
  picks: Record<string, number>;
  again: Again | null;
};
export type Again = {
  before: Count;
  since: Count;
  wrongPick: string | null;
  /** Every wrong answer to the newer question, with its count. */ picks: Record<string, number>;
};

export const enough = (c: Count) => c.shown >= config.smallSampleSize;
export const oftenMissed = (c: Count) => enough(c) && c.didntKnow / c.shown >= config.flagShare;
/** A wrong answer is a shared belief only if enough guests picked that same one. One person's slip teaches nothing. */
export function sharedBelief(
  picks: Record<string, number>,
  didntKnow: number,
): { text: string; pickedBy: number } | null {
  const text = top(picks),
    pickedBy = text === null ? 0 : picks[text];
  return text !== null &&
    pickedBy >= config.generation.beliefMinGuests &&
    pickedBy >= didntKnow * config.generation.beliefMinShare
    ? { text, pickedBy }
    : null;
}
const top = (picks: Record<string, number>) =>
  Object.entries(picks).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

/** Before and since the newest quiz that asked about this rule again. */
export function beforeAndSince(counts: RuleCount[]): Again | null {
  const start = counts.filter((c) => c.again).sort((a, b) => b.madeAt.localeCompare(a.madeAt))[0];
  if (!start) return null;
  const since = { shown: 0, didntKnow: 0 },
    picks: Record<string, number> = Object.create(null);
  for (const c of counts.filter((c) => c === start || c.madeAt > start.madeAt)) {
    since.shown += c.shown;
    since.didntKnow += c.didntKnow;
    for (const [text, n] of Object.entries(c.picks)) picks[text] = (picks[text] ?? 0) + n;
  }
  return { before: start.again!, since, wrongPick: top(picks), picks };
}

/** The rules a new quiz should ask about again. Once enough guests have answered the newer question, only their answers count. */
export function missedRules(rows: Row[]): Learned[] {
  return rows
    .map((r) => {
      const newer = r.again && enough(r.again.since) ? r.again : null,
        count = newer?.since ?? r;
      const belief = sharedBelief(newer ? newer.picks : r.picks, count.didntKnow);
      return {
        ruleId: r.ruleId,
        subject: subjectName(r),
        shown: count.shown,
        didntKnow: count.didntKnow,
        wrongPick: belief?.text ?? null,
        ...(belief && { pickedBy: belief.pickedBy }),
        asked: false,
      };
    })
    .filter(oftenMissed)
    .sort((a, b) => b.didntKnow / b.shown - a.didntKnow / a.shown || b.didntKnow - a.didntKnow)
    .slice(0, config.generation.learnRules);
}

const flat = (text: string) => normalizeQuote(text).toLowerCase();
/** One missed rule, ready to be asked about again. */
export type AskedAgain = {
  ruleId: string;
  forWriter: AskAgain;
  /** The question the wrong answer was given to. */ from: string | null;
  /** Can this question show whether the belief is still there? Its right answer has to rest on the sentence that disproves it. */ tests: (
    question: Question,
  ) => boolean;
};

/** The sentences that disprove the common belief, the belief itself, and the questions not to repeat. */
export function askAgain(missed: Learned[], history: Quiz[], page: string): AskedAgain[] {
  const whole = wholeSourceSentences(page);
  return missed.map(({ ruleId, wrongPick, pickedBy, shown, didntKnow }) => {
    const questions = history
      .filter((q) => q.rulesText === page)
      .flatMap((q) => q.questions)
      .filter((q) => q.ruleId === ruleId);
    const believed = questions.flatMap((q) =>
      q.options
        .filter((o) => o.text === wrongPick && !q.correctOptionIds.includes(o.id))
        .map((o) => ({ prompt: q.prompt, quote: flat(o.quote) })),
    );
    const deciding = new Set(questions.flatMap((q) => [...support(q, page)]));
    // A wrong option carries the words that contradict it. A rule can have several sentences: only these are about the belief.
    const about = believed.length
      ? whole.filter((s) => believed.some((b) => flat(s).includes(b.quote) || b.quote.includes(flat(s))))
      : whole.filter((s) => deciding.has(flat(s)));
    // A list item and a sentence inside it say the same: the shorter one is enough.
    const short = about.filter((s) => !about.some((other) => other !== s && s.includes(other)));
    const earlier = [...new Set(questions.map((q) => q.prompt))];
    return {
      ruleId,
      from: believed[0]?.prompt ?? null,
      forWriter: {
        rule: `${ruleId}-again`,
        sentences: short.length ? short : [...new Set(questions.flatMap((q) => q.quotes.map(normalizeQuote)))],
        guests_asked: shown,
        guests_who_missed_it: didntKnow,
        shared_wrong_answer: wrongPick === null ? null : { text: wrongPick, picked_by: pickedBy! },
        earlier_questions: earlier,
      },
      tests: (question) =>
        !earlier.some((p) => flat(p) === flat(question.prompt)) &&
        [...support(question, page)].some((right) =>
          short.some((s) => right.includes(flat(s)) || flat(s).includes(right)),
        ),
    };
  });
}
