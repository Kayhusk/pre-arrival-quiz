import { readFileSync } from "node:fs";
import { config } from "./config.ts";
import { judgeLimits } from "./judge-limits.ts";
export type TrustLabel = {
  id: string;
  question: string;
  option: string;
  marked: "right" | "wrong";
  truth: "supports" | "contradicts" | "says nothing";
  sentence: string;
  mistake: string | null;
};
export type TrustAnswer = TrustLabel & {
  house: string;
  mode: string;
  choice: string;
  probabilities: Record<string, number>;
  cost?: number;
  ms?: number;
};
export function labelledSet(house: string): TrustLabel[] {
  const value = JSON.parse(readFileSync(`fixtures/trust/${house}.json`, "utf8")) as TrustLabel[];
  if (
    !Array.isArray(value) ||
    value.some(
      (v) =>
        !v.id ||
        !v.question ||
        !v.option ||
        !["right", "wrong"].includes(v.marked) ||
        !["supports", "contradicts", "says nothing"].includes(v.truth),
    ) ||
    new Set(value.map((v) => v.id)).size !== value.length
  )
    throw new Error("Invalid labelled trust set.");
  return value;
}
export function trustRow(house: string, labels: TrustLabel[], answers: TrustAnswer[], mode: string) {
  let good = 0,
    lost = 0,
    bad = 0,
    caught = 0,
    errors = 0,
    cost = 0;
  for (const label of labels) {
    const response = answers.find((a) => a.house === house && a.mode === mode && a.id === label.id);
    if (
      !response ||
      response.question !== label.question ||
      response.option !== label.option ||
      response.marked !== label.marked ||
      response.truth !== label.truth
    )
      throw new Error(`Missing or mismatched recorded response for ${house}/${label.id}/${mode}.`);
    const wanted = label.marked === "right" ? "supports" : "contradicts",
      probability = response.probabilities[wanted];
    const keep = Number.isFinite(probability) && probability >= config.generation.relationThreshold;
    if (response.choice === "error") errors++;
    if (label.truth === wanted) {
      good++;
      if (!keep) lost++;
    } else {
      bad++;
      if (!keep) caught++;
    }
    if (typeof response.cost === "number") cost += response.cost;
  }
  return {
    house,
    context: mode,
    good,
    goodLost: lost,
    planted: bad,
    plantedCaught: caught,
    errors,
    reportedUsd: Number(cost.toFixed(6)),
  };
}

type Measured = {
  rows: [house: string, rule: string, part: string, wanted: string, choice: string, probability: number][];
};
export type QuestionChecks = {
  model: string;
  measured: string;
  traps: { rows: [run: number, name: string, expected: string, choice: string, probability: number][] };
  wording: Measured;
  ownQuote: Measured;
  allQuotes: Measured;
  otherQuotes: Measured;
};
/** The checks on a question's own words and on its quotes, replayed from saved answers. What they catch and what they cost stand side by side. */
export function questionCheckRows(saved: QuestionChecks) {
  const questions = (m: Measured) => new Set(m.rows.map((r) => r[0] + " " + r[1]));
  const lost = (m: Measured, limit: number) =>
    new Set(m.rows.filter((r) => r[5] < limit).map((r) => r[0] + " " + r[1])).size;
  const allowed = new Set(["valid", "supports", "contradicts"]);
  // For a trap only the strength of the expected answer was saved. The wrong one can have at most the rest.
  const missed = saved.traps.rows.filter(([, , expected, , p]) =>
    allowed.has(expected) ? p < limitFor(expected) : 1 - p >= limitFor(expected === "invalid" ? "valid" : expected),
  );
  const good = questions(saved.wording).size,
    wrongQuotes = questions(saved.otherQuotes).size;
  return [
    {
      check: "14 made-up traps, three times",
      limit: `${judgeLimits.wording} / ${judgeLimits.quoted}`,
      cases: saved.traps.rows.length,
      wrong: missed.length,
      meaning: "judged wrongly",
    },
    {
      check: "heading and question against the page",
      limit: judgeLimits.wording,
      cases: good,
      wrong: lost(saved.wording, judgeLimits.wording),
      meaning: "good questions lost",
    },
    {
      check: "answers against all quotes of the question",
      limit: judgeLimits.quoted,
      cases: good,
      wrong: lost(saved.allQuotes, judgeLimits.quoted),
      meaning: "good questions lost",
    },
    {
      check: "answers against their one quote (not used)",
      limit: judgeLimits.quoted,
      cases: good,
      wrong: lost(saved.ownQuote, judgeLimits.quoted),
      meaning: "good questions lost",
    },
    {
      check: "answers against another question's quotes",
      limit: judgeLimits.quoted,
      cases: saved.otherQuotes.rows.length,
      wrong: saved.otherQuotes.rows.filter((r) => r[5] >= judgeLimits.quoted).length,
      meaning: "wrong quotes accepted",
    },
    {
      check: "the same, whole questions",
      limit: judgeLimits.quoted,
      cases: wrongQuotes,
      wrong: wrongQuotes - lost(saved.otherQuotes, judgeLimits.quoted),
      meaning: "questions let through",
    },
  ];
}
const limitFor = (expected: string) => (expected === "valid" ? judgeLimits.wording : judgeLimits.quoted);
