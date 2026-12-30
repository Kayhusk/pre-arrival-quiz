/**
 * How it works:
 * 1. Cut both rules pages into sentences; a table row counts as one.
 * 2. Find partners in the same place first, then look for exact moves.
 * 3. Collect what was reworded, added or removed, grouping related parts of a rule.
 * 4. Suggest readers from the source and check the guest's trip answers.
 * 5. The desk can include everybody or silence an edit.
 */
import MarkdownIt from "markdown-it";
import { config } from "./config.ts";
import { sourceHash } from "./rules.ts";
import { isYes, type Stay } from "./stay.ts";
import { leansOnTheOneBefore } from "./whole-rule.ts";

/** A sentence of the rules page, or a row of a table, and where it stands. */
type Sentence = {
  text: string;
  /** Its words and figures without punctuation, bold and capitals. This is what gets compared. */
  key: string;
  words: Set<string>;
  heading: string;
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
  /** Audience convention: [] means everybody. General topics also reach everybody; trip topics can filter guests. */
  topics: string[];
  /** Its proposed partner on the other page, in the same words or in others. */
  partner?: Sentence;
};
/** What was edited: the keys of the sentences, one per line, and the key of their place. The same for every guest. */
export type Edit = { place: string; before: string; after: string };
type Pages = { old: Sentence[]; current: Sentence[] };
/** A press of the desk on one edit. "before" also has the older wordings that guests may still have. */
export type RuleDecision = Edit & { id: string; edit: string; audience: "nobody" | "everybody"; at?: string };
export type RuleChange = {
  id: string;
  heading: string;
  /** What a guest reads: the sentences as they stand on the page, with the context they need. */
  before: string;
  after: string;
  /** Every whole sentence actually quoted as current wording, with its own place. Earlier quotes never count. */
  quotedNow: { place: string; key: string }[];
  /** Earlier whole rule for a guest with only a link, without claiming its words were removed. */
  earlier?: string;
  /** A pure addition/removal has identical or similar changed wording on the opposite page. */
  wordingOnly: boolean;
  unit: Edit;
  /** Source topic clues; see the audience convention on Sentence.topics. */
  topics: string[];
  /** Topics the guest hasn't told us about: "If you come by car". */
  conditional: string[];
  /** Topics the guest said no to, if that takes this change off their list. */
  excluded: string[];
  decision?: RuleDecision;
  suppressed: boolean;
  leftOutOfMessage?: boolean;
};

const markdown = new MarkdownIt({ html: false, linkify: false });
const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Ignores presentation, not figures: 2.0 and 20, $18 and €18, and a rule that is crossed out all stay different. */
export const ruleKey = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/\b(\d{1,2})(?::00)?\s*([ap])\.?m\b\.?/g, "$1 $2m")
      .match(/[+-]?\d+(?:[.:,/]\d+)*%?|[\p{L}\p{Sc}\p{So}\p{Sm}]+|~+/gu) ?? []
  ).join(" ");

const wordsOf = (text: string) => new Set(ruleKey(text).split(" "));

const topicsNamed = (text: string) =>
  config.topics
    .filter((topic) => topic.id !== "other" && new RegExp(topic.words.join("|"), "i").test(text))
    .map((topic) => topic.id);

/** Topic clues from one sentence. changeReaders decides the audience of a complete edit. */
function topicClues(heading: string, text: string) {
  const above = topicsNamed(heading),
    own = topicsNamed(text);
  if (new RegExp(config.updateEveryoneWords.join("|"), "i").test(text)) return [];
  // A passing word cannot exclude anybody; conflicting clues only widen the audience.
  if (own.some((id) => !above.includes(id))) return [];
  return own.length ? above.filter((id) => own.includes(id)) : above;
}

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
  let heading = "",
    section: Sentence[] = [],
    titles: string[] = [],
    cells: string[] = [],
    rowSubject = "";
  const add = (texts: string[], inBullet = false, rowSubject?: string) => {
    // Heading levels are the path indexes. A lone H1 is the title; several H1s are sections.
    const sectionHeadings = path.slice(hasPageTitle ? 2 : 1).filter(Boolean),
      title = sectionHeadings.join(" / ") || heading,
      under = sectionHeadings.map(ruleKey).join(" / "),
      paragraph: Sentence[] = [],
      surroundings = wordsOf([title, ...texts].join(" ")),
      place = { heading: title, under, section, paragraph, surroundings, inBullet, rowSubject };
    for (const text of texts)
      paragraph.push({ text, key: ruleKey(text), words: wordsOf(text), topics: topicClues(heading, text), ...place });
    section.push(...paragraph);
    page.push(...paragraph);
  };
  for (const [index, token] of tokens.entries()) {
    if (token.type === "thead_open") titles = [];
    if (token.type === "tr_open") cells = [];
    if (token.type === "tr_close" && cells.length) add([cells.join("; ")], false, rowSubject);
    if (token.type !== "inline") continue;
    const text = shownText(token),
      inside = tokens[index - 1].type;
    if (inside === "heading_open") {
      heading = text;
      path.length = Number(tokens[index - 1].tag.slice(1));
      path.push(text);
      section = [];
    } else if (inside === "th_open") titles.push(text);
    else if (inside === "td_open") {
      if (!cells.length) rowSubject = ruleKey(text);
      cells.push([titles[cells.length], text].filter(Boolean).join(": "));
    }
    // A plain paragraph is on level 1, everything in a list is deeper.
    else add(sentencesIn(text), token.level > 1);
  }
  return page;
}

/** The words a reader sees. Only crossing out is kept, because it changes what a rule says. */
function shownText(token: ReturnType<typeof markdown.parse>[number]) {
  const shown = (token.children ?? []).map(({ type, content }) =>
    type.startsWith("s_") ? "~~" : type.endsWith("break") ? " " : content,
  );
  return shown.join("").trim();
}

/** How much of the smaller set also is in the other one, from 0 to 1. */
const shared = (a: Set<string>, b: Set<string>) =>
  [...a].filter((word) => b.has(word)).length / Math.min(a.size, b.size);

/** Same place first: exact words, then a majority. Only unmatched exact words can then be a move elsewhere. */
export function findPartners(old: Sentence[], current: Sentence[]) {
  const unmatched = (sentence: Sentence) => !sentence.partner;
  for (const [exact, samePlaceOnly] of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    const candidates = current.filter(unmatched),
      pairs = [];
    for (const was of old.filter(unmatched))
      for (const now of candidates) {
        const alike = exact ? Number(was.key === now.key) : shared(was.words, now.words);
        if (alike > 1 / 2 && (!samePlaceOnly || canReword(was, now)))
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
const canReword = (was: Sentence, now: Sentence) => was.rowSubject === now.rowSubject && was.under === now.under;
const isUnchanged = (sentence: Sentence) => sentence.partner?.key === sentence.key;

/** New or gone. A whole paragraph is one change, otherwise every sentence is its own. */
function withoutPartner(page: Sentence[], alreadyGrouped: Set<Sentence>) {
  const paragraphs = [...new Set(page.map(({ paragraph }) => paragraph))];
  return paragraphs.flatMap((paragraph) => {
    const unmatchedParts = paragraph.filter((sentence) => !sentence.partner && !alreadyGrouped.has(sentence));
    return unmatchedParts.length === paragraph.length ? [unmatchedParts] : unmatchedParts.map((sentence) => [sentence]);
  });
}

/** A changed sentence and what came or went with it: in its own rule, or as a whole rule in similar words under its heading. */
function changedParts(sentence: Sentence, alreadyGrouped: Set<Sentence>) {
  const sameParagraph = (other: Sentence) => other.paragraph === sentence.paragraph;
  const similarWholeRule = (other: Sentence) =>
    other.paragraph.every((one) => !one.partner) && shared(other.words, sentence.partner!.words) > 1 / 2;
  const together = sentence.section.filter((other) => {
    if (other === sentence) return true;
    if (other.partner || alreadyGrouped.has(other) || other.rowSubject !== sentence.rowSubject) return false;
    return sameParagraph(other) || similarWholeRule(other);
  });
  for (const part of together) alreadyGrouped.add(part);
  return together;
}

/** What changed between two versions of the rules page, for one guest. */
export function ruleChanges(
  before: string,
  after: string,
  stay: Stay | null,
  decisions: RuleDecision[] = [],
  includeExcluded = false,
): RuleChange[] {
  const old = pageRules(before),
    current = pageRules(after);
  findPartners(old, current);
  const alreadyGrouped = new Set<Sentence>();
  const reworded = old
    .filter((sentence) => sentence.partner && !isUnchanged(sentence))
    .map((was) => {
      const now = was.partner!;
      // Grouping would give a silenced edit another id and lose the desk's choice.
      return identifyEdit([was], [now], decisions).decision?.audience === "nobody"
        ? { was: [was], now: [now] }
        : { was: changedParts(was, alreadyGrouped), now: changedParts(now, alreadyGrouped) };
    });
  const groups = [
    ...reworded,
    ...withoutPartner(old, alreadyGrouped).map((was) => ({ was, now: [] as Sentence[] })),
    ...withoutPartner(current, alreadyGrouped).map((now) => ({ was: [] as Sentence[], now })),
  ];
  const changes = groups.map(({ was, now }) => describe(was, now, decisions, { old, current }));
  return changes.map((change) => forStay(change, stay)).filter((change) => includeExcluded || !change.excluded.length);
}

/** The opposite page has these words, or a similar sentence whose wording changed in this save. */
const hasSimilarWording = (parts: Sentence[], opposite: Sentence[]) =>
  parts.some((part) =>
    opposite.some(
      (sentence) => sentence.key === part.key || (!isUnchanged(sentence) && shared(part.words, sentence.words) > 1 / 2),
    ),
  );

/** Decide the source audience once: edited words, their paragraph, and likely earlier wording of new sentences. */
function changeReaders(was: Sentence[], now: Sentence[], old: Sentence[]) {
  const paragraphReaders = (parts: Sentence[]) => {
    const partners = parts[0].paragraph.filter((sentence) => sentence.partner);
    if (!partners.length) return readersOf(parts);
    const inherited = partners.flatMap((sentence) => [sentence, sentence.partner!]);
    const readers = readersOf(
      partners.some((sentence) => sentence.under !== sentence.partner!.under) ? [...parts, ...inherited] : inherited,
    );
    return readers.length ? [...new Set([...readers, ...topicsNamed(parts[0].text)])] : [];
  };
  const added = now.filter((sentence) => !sentence.partner);
  const earlierReaders = old.filter(
    (previous) =>
      !previous.partner &&
      added.some(
        (sentence) => previous.rowSubject === sentence.rowSubject && shared(previous.words, sentence.words) > 1 / 2,
      ),
  );
  const ownReaders = was.length ? [...was, ...now] : [{ topics: paragraphReaders(now) }];
  const removedReaders = was
    .filter((sentence) => !sentence.partner)
    .map((gone) => ({ topics: paragraphReaders([gone]) }));
  return readersOf([...ownReaders, ...removedReaders, ...earlierReaders]);
}

/** Several parts of one rule changed: quote every sentence of the paragraphs concerned, without cutting a subject. */
const wholeRule = (changed: Sentence[]) => [...new Set(changed.flatMap(({ paragraph }) => paragraph))];

/** Identity and the latest desk choice need neither quotes nor a guest audience. */
function identifyEdit(was: Sentence[], now: Sentence[], decisions: RuleDecision[]) {
  const anchor = [...now, ...was].find((sentence) => sentence.partner) ?? now[0] ?? was[0],
    keys = (parts: Sentence[]) => parts.map(({ key }) => key).join("\n");
  const edit = { place: placeOf(anchor), before: keys(was), after: keys(now) },
    id = sourceHash(JSON.stringify([edit.place, edit.before, edit.after])),
    decision = newest(decisions.filter((press) => isAbout(press, id, edit)));
  return { anchor, edit, id, decision };
}

function describe(was: Sentence[], now: Sentence[], decisions: RuleDecision[], { old, current }: Pages): RuleChange {
  const { anchor, edit, id, decision } = identifyEdit(was, now, decisions),
    quoteWholeRule = !!anchor.partner && [...was, ...now].some((sentence) => !sentence.partner),
    quoted = (some: Sentence[]) =>
      quoteWholeRule ? wholeRule(some) : [...unchangedPrefix(some[0] ?? anchor), ...some],
    quote = (some: Sentence[]) => some.map(({ text }) => text).join(" "),
    before = quote(quoted(was)),
    currentQuote = quoted(now);
  return {
    id,
    heading: anchor.heading,
    before,
    after: quote(currentQuote),
    quotedNow: currentQuote.map((sentence) => ({ place: placeOf(sentence), key: sentence.key })),
    earlier: quoteWholeRule ? before : undefined,
    wordingOnly: !(was.length && now.length) && hasSimilarWording(was.length ? was : now, was.length ? current : old),
    unit: edit,
    topics: changeReaders(was, now, old),
    conditional: [],
    excluded: [],
    decision,
    suppressed: decision?.audience === "nobody",
  };
}

/** The same words twice under one heading: only the sentence before them tells which of the two is meant. */
const isRepeated = (sentence: Sentence) =>
  [sentence, sentence.partner].some((one) => one && one.section.filter(({ key }) => key === one.key).length > 1);
const oneBefore = (sentence: Sentence): Sentence | undefined =>
  sentence.paragraph[sentence.paragraph.indexOf(sentence) - 1];
const placeOf = (sentence: Sentence) => {
  const repeatedHere = sentence.section.filter(({ key }) => key === sentence.key).length > 1;
  const precedingWords = repeatedHere ? (oneBefore(sentence)?.text ?? "") : "";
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
  return needsMore && before && isUnchanged(before) ? [...unchangedPrefix(before), before] : [];
}

/** Merge source audiences using the convention on Sentence.topics. */
const readersOf = (sentences: { topics: string[] }[]) =>
  sentences.some(({ topics }) => topics.length === 0) ? [] : [...new Set(sentences.flatMap(({ topics }) => topics))];

export const sentenceKey = (change: RuleChange, side: "before" | "after") => change.unit[side];

/** Two edits are about the same rule if they have a sentence in common, in the same place. */
export function sameRule(a: Edit, b: Edit) {
  const sentences = (edit: Edit) => [edit.before, edit.after].join("\n").split("\n").filter(Boolean);
  return a.place === b.place && sentences(a).some((key) => sentences(b).includes(key));
}

/** "Tell nobody" is about this one edit. "Tell everybody" also holds when the same rule is edited again. */
const isAbout = (press: RuleDecision, id: string, edit: Edit) =>
  press.edit === id || (press.audience === "everybody" && sameRule(press, edit));
export const newest = (presses: RuleDecision[]): RuleDecision | undefined =>
  presses.toSorted((a, b) => (b.at ?? "").localeCompare(a.at ?? ""))[0];

/** Parking, animals and visitors: a guest who says no doesn't need the rule. A no to arriving late takes nothing away. */
export function dependsOnTrip(topicId: string) {
  const { stay } = config.topics.find(({ id }) => id === topicId)!;
  return !!stay && !stay.onlyAdds;
}

const includesEveryone = (topics: string[]) =>
  topics.length === 0 || topics.some((id) => !config.topics.find((topic) => topic.id === id)?.updatesMayExclude);

/** Does this guest hear of it: surely, only "if you come by car", or not at all? */
export function forStay(change: RuleChange, stay: Stay | null): RuleChange {
  const { topics, decision } = change,
    answer = (id: string) => stay?.[id]?.answer;
  const everybody = decision?.audience === "everybody" || includesEveryone(topics);
  if (everybody || topics.some((id) => isYes(answer(id)))) return { ...change, conditional: [], excluded: [] };
  const open = topics.filter((id) => answer(id) !== "no");
  return { ...change, conditional: open, excluded: open.length ? [] : topics };
}

/** Still to be told to this guest. */
export const isDue = (change: RuleChange) => !change.suppressed && !change.excluded.length;
