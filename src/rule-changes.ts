/**
 * How it works:
 * Compare own words first, reserving exact local copies before matching moves.
 * Compare context only for intact lines, then quote pieces in page order.
 * Reader choices and trip answers decide which changes a guest still needs.
 */
import MarkdownIt from "markdown-it";
import { config } from "./config.ts";
import { sourceHash } from "./rules.ts";
import { tripMatch, type Stay } from "./stay.ts";
import { leansOnTheOneBefore } from "./whole-rule.ts";

/** A sentence of the rules page, or a row of a table, and where it stands. */
type Sentence = {
  text: string;
  /** Its words and figures without punctuation, bold and capitals. This is what gets compared. */
  key: string;
  words: Set<string>;
  heading: string;
  /** Visible introduction of this list or table, including parent items. */
  intro: string;
  parents: Sentence[];
  precedingList?: Sentence[];
  /** Only for a manual check. The order of steps and nearby prose are not rule identities. */
  nearby?: string;
  step?: number;
  columns?: string;
  rowValues?: string;
  /** Its heading and the ones above it, without the page's title: "Hours" of the gym isn't "Hours" of the pool. */
  under: string;
  /** The first cell names what a table row is about. */
  rowSubject?: string;
  /** All sentences under its heading. */
  section: Sentence[];
  /** All sentences of its paragraph, bullet or row. */
  paragraph: Sentence[];
  /** The words of its heading and its paragraph. */
  surroundings: Set<string>;
  inBullet: boolean;
  /** Its proposed partner on the other page, in the same words or in others. */
  partner?: Sentence;
  /** Paired by position after word matching found no partner. */
  byPosition?: boolean;
};
/** What was edited: the keys of the sentences, one per line, and the key of their place. The same for every guest. */
type Line = {
  place: string;
  before: string;
  after: string;
  from?: string;
  context?: { before: string; after: string };
};
export type Edit = Line & {
  members?: Line[];
  /** Context changes have their own identity; they never replace a line's readers. */
  context?: { before: string; after: string };
};
type Pages = { old: Sentence[]; current: Sentence[] };
export type QuotedLine = {
  place: string;
  key: string;
  context?: string;
  text: string;
  order: number;
  paragraph: number;
  item: boolean;
  heading?: string;
  list?: number;
};
/** A press of the desk on one edit. "before" also has the older wordings that guests may still have. */
export const readers = ["everybody", "parking", "second-car", "pets", "visitors"] as const;
export type Reader = (typeof readers)[number];
export type Audience = Reader | "metadata";
export type RuleDecision = Edit & {
  id: string;
  edit: string;
  audience: Audience | "unchanged" | "nobody";
  at?: string;
  by?: string | null;
  ruleId?: string;
  readers?: Audience | null;
  previousAudience?: Audience | null;
  /** Keep the original replacement candidates when a clerk revisits a removal. */
  addedInSameSave?: string[];
};
export type RuleChange = {
  ruleId: string;
  pending: boolean;
  previousAudience: Audience | null;
  currentAudience: Audience | null;
  proposal: Audience | null;
  revision: string;
  id: string;
  heading: string;
  /** A desk comparison can show the unchanged lines just once. */
  labelChange?: { kind: "heading" | "list" | "table"; before: string; after: string; lines: string[] };
  /** What a guest reads: the sentences as they stand on the page, with the context they need. */
  before: string;
  after: string;
  /** The desk question's own line and context, without expanding a changed parent. */
  cardAfter?: string;
  cardBefore?: string;
  /** Only standing ancestors remain; there is no current item to announce. */
  currentContextOnly?: boolean;
  introduction?: { text: string; lines: number[] };
  /** Every whole sentence actually quoted as current wording, with its own place. Earlier quotes never count. */
  quotedNow: QuotedLine[];
  quotedBefore?: QuotedLine[];
  beforeLines: QuotedLine[];
  lists: { id: number; items: number[] }[];
  newListItem: boolean;
  /** Only these own words were removed; surviving context is kept separately. */
  removed?: string;
  replaced?: string;
  removedUnder?: string;
  contextRemoval?: boolean;
  /** Earlier whole rule for a guest with only a link, without claiming its words were removed. */
  earlier?: string;
  /** A pure addition/removal has identical or similar changed wording on the opposite page. */
  wordingOnly: boolean;
  unit: Edit;
  /** Readers before and now. Empty means everybody. */
  topics: string[];
  /** Topics the guest hasn't told us about: "If you come by car". */
  conditional: string[];
  /** Topics the guest said no to, if that takes this change off their list. */
  excluded: string[];
  decision?: RuleDecision;
  suppressed: boolean;
  blockedBy?: string[];
};

const markdown = new MarkdownIt({ html: false, linkify: false });
const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Ignores presentation, not figures: 2.0 and 20, $18 and €18 stay different. */
export const ruleKey = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/\b(\d{1,2})(?::00)?\s*([ap])\.?m\b\.?/g, "$1 $2m")
      .match(/[+-]?\d+(?:[.:,/]\d+)*%?|[\p{L}\p{Sc}\p{So}\p{Sm}]+|~+/gu) ?? []
  ).join(" ");

const wordsOf = (text: string) => new Set(ruleKey(text).split(" "));

function sentencesIn(text: string) {
  const found: string[] = [];
  for (const { segment } of segmenter.segment(text)) {
    // The sentence splitter can stop at a.m. or p.m. before the rest of the opening hours.
    const afterTimeAbbreviation = /\b[ap]\.m\.\s*$/i.test(found.at(-1) ?? "");
    if (afterTimeAbbreviation) found[found.length - 1] += segment;
    else found.push(segment);
  }
  return found.map((sentence) => sentence.trim()).filter(Boolean);
}

/** Every sentence of a rules page, in order. */
export function pageRules(source: string): Sentence[] {
  const page: Sentence[] = [],
    tokens = markdown.parse(source, {}),
    hasPageTitle = tokens.filter((token) => token.type === "heading_open" && token.tag === "h1").length === 1;
  const path: string[] = [];
  type Opening = { parents: Sentence[]; optional?: Sentence };
  const blocks: (Opening & { start: number; step?: number })[] = [];
  let opener: Opening = { parents: [] },
    precedingList: Sentence[] | undefined;
  let heading = "",
    section: Sentence[] = [],
    titles: string[] = [],
    cells: string[] = [],
    values: string[] = [],
    rowSubject = "";
  const add = (texts: string[], inBullet = false, rowSubject?: string) => {
    // Heading levels are the path indexes. A lone H1 is the title; several H1s are sections.
    const block = blocks.at(-1),
      fragment = !rowSubject && block?.optional && !/[.!?]$/.test(texts.at(-1) ?? ""),
      parents = fragment ? [block.optional!] : (block?.parents ?? []),
      intro = parents.map((s) => s.text).join(" "),
      sectionHeadings = path.slice(hasPageTitle ? 2 : 1).filter(Boolean),
      title = sectionHeadings.join(" / ") || heading,
      under = sectionHeadings.map(ruleKey).join(" / "),
      paragraph: Sentence[] = [],
      surroundings = wordsOf([title, intro, ...texts].join(" ")),
      place = {
        heading: title,
        intro,
        parents,
        under,
        section,
        paragraph,
        surroundings,
        inBullet,
        rowSubject,
        precedingList,
        nearby: fragment ? undefined : block?.optional?.text,
        step: block?.step,
        columns: rowSubject ? ruleKey(titles.join(" ")) : undefined,
        rowValues: rowSubject ? JSON.stringify(values.map(ruleKey)) : undefined,
      };
    for (const text of texts) {
      const key = ruleKey(rowSubject ? place.rowValues! : text);
      paragraph.push({ text, key, words: new Set(key.split(" ")), ...place });
    }
    section.push(...paragraph);
    page.push(...paragraph);
    precedingList = undefined;
    return paragraph;
  };
  const opensBlock = (type?: string) =>
    type === "bullet_list_open" || type === "ordered_list_open" || type === "table_open";
  for (const [index, token] of tokens.entries()) {
    if (opensBlock(token.type)) {
      const parent = blocks.at(-1);
      blocks.push({
        parents: [...(parent?.parents ?? []), ...opener.parents],
        optional: opener.optional,
        start: page.length,
        step: token.type === "ordered_list_open" ? Number(token.attrGet("start") ?? 1) - 1 : undefined,
      });
      opener = { parents: [] };
      precedingList = undefined;
    }
    if (token.type === "list_item_open") {
      const block = blocks.at(-1)!;
      if (block.step != null) block.step++;
      precedingList = undefined;
    }
    if (token.type === "bullet_list_close" || token.type === "ordered_list_close" || token.type === "table_close") {
      precedingList = page.slice(blocks.pop()!.start);
    }
    if (token.type === "thead_open") titles = [];
    if (token.type === "tr_open") {
      cells = [];
      values = [];
    }
    if (token.type === "tr_close" && cells.length) add([cells.join("; ")], false, rowSubject);
    if (token.type !== "inline") continue;
    const text = shownText(token),
      inside = tokens[index - 1].type;
    if (inside === "heading_open") {
      precedingList = undefined;
      heading = text;
      path.length = Number(tokens[index - 1].tag.slice(1));
      path.push(text);
      section = [];
    } else if (inside === "th_open") titles.push(text);
    else if (inside === "td_open") {
      if (!cells.length) rowSubject = ruleKey(text);
      values.push(text);
      cells.push([titles[cells.length], text].filter(Boolean).join(": "));
    }
    // A plain paragraph is on level 1, everything in a list is deeper.
    else if (opensBlock(tokens[index + 2]?.type)) {
      const label = /^(?:\*\*.*\*\*|__.*__)$/s.test(token.content.trim());
      const paragraph = add(sentencesIn(text), token.level > 1);
      opener =
        blocks.length || label || text.endsWith(":")
          ? { parents: paragraph }
          : { parents: [], optional: paragraph.at(-1) };
    } else add(sentencesIn(text), token.level > 1);
  }
  return page;
}

/** Struck words aren't current rules. Literal tildes in code and escaped text still count. */
export function shownText(token: ReturnType<typeof markdown.parse>[number]) {
  let struck = false,
    text = "";
  for (const part of token.children ?? []) {
    if (part.type === "s_open") struck = true;
    else if (part.type === "s_close") struck = false;
    else if (!struck) text += part.type.endsWith("break") ? " " : part.content;
  }
  return text.trim().replace(/\s+/g, " ");
}

/** How much of the smaller set also is in the other one, from 0 to 1. */
const shared = (a: Set<string>, b: Set<string>) =>
  [...a].filter((word) => b.has(word)).length / Math.min(a.size, b.size);

/** Same place first: exact words, then a majority. Only unmatched exact words can then be a move elsewhere. */
export function findPartners(old: Sentence[], current: Sentence[]) {
  const unmatched = (sentence: Sentence) => !sentence.partner;
  for (const [exact, location] of [
    [true, "context"],
    [true, "place"],
    [false, "place"],
    [true, "any"],
  ] as const) {
    const candidates = current.filter(unmatched),
      pairs = [];
    for (const was of old.filter(unmatched))
      for (const now of candidates) {
        const alike = exact ? Number(was.key === now.key) : shared(was.words, now.words);
        if (
          alike > 1 / 2 &&
          (location === "any" || (canReword(was, now) && (location !== "context" || contextOf(was) === contextOf(now))))
        )
          pairs.push({ was, now, alike, nearbyWords: shared(was.surroundings, now.surroundings) });
      }
    // The same words can stand in two places. Then the place that looks most alike decides.
    pairs.sort((a, b) => b.alike - a.alike || b.nearbyWords - a.nearbyWords);
    for (const { was, now } of pairs) {
      if (!unmatched(was) || !unmatched(now)) continue;
      was.partner = now;
      now.partner = was;
    }
  }
}

/** Different headings keep separate histories. Table rows also keep their subject. */
const canReword = (was: Sentence, now: Sentence) =>
  terms(was.rowSubject ?? "") === terms(now.rowSubject ?? "") && terms(was.under) === terms(now.under);
export function contextOf(sentence: Sentence) {
  const preceding = oneBefore(sentence);
  return JSON.stringify([
    ruleKey(sentence.heading),
    sentence.parents.map((parent) => parent.key),
    sentence.columns ?? "",
    sentence.inBullet && preceding ? preceding.key : "",
  ]);
}
const contextChanged = (was: Sentence, now: Sentence) =>
  was.heading !== now.heading || was.intro !== now.intro || was.columns !== now.columns || changedSubject(was, now);
const isUnchanged = (sentence: Sentence) => sentence.partner?.key === sentence.key;

/** An intact sentence can move from the end of one bullet to another. */
function changedSubject(was: Sentence, now: Sentence) {
  const left = oneBefore(was),
    right = oneBefore(now);
  return (
    was.inBullet &&
    now.inBullet &&
    left &&
    right &&
    left.partner &&
    right.partner &&
    isUnchanged(left) &&
    isUnchanged(right) &&
    left.partner.paragraph !== now.paragraph &&
    right.partner.paragraph !== was.paragraph
  );
}

/** New or gone. A whole paragraph is one change, otherwise every sentence is its own. */
function withoutPartner(page: Sentence[], alreadyGrouped: Set<Sentence>) {
  const paragraphs = [...new Set(page.map(({ paragraph }) => paragraph))];
  return paragraphs.flatMap((paragraph) => {
    const unmatchedParts = paragraph.filter((sentence) => !sentence.partner && !alreadyGrouped.has(sentence));
    return unmatchedParts.length === paragraph.length ? [unmatchedParts] : unmatchedParts.map((sentence) => [sentence]);
  });
}

/** A changed sentence and what came or went with it: in its own rule, or as a whole rule in similar words under its heading. */
function changedParts(
  sentence: Sentence,
  alreadyGrouped: Set<Sentence>,
  decisions: RuleDecision[],
  side: "before" | "after",
) {
  const sameParagraph = (other: Sentence) => other.paragraph === sentence.paragraph;
  // A price or time change already has its counterpart. A separate bullet
  // about a different fee or hour needs its own reader choice.
  const changedOnlyFigures = terms(sentence.key) === terms(sentence.partner!.key);
  const similarWholeRule = (other: Sentence) =>
    !changedOnlyFigures &&
    other.paragraph.every((one) => !one.partner) &&
    shared(other.words, sentence.partner!.words) > 1 / 2;
  const together = sentence.section.filter((other) => {
    if (other === sentence) return true;
    if (other.partner || alreadyGrouped.has(other) || other.rowSubject !== sentence.rowSubject) return false;
    if (!sameParagraph(other) && !similarWholeRule(other)) return false;
    // Undoing a nearby edit must not fold a separately decided line into it.
    const line = side === "after" ? identifyEdit([], [other], decisions) : identifyEdit([other], [], decisions);
    return !line.decision;
  });
  for (const part of together) alreadyGrouped.add(part);
  return together;
}

/** Follow a heading through the pages actually read since this copy. One
 * unchanged line must connect a disappearing section to exactly one new one.
 * Keep the displayed headings intact so their meaning still gets reviewed. */
function followHeadings(old: Sentence[], current: Sentence[], between: string[], decisions: RuleDecision[]) {
  const present = new Set(current.map((s) => s.under));
  if (!between.length || old.every((s) => present.has(s.under))) return decisions;
  const moves = new Map<string, string>();
  let newer = current;
  for (const older of [...between.map(pageRules), old]) {
    const added = newer.filter((s) => s.under && !older.some((p) => p.under === s.under));
    const lost = older.filter((s) => s.under && !newer.some((n) => n.under === s.under));
    const pairs = lost.flatMap((a) => added.filter((b) => a.key === b.key).map((b) => [a.under, b.under] as const));
    for (const [from, to] of new Map(pairs)) {
      if (present.has(from) || pairs.some(([a, b]) => (a === from) !== (b === to))) continue;
      const target = moves.get(to) ?? to;
      if (present.has(target)) moves.set(from, target);
    }
    newer = older;
  }
  for (const line of old) line.under = moves.get(line.under) ?? line.under;
  // Retain the old address as well. A saved heading choice follows it back.
  const places = new Map([...moves].map(([from, to]) => [ruleKey(from), ruleKey(to)]));
  return decisions.flatMap((d) => {
    const place = !d.members && places.get(d.place);
    return place ? [d, { ...d, place }] : [d];
  });
}

/** What changed between two versions of the rules page, for one guest. */
export function ruleChanges(
  before: string,
  after: string,
  stay: Stay | null,
  decisions: RuleDecision[] = [],
  includeExcluded = false,
  history: string[] = [],
): RuleChange[] {
  const old = pageRules(before),
    current = pageRules(after);
  const index = history.indexOf(before);
  const between = history.slice(0, index < 0 ? history.length : index).filter((s) => s !== after);
  decisions = followHeadings(old, current, between, decisions);
  findPartners(old, current);
  // A replacement can share no words. Only pair a unique replacement in the
  // same list position, table row or position beside unchanged text.
  for (const was of old.filter((s) => !s.partner)) {
    const possible = current.filter((s) => !s.partner && canReword(was, s));
    const index = was.section.indexOf(was);
    const beside = possible.filter((now) => {
      const at = now.section.indexOf(now);
      return (
        (was.section[index - 1]?.partner === now.section[at - 1] && !!now.section[at - 1]) ||
        (was.section[index + 1]?.partner === now.section[at + 1] && !!now.section[at + 1])
      );
    });
    if (beside.length === 1) {
      was.partner = beside[0];
      was.byPosition = true;
      beside[0].partner = was;
      beside[0].byPosition = true;
      continue;
    }
    if (possible.length !== 1 || old.filter((s) => !s.partner && canReword(s, was)).length !== 1) continue;
    const now = possible[0];
    const anchored = [index - 1, index + 1].some(
      (i) => was.section[i]?.partner && was.section[i].partner === now.section[i],
    );
    if (now.section[index] === now && ((was.inBullet && now.inBullet) || was.rowSubject || anchored)) {
      was.partner = now;
      was.byPosition = true;
      now.partner = was;
      now.byPosition = true;
    }
  }
  // First compare the words. Context can never remove one of these cards.
  const alreadyGrouped = new Set<Sentence>();
  const reworded = old
    .filter((sentence) => sentence.partner && !isUnchanged(sentence))
    .map((was) => {
      const now = was.partner!;
      // Grouping would give a silenced edit another id and lose the desk's choice.
      const choice = identifyEdit([was], [now], decisions).decision;
      return choice?.audience === "nobody" || choice?.audience === "unchanged"
        ? { was: [was], now: [now] }
        : {
            was: changedParts(was, alreadyGrouped, decisions, "before"),
            now: changedParts(now, alreadyGrouped, decisions, "after"),
          };
    });
  const groups = [
    ...reworded,
    ...withoutPartner(old, alreadyGrouped).map((was) => ({ was, now: [] as Sentence[] })),
    ...withoutPartner(current, alreadyGrouped).map((now) => ({ was: [] as Sentence[], now })),
  ];
  const changes = groups.map(({ was, now }) => describe(was, now, decisions, { old, current }));
  // Then compare only intact lines. A changed parent already has a card;
  // its unchanged children are shown on it, not asked about a second time.
  const contexts = new Map<string, { was: Sentence[]; now: Sentence[] }>();
  for (const was of old.filter(isUnchanged)) {
    const now = was.partner!;
    if (!contextChanged(was, now)) continue;
    const covered = (quoted: RuleChange["quotedNow"] | undefined, line: Sentence) =>
      quoted?.some((q) => q.place === placeOf(line) && q.key === line.key && q.context === contextOf(line));
    if (changes.some((change) => covered(change.quotedBefore, was) && covered(change.quotedNow, now))) continue;
    const pair = JSON.stringify(
      was.heading !== now.heading ? [was.heading, now.heading] : [contextOf(was), contextOf(now)],
    );
    const group = contexts.get(pair) ?? { was: [], now: [] };
    group.was.push(was);
    group.now.push(now);
    contexts.set(pair, group);
  }
  changes.push(...[...contexts.values()].map(({ was, now }) => describe(was, now, decisions, { old, current })));
  holdIncompleteQuotes(changes);
  return changes.map((change) => forStay(change, stay)).filter((change) => includeExcluded || !change.excluded.length);
}

/** Never release a quote with an unreviewed sentence or announce a removal
 * while this guest still has an unanswered question from the save. */
export function holdIncompleteQuotes(changes: RuleChange[]) {
  const waiting = changes.filter((c) => c.pending);
  for (const change of changes) {
    // A guest's earlier omission can replace a page-level question. Only a
    // temporary hold is reversible here, never the clerk's own suppression.
    if (change.blockedBy) {
      delete change.blockedBy;
      change.suppressed = false;
    }
    if (!isDue(change)) continue;
    const blocking = waiting.filter(
      (other) =>
        !change.unit.after ||
        change.quotedNow.some((q) => q.place === other.unit.place && other.unit.after.split("\n").includes(q.key)),
    );
    if (blocking.length) {
      change.suppressed = true;
      change.blockedBy = blocking.map((other) => other.id);
    }
  }
}

/** The opposite page has these words, or a similar sentence whose wording changed in this save. */
const hasSimilarWording = (parts: Sentence[], opposite: Sentence[]) =>
  parts.some((part) =>
    opposite.some(
      (sentence) => sentence.key === part.key || (!isUnchanged(sentence) && shared(part.words, sentence.words) > 1 / 2),
    ),
  );

/** Each paragraph stays on one row; list and table items keep separate rows. */
export function quoteLines(lines: QuotedLine[], withBullets = false): string {
  const distinct = new Map(
    lines.map((line) => [JSON.stringify([line.order, line.place, line.key, line.context]), line]),
  );
  const paragraphs = new Map<number, QuotedLine[]>();
  for (const line of [...distinct.values()].sort((a, b) => a.order - b.order))
    paragraphs.set(line.paragraph, [...(paragraphs.get(line.paragraph) ?? []), line]);
  return [...paragraphs.values()]
    .map(
      (some, index) =>
        (index === 0 && some[0].heading ? some[0].heading + ":\n" : "") +
        (some[0].item && (withBullets || paragraphs.size > 1 || lines.some((line) => line.order < some[0].order))
          ? "- "
          : "") +
        some.map((line) => line.text).join(" "),
    )
    .join("\n");
}

export const editId = ({ place, before, after, from, context }: Edit) =>
  sourceHash(
    JSON.stringify(
      context
        ? [place, before, after, from, context]
        : from === undefined
          ? [place, before, after]
          : [place, before, after, from],
    ),
  );

/** Identity and the latest desk choice need neither quotes nor a guest audience. */
function identifyEdit(was: Sentence[], now: Sentence[], decisions: RuleDecision[]) {
  const anchor = [...now, ...was].find((sentence) => sentence.partner) ?? now[0] ?? was[0],
    keys = (parts: Sentence[]) => parts.map(({ key }) => key).join("\n");
  const edit: Edit = { place: placeOf(anchor), before: keys(was), after: keys(now) };
  if (anchor.partner && isUnchanged(anchor) && contextChanged(anchor.partner, anchor)) {
    edit.from = placeOf(anchor.partner);
    edit.context = { before: contextOf(anchor.partner), after: contextOf(anchor) };
    edit.members = now.map((line) => ({
      place: placeOf(line),
      from: placeOf(line.partner!),
      before: line.partner!.key,
      after: line.key,
      context: { before: contextOf(line.partner!), after: contextOf(line) },
    }));
  } else if (anchor.partner && anchor.under !== anchor.partner.under) edit.from = placeOf(anchor.partner);
  else if (anchor.partner && changedSubject(anchor.partner, anchor))
    edit.from = JSON.stringify([oneBefore(anchor.partner)?.key, oneBefore(anchor)?.key]);
  const id = editId(edit),
    decision = newest(decisions.filter((press) => press.edit === id));
  return { anchor, edit, id, decision };
}

/** Only call it a label change when the section still has the same lines in the same order. */
function changedLabel(was: Sentence[], now: Sentence[]): RuleChange["labelChange"] {
  const old = was[0],
    current = now[0];
  if (!old || !current || old.section.length !== current.section.length) return;
  const heading = old.heading !== current.heading;
  const headingNumbers = (label: string) =>
    ruleKey(label)
      .split(" ")
      .filter((word) => /\d/.test(word))
      .join(" ");
  if (heading && headingNumbers(old.heading) !== headingNumbers(current.heading)) return;
  if (!heading && (was.length !== 1 || now.length !== 1)) return;
  if (
    !old.section.every(
      (line, i) =>
        line.partner === current.section[i] && (line.text === line.partner.text || (!heading && line === old)),
    )
  )
    return;
  const children = heading ? current.section : current.section.filter((line) => line.parents.includes(current));
  if (!children.length || (heading && (!old.heading || !current.heading))) return;
  const previous = children[0].partner!;
  if (!heading && !previous.parents.includes(old)) return;
  const paragraphs = new Set(children.map((line) => line.paragraph));
  return {
    kind: heading ? "heading" : children[0].columns ? "table" : "list",
    before: heading ? old.heading : previous.intro,
    after: heading ? current.heading : children[0].intro,
    lines: [...paragraphs].map((parts) => parts.map((line) => line.text).join(" ")),
  };
}

function describe(was: Sentence[], now: Sentence[], decisions: RuleDecision[], { old, current }: Pages): RuleChange {
  const { anchor, edit, id } = identifyEdit(was, now, decisions),
    readers = readersFor(edit, id, was.length ? placeOf(was[0]) : edit.place, decisions),
    changedHeading =
      (!!was.length && !!now.length && was[0].heading !== now[0].heading) ||
      (!was.length && readers.decision && headingPriceFor(readers.decision, edit)),
    listEdit =
      [...was, ...now].some((line) => line.parents.length) ||
      [...old, ...current].some((line) => line.parents.some((parent) => was.includes(parent) || now.includes(parent))),
    wholeParagraph = !listEdit && !!anchor.partner && [...was, ...now].some((line) => !line.partner);
  const quoted = (some: Sentence[], page: Sentence[], complete = true) => {
    const body = wholeParagraph
      ? some.flatMap((line) => line.paragraph)
      : some.flatMap((line) => [...unchangedPrefix(line), ...line.parents, line]);
    const introductions = [
      ...some,
      ...(complete ? some.flatMap((line) => line.parents).filter((line) => !isUnchanged(line)) : []),
    ];
    const children = page.filter((line) => line.parents.some((parent) => introductions.includes(parent)));
    return [...new Set([...body, ...children.flatMap((line) => [...line.parents, line])])];
  };
  const previousQuote = quoted(was, old),
    currentQuote = quoted(now, current);
  if (!was.length && !listEdit)
    previousQuote.push(
      ...unchangedPrefix(anchor)
        .filter(isUnchanged)
        .map((line) => line.partner!),
    );
  const survivors = !now.length
    ? old.filter((line) => isUnchanged(line) && line.parents.some((parent) => was.includes(parent)))
    : [];
  if (!now.length) {
    for (const line of [...unchangedPrefix(anchor), ...anchor.parents])
      if (isUnchanged(line)) currentQuote.push(line.partner!);
    currentQuote.push(
      ...quoted(
        survivors.map((line) => line.partner!),
        current,
      ),
    );
  }
  const proof = (lines: Sentence[], page: Sentence[]): QuotedLine[] =>
    [...new Set(lines)].map((line) => ({
      place: placeOf(line),
      key: line.key,
      context: contextOf(line),
      text: line.text,
      order: page.indexOf(line),
      paragraph: page.indexOf(line.paragraph[0]),
      item: (line.inBullet || !!line.rowSubject) && !lines.some((child) => child.parents.includes(line)),
      heading: changedHeading ? line.heading : undefined,
      list: line.parents.length ? page.indexOf(line.parents.at(-1)!) : undefined,
    }));
  const quotedBefore = proof(previousQuote, old),
    quotedNow = proof(currentQuote, current);
  const cardNow = quoted(now, current, false);
  const cardWas = quoted(was, old, false);
  if (!edit.context) cardWas.push(...cardNow.filter(isUnchanged).map((line) => line.partner!));
  const beforeLines = edit.context || !listEdit || !now.length ? quotedBefore : proof(was, old);
  const replaced =
    now.length &&
    was.length &&
    ((listEdit && was.length === 1 && now.length > 1) ||
      was.every((line) => line.byPosition && !shared(line.words, line.partner!.words)))
      ? was.map((line) => line.text).join(" ")
      : undefined;
  const affected = now.length ? now : survivors.map((line) => line.partner!);
  const newListItem =
    !was.length && !!now.length && now.every((line) => line.parents.length && line.parents.every(isUnchanged));
  const listParents = new Set(
    [
      ...affected.map((line) => line.parents.at(-1)),
      ...current
        .filter((line) => line.parents.some((parent) => now.includes(parent)))
        .map((line) => line.parents.at(-1)),
      ...(!now.length ? was.map((line) => line.parents.at(-1)?.partner) : []),
    ].filter((line): line is Sentence => !!line),
  );
  return {
    id,
    ...readers,
    heading: anchor.heading,
    labelChange: changedLabel(was, now),
    before: quoteLines(beforeLines),
    after: quoteLines(quotedNow),
    cardBefore: was.length ? quoteLines(proof(cardWas, old)) : undefined,
    cardAfter: now.length ? quoteLines(proof(cardNow, current)) : undefined,
    currentContextOnly:
      !now.length &&
      !survivors.length &&
      currentQuote.length > 0 &&
      currentQuote.every((line) => was.some((removed) => removed.parents.includes(line.partner!))),
    introduction: newListItem
      ? {
          text: now[0].intro,
          lines: now[0].parents.map((line) => current.indexOf(line)),
        }
      : undefined,
    beforeLines,
    lists: [...listParents].map((parent) => ({
      id: current.indexOf(parent),
      items: [
        ...new Set(
          current.filter((line) => line.parents.at(-1) === parent).map((line) => current.indexOf(line.paragraph[0])),
        ),
      ],
    })),
    newListItem,
    quotedNow,
    quotedBefore,
    removed: !now.length ? was.map((line) => line.text).join(" ") : undefined,
    replaced,
    removedUnder:
      (!now.length || replaced) && was[0]?.parents.length && was[0].parents.every(isUnchanged)
        ? was[0].intro
        : undefined,
    contextRemoval: survivors.length > 0,
    earlier: wholeParagraph ? quoteLines(quotedBefore) : undefined,
    wordingOnly: !(was.length && now.length) && hasSimilarWording(was.length ? was : now, was.length ? current : old),
    unit: edit,
    conditional: [],
    excluded: [],
  };
}

/** The same words twice under one heading: only the sentence before them tells which of the two is meant. */
const isRepeated = (sentence: Sentence) =>
  [sentence, sentence.partner].some((one) => one && one.section.filter(({ key }) => key === one.key).length > 1);
const oneBefore = (sentence: Sentence): Sentence | undefined =>
  sentence.paragraph[sentence.paragraph.indexOf(sentence) - 1];
export const placeOf = (sentence: Sentence) => {
  const repeatedHere = sentence.section.filter(({ key }) => key === sentence.key).length > 1;
  const precedingWords = repeatedHere
    ? [...sentence.parents.map((parent) => parent.key), oneBefore(sentence)?.text ?? ""].join(" ")
    : "";
  return ruleKey([sentence.under, sentence.rowSubject, precedingWords].join(" "));
};

/** Follow the exact wording of an omitted rule when it moved to another place. */
export function movedPlace(before: string, after: string, edit: Edit): string {
  const old = pageRules(before),
    current = pageRules(after);
  findPartners(old, current);
  const anchor = old.find(
    (sentence) => placeOf(sentence) === edit.place && edit.after.split("\n").includes(sentence.key),
  );
  return anchor?.partner && isUnchanged(anchor) ? placeOf(anchor.partner) : edit.place;
}

/** The sentences somebody has to read first. Only unchanged ones: a changed neighbour is a change of its own. */
function unchangedPrefix(sentence: Sentence): Sentence[] {
  // "It stops working at check-out" can't stand alone, and neither can a sentence that joins or leaves a bullet.
  const needsMore = leansOnTheOneBefore(sentence.text) || isRepeated(sentence) || sentence.inBullet;
  const before = oneBefore(sentence);
  if (needsMore && before && isUnchanged(before)) return [...unchangedPrefix(before), before];
  const list = sentence.precedingList;
  return !before && leansOnTheOneBefore(sentence.text) && list?.every(isUnchanged) ? list : [];
}

/** Two edits are about the same rule if they have a sentence in common, in the same place. */
export function sameRule(a: Edit, b: Edit) {
  if (!!a.context !== !!b.context) return false;
  const sentences = (edit: Edit) => [edit.before, edit.after].join("\n").split("\n").filter(Boolean);
  return a.place === b.place && sentences(a).some((key) => sentences(b).includes(key));
}

export const newest = (presses: RuleDecision[]): RuleDecision | undefined =>
  presses.toSorted((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))[0];

// Compare only like units. Counts, weights, dates, currency switches and moves require review.
const terms = (key: string) =>
  key.replace(/(\p{Sc}) \d+(?:[.,]\d+)*/gu, "$1 #").replace(/\b(?:\d{1,2}(?::\d\d)? [ap]m|\d{1,2}:\d\d)\b/g, "@");
const figures = (key: string) => key.replace(/\d+(?:[.,/]\d+)*/g, "#");
export const readerId = (place: string, key: string, context?: string) =>
  sourceHash(JSON.stringify(context === undefined ? [place, key] : [place, key, context]));

// A choice on a heading never replaces a line's own readers. Follow the
// recorded move backwards only for lines actually on that card.
function previousChoice(place: string, key: string, decisions: RuleDecision[]) {
  if (!key) return;
  let restoration: RuleDecision | undefined;
  for (const d of decisions.toSorted((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))) {
    if (d.members) {
      const line = d.members.find((m) => terms(m.place) === terms(place) && terms(m.after) === terms(key));
      if (line) {
        place = line.from!;
        key = line.before;
      }
      continue;
    }
    const normalize = d.readers === "metadata" ? figures : terms;
    if (
      terms(d.place) === terms(place) &&
      d.after &&
      d.after.split("\n").some((line) => normalize(line) === normalize(key))
    ) {
      // Everybody may need to hear that a missing section is back. Its
      // individual rules still have their own readers for future edits.
      if (
        d.by !== "sample" &&
        d.edit === editId({ place: d.place, before: "", after: d.after }) &&
        decisions.some(
          (removed) =>
            !removed.after &&
            removed.place === d.place &&
            (removed.at ?? "") <= (d.at ?? "") &&
            removed.before.split("\n").some((line) => normalize(line) === normalize(key)),
        )
      ) {
        restoration ??= d;
        continue;
      }
      return d;
    }
  }
  return restoration;
}

function contextReaders(edit: Edit, id: string, decisions: RuleDecision[]) {
  const members = edit.members!;
  const decision = newest(
    decisions.filter(
      (d) =>
        d.edit === id ||
        (d.members &&
          (d.context?.after === edit.context?.after ||
            (!!d.context &&
              !!edit.context &&
              terms(edit.context.before) === terms(edit.context.after) &&
              terms(d.context.after) === terms(edit.context.after))) &&
          members.every((line) =>
            d.members!.some(
              (m) =>
                terms(line.place) === terms(m.place) &&
                terms(line.before) === terms(m.before) &&
                terms(line.after) === terms(m.after),
            ),
          )),
    ),
  );
  const readers = members.map((line) => previousChoice(line.from!, line.before, decisions)?.readers);
  const pricesOnly =
    (!edit.context || terms(edit.context.before) === terms(edit.context.after)) &&
    members.every((line) => terms(line.from!) === terms(line.place) && terms(line.before) === terms(line.after));
  const carried = pricesOnly && readers.every((r) => r === readers[0]) ? readers[0] : null;
  const audience = decision?.readers ?? carried ?? null;
  return {
    ruleId: id,
    pending: !decision && !audience,
    previousAudience: null,
    currentAudience: audience,
    proposal: null,
    revision: decision?.id ?? id,
    decision,
    suppressed: audience === "metadata" || decision?.audience === "unchanged" || decision?.audience === "nobody",
    topics: readerUnion(null, audience),
  };
}

/** A price or time in a heading changed, with the same lines below it. */
export const headingRateLines = (edit: Edit) =>
  edit.from && edit.from !== edit.place && terms(edit.from) === terms(edit.place) ? edit.members : undefined;

// An edit to the line's own price still goes to that line's readers.
const headingPriceFor = (d: RuleDecision, edit: Edit) =>
  headingRateLines(d)?.some((line) => line.after === edit.after && terms(line.place) === terms(edit.place));

function readersFor(edit: Edit, id: string, priorPlace: string, decisions: RuleDecision[]) {
  const { place, before, after } = edit;
  if (edit.members) return contextReaders(edit, id, decisions);
  const previous = previousChoice(priorPlace, before, decisions);
  const prior = previous?.readers ?? null;
  const carries =
    !!prior && !!after && (prior === "metadata" ? figures(before) === figures(after) : terms(before) === terms(after));
  // The same approved wording can be seen from several older guest copies.
  // A sample supplies readers for its original text, never approval of a rewrite.
  const choices = decisions.filter((d) => {
    if (d.by === "sample") return false;
    // A guest who was left out sees the line for the first time.
    // The choice covers this wording only, never its next price.
    if (d.members)
      return !before && d.members.some((m) => terms(m.place) === terms(place) && terms(m.after) === terms(after));
    return (
      d.edit === id ||
      // Keep the actual choice available for correction when just the price or time changes.
      (carries && d === previous) ||
      // A guest who already had a neighbouring sentence sees only the
      // changed line of a grouped edit. Require both exact endpoints.
      (!carries &&
        edit.from === undefined &&
        !!before &&
        !!after &&
        d.place === place &&
        d.after.includes("\n") &&
        d.before.split("\n").includes(before) &&
        d.after.split("\n").includes(after)) ||
      (!carries &&
        edit.from === undefined &&
        terms(d.place) === terms(place) &&
        !!after &&
        !!d.after &&
        (d.readers === "metadata" ? figures(d.after) === figures(after) : terms(d.after) === terms(after)) &&
        (!before ||
          terms(d.before) === terms(before) ||
          d.before.split("\n").some((line) => terms(line) === terms(before))))
    );
  });
  // For a guest who never saw any of the lines, the heading's new price
  // can be their first update. A rename alone leaves each line's readers intact.
  const decision =
    newest(choices.filter((d) => !d.members || (d.readers && headingPriceFor(d, edit)))) ?? newest(choices);
  const currentAudience = decision
    ? (decision.readers ?? (decision.audience === "everybody" ? "everybody" : prior))
    : carries
      ? prior
      : null;
  const previousAudience = decision && decision.after === after ? (decision.previousAudience ?? prior) : prior;
  const ruleId = decision?.ruleId ?? previous?.ruleId ?? readerId(priorPlace, before || after);
  const unchanged = decision?.audience === "unchanged" || decision?.audience === "nobody";
  const suppressed =
    currentAudience === "metadata" || (unchanged && decision?.after === after && (!carries || decision.edit === id));
  const pending = (!decision && !carries) || (unchanged && !suppressed && !currentAudience);
  return {
    ruleId,
    pending,
    previousAudience,
    currentAudience,
    proposal: null,
    revision: decision?.id ?? id,
    decision,
    suppressed,
    topics: readerUnion(previousAudience, currentAudience),
  };
}

export function readerUnion(before: Audience | null, now: Audience | null) {
  if (before === "everybody" || now === "everybody") return [];
  return [...new Set([before, now].filter((id) => id !== null && id !== "metadata"))];
}

export const tripTopic = (id: string) =>
  id === "second-car" ? (config.topics.find((topic) => topic.stay?.more)?.id ?? id) : id;
export function dependsOnTrip(topicId: string) {
  const stay = config.topics.find(({ id }) => id === tripTopic(topicId))?.stay;
  return !!stay && !stay.onlyAdds;
}

export function forStay(change: RuleChange, stay: Stay | null): RuleChange {
  const { topics } = change;
  const match = topics.map((id) => tripMatch([tripTopic(id)], stay, config.topics, id));
  if (!topics.length || match.includes("yes")) return { ...change, conditional: [], excluded: [] };
  const conditional = topics.filter((_, i) => match[i] === "maybe");
  return { ...change, conditional, excluded: conditional.length ? [] : topics };
}

export const isDue = (change: RuleChange) => !change.pending && !change.suppressed && !change.excluded.length;
