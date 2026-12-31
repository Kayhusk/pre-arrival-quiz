import { AppError } from "./config.ts";
import type { Queries } from "./database.ts";
import type { Question, Quiz } from "./model.ts";
import { normalizeQuote } from "./quizzes.ts";
import { wholeSourceSentences } from "./source-sentences.ts";

/** A rule of one building. Its id never changes and is never given to another rule. The sentences are evidence for it, not its identity. */
export type Evidence = { sentence: string; /** The words in it that decide the answer. */ words: string };
export type Applicability = { kind: string; evidence: string[] };
export type KnownRule = {
  id: string;
  meaning: string;
  section: string;
  topics: string[];
  evidence: Evidence[];
  applicability: Applicability;
  retired: boolean;
  /** Only from a stored quiz so far, not in the table yet. */ unsaved?: boolean;
};
/** 'known': same sentence, same words. 'moved': its sentence was edited, everything else fits. 'new': no rule here had this before, or it was in doubt. */
export type RuleMatch = {
  id: string;
  how: "known" | "moved" | "new";
  /** The name the writer gave. */ claimed: string;
};

const flat = (text: string) => normalizeQuote(text).toLowerCase();
/** The sentences a right answer rests on, with the words that decide it. */
export function evidenceOf(question: Question, page: string): Evidence[] {
  const sentences = wholeSourceSentences(page),
    own = new Set(question.quotes.map(flat)),
    out = new Map<string, Evidence>();
  for (const option of question.options.filter((o) => question.correctOptionIds.includes(o.id))) {
    const words = normalizeQuote(option.quote),
      holding = sentences.filter((s) => flat(s).includes(flat(words)));
    // The words can stand in several places. The sentence the question shows comes first, then the shortest one.
    const sentence =
      holding.sort((a, b) => Number(own.has(flat(b))) - Number(own.has(flat(a))) || a.length - b.length)[0] ?? words;
    out.set(flat(sentence) + "\n" + flat(words), { sentence, words });
  }
  return [...out.values()];
}
const wordsIn = (text: string) =>
  flat(text)
    .match(/[\p{L}\p{N}$%.:]+/gu)
    ?.map((w) => w.replace(/[.:]+$/, ""))
    .filter(Boolean) ?? [];
/** Which words of the sentence, by position. The same word elsewhere in the sentence is another word. */
function positions({ sentence, words }: Evidence): string[] {
  const at = flat(sentence).indexOf(flat(words));
  if (at < 0) return wordsIn(words).map((w) => `${flat(sentence)} ${w}`);
  const before = wordsIn(flat(sentence).slice(0, at)).length;
  return wordsIn(words).map((_, i) => `${flat(sentence)} ${before + i}`);
}
/** Shared part of the deciding words, 0 to 1, and whether there is a common sentence at all. Two rules in one sentence share the sentence but not the words. */
export function overlap(a: Evidence[], b: Evidence[]) {
  const sentences = new Set(a.map((e) => flat(e.sentence))),
    common = b.some((e) => sentences.has(flat(e.sentence)));
  if (!common) return { common, share: 0 };
  const left = new Set(a.flatMap(positions)),
    right = new Set(b.flatMap(positions));
  const both = [...left].filter((p) => right.has(p)).length;
  return {
    common,
    share: both / Math.max(1, Math.min(left.size, right.size)),
    strength: both / Math.max(1, left.size + right.size - both),
  };
}

export const onPage = (rule: { evidence: Evidence[] }, page: string) => {
  const text = flat(page);
  return rule.evidence.some((e) => text.includes(flat(e.sentence)));
};
const meaningOf = (q: Question) =>
  `${q.condition}: ${q.options
    .filter((o) => q.correctOptionIds.includes(o.id))
    .map((o) => o.text)
    .join(". ")}`;
const merge = (a: Evidence[], b: Evidence[]) => [
  ...new Map([...a, ...b].map((e) => [flat(e.sentence) + "\n" + flat(e.words), e])).values(),
];
const topicsOf = (q: Question) => (q.topics ?? []).filter((t) => t !== "other");

/** The rules earlier quizzes asked about, under the ids their answers were counted with. */
export function rulesFromQuizzes(previous: Quiz[]): KnownRule[] {
  const rules = new Map<string, KnownRule>();
  for (const quiz of previous.toSorted((a, b) => a.recordedAt.localeCompare(b.recordedAt)))
    for (const q of quiz.questions) {
      const old = rules.get(q.ruleId);
      rules.set(q.ruleId, {
        id: q.ruleId,
        meaning: meaningOf(q),
        section: q.section,
        topics: topicsOf(q),
        evidence: merge(old?.evidence ?? [], evidenceOf(q, quiz.rulesText)),
        applicability: (q as { applicability?: Applicability }).applicability ??
          old?.applicability ?? { kind: "unknown", evidence: [] },
        retired: false,
        unsaved: true,
      });
    }
  return [...rules.values()];
}
export async function knownRules(db: Queries, buildingId: string, previous: Quiz[]): Promise<KnownRule[]> {
  const saved = (
    await db.query<KnownRule>(
      "SELECT id,meaning,section,topics,evidence,applicability,retired FROM building_rules WHERE building_id=$1 AND evidence <> '[]' ORDER BY id",
      [buildingId],
    )
  ).rows;
  const ids = new Set(saved.map((r) => r.id));
  return [...saved, ...rulesFromQuizzes(previous).filter((r) => !ids.has(r.id))];
}
/** What the writer gets to read. `still_on_page` false: the sentence is gone, so the rule was edited or removed. */
export function rulesForWriter(known: KnownRule[], page: string) {
  return known
    .filter((r) => !r.retired)
    .map((r) => ({
      rule: r.id,
      meaning: r.meaning,
      sentences: [...new Set(r.evidence.map((e) => e.sentence))],
      still_on_page: onPage(r, page),
    }));
}

/** The writer may name an old rule, but code decides whether that is true. In doubt a rule is new: a lost count is better than a count on the wrong rule. */
export function matchRules(
  questions: Question[],
  page: string,
  known: KnownRule[],
  /** Ids given away elsewhere. */ reserved: string[] = [],
): { questions: Question[]; matches: RuleMatch[] } {
  const evidence = questions.map((q) => evidenceOf(q, page)),
    given = new Map<number, RuleMatch>(),
    used = new Set<string>();
  const pairs = questions
    .flatMap((q, i) =>
      known.map((rule) => ({ i, rule, claimed: q.ruleId === rule.id, ...overlap(evidence[i], rule.evidence) })),
    )
    .filter((p) => p.common);
  const same = (p: (typeof pairs)[number]) => p.share >= 0.5 && (p.strength ?? 0) > 0;
  const give = (i: number, id: string, how: RuleMatch["how"]) => {
    given.set(i, { id, how, claimed: questions[i].ruleId });
    used.add(id);
  };
  // 1. The same words decide. The strongest pair first; an exact tie between two rules is settled by the writer's name or not at all.
  const strongest = pairs
    .filter(same)
    .sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0) || Number(b.claimed) - Number(a.claimed) || a.i - b.i);
  for (const p of strongest) {
    if (given.has(p.i) || used.has(p.rule.id)) continue;
    const rivals = strongest.filter((o) => o.i === p.i && o !== p && !used.has(o.rule.id) && o.strength === p.strength);
    if (rivals.length && !p.claimed) continue;
    give(p.i, p.rule.id, "known");
  }
  // 2. The writer names a rule from this very sentence, some of the deciding words are the same, and they don't point to another known rule.
  for (const p of pairs)
    if (
      p.claimed &&
      p.share > 0 &&
      !given.has(p.i) &&
      !used.has(p.rule.id) &&
      !pairs.some((o) => o.i === p.i && o.rule !== p.rule && same(o))
    )
      give(p.i, p.rule.id, "known");
  // 3. The sentence was edited: the old one is gone, heading and topic are the same, the wording is close, and nothing else could be meant on either side.
  // The writer's name lowers the bar, it never replaces it: a removed rule must not hand its counts to its neighbour.
  const gone = known.filter((r) => !r.retired && !used.has(r.id) && !onPage(r, page));
  const fits = (i: number, r: KnownRule) =>
    !given.has(i) &&
    !pairs.some((p) => p.i === i) &&
    flat(questions[i].section) === flat(r.section) &&
    (r.topics.length ? topicsOf(questions[i]).some((t) => r.topics.includes(t)) : !topicsOf(questions[i]).length);
  const moves = gone.flatMap((rule) =>
    questions.flatMap((q, i) =>
      fits(i, rule) ? [{ i, rule, sure: alike(evidence[i], rule.evidence, q.ruleId === rule.id ? 0.4 : 0.6) }] : [],
    ),
  );
  for (const m of moves)
    if (m.sure && moves.filter((o) => o.i === m.i).length === 1 && moves.filter((o) => o.rule === m.rule).length === 1)
      give(m.i, m.rule.id, "moved");
  // 4. Everything else is a new rule. Ids of removed rules stay taken.
  const taken = new Set([...known.map((r) => r.id), ...used, ...reserved]);
  questions.forEach((q, i) => {
    if (given.has(i)) return;
    let id = q.ruleId;
    for (let n = 2; taken.has(id); n++) id = `${q.ruleId}-${n}`;
    taken.add(id);
    give(i, id, "new");
  });
  return {
    questions: questions.map((q, i) => ({ ...q, ruleId: given.get(i)!.id })),
    matches: questions.map((_, i) => given.get(i)!),
  };
}
/** "$40 per hour" became "$50 per hour": most words of the two sentences are the same. */
function alike(now: Evidence[], before: Evidence[], atLeast: number) {
  return now.some((a) =>
    before.some((b) => {
      const x = new Set(wordsIn(a.sentence)),
        y = new Set(wordsIn(b.sentence)),
        both = [...x].filter((w) => y.has(w)).length;
      return both / Math.max(1, x.size + y.size - both) >= atLeast;
    }),
  );
}

/** Call this inside the transaction that puts the quiz online, so that a draft nobody uses leaves no trace. */
export async function saveRules(
  tx: Queries,
  buildingId: string,
  questions: Question[],
  page: string,
  matches: RuleMatch[],
  known: KnownRule[] = [],
) {
  const values = (
    id: string,
    meaning: string,
    section: string,
    topics: string[],
    evidence: Evidence[],
    applicability: Applicability,
  ) => [
    buildingId,
    id,
    meaning,
    section,
    JSON.stringify(topics),
    JSON.stringify(evidence),
    JSON.stringify(applicability),
  ];
  // Ids that so far only stand in stored quizzes come into the table first, so nobody else can get them.
  for (const r of known.filter((r) => r.unsaved))
    await tx.query(
      `INSERT INTO building_rules(building_id,id,meaning,section,topics,evidence,applicability) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      values(r.id, r.meaning, r.section, r.topics, r.evidence, r.applicability),
    );
  const table = new Map(
    (
      await tx.query<KnownRule>("SELECT id,evidence,retired FROM building_rules WHERE building_id=$1", [buildingId])
    ).rows.map((r) => [r.id, r]),
  );
  for (const [i, q] of questions.entries()) {
    const { id, how } = matches[i],
      old = table.get(id);
    if (how === "new" && old)
      throw new AppError(409, "rules_moved_on", "Another quiz went live in the meantime. Make a new quiz.");
    await tx.query(
      `INSERT INTO building_rules(building_id,id,meaning,section,topics,evidence,applicability) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(building_id,id) DO UPDATE SET meaning=$3,section=$4,topics=$5,evidence=$6,applicability=$7,retired=false`,
      values(
        id,
        meaningOf(q),
        q.section,
        topicsOf(q),
        merge(old?.evidence ?? [], evidenceOf(q, page)),
        (q as { applicability?: Applicability }).applicability ?? { kind: "unknown", evidence: [] },
      ),
    );
  }
  const live = new Set(matches.map((m) => m.id));
  for (const rule of table.values())
    if (!live.has(rule.id) && !rule.retired && !onPage(rule, page))
      await tx.query("UPDATE building_rules SET retired=true WHERE building_id=$1 AND id=$2", [buildingId, rule.id]);
}
