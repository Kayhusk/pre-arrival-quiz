import MarkdownIt from "markdown-it";
import { pageRules, findPartners, ruleKey, shownText } from "./rule-changes.ts";
import { sourceHash } from "./rules.ts";
import type { Queries } from "./database.ts";
import { AppError } from "./config.ts";
import { t } from "./text.ts";

const markdown = new MarkdownIt({ html: false, linkify: false });
const signs = (text: string) => (text.match(/[^\p{L}\p{N}\s.,;:!?'"’“”()~-]/gu) ?? []).join("");
const words = (text: string) => [ruleKey(text), signs(text)];

/** Headings, code and destinations do not occur in the sentence cards. */
function outsideSentences(source: string) {
  const tokens = markdown.parse(source, {}),
    hasPageTitle = tokens.filter(({ type, tag }) => type === "heading_open" && tag === "h1").length === 1,
    path: string[] = [],
    parts: { key: string; place: string; text: string; anchor?: string; line?: number; level?: number }[] = [];
  let place = "",
    heading = 0,
    quoting = 0;
  for (const [i, token] of tokens.entries()) {
    if (token.type === "blockquote_open") quoting++;
    if (token.type === "blockquote_close") quoting--;
    if (quoting && token.type === "inline")
      parts.push({
        key: JSON.stringify(["quote", quoting, ruleKey(place), words(token.content.replace(/[*_]/g, ""))]),
        text: "> " + token.content,
        place,
      });
    if (token.type === "inline" && tokens[i - 1]?.type === "heading_open") {
      path.length = Number(tokens[i - 1].tag.slice(1)) - 1;
      path.push(token.content.replace(/[*_]/g, ""));
      place = path
        .slice(hasPageTitle ? 1 : 0)
        .filter(Boolean)
        .join(" / ");
      parts.push({
        key: JSON.stringify(["heading", words(place || token.content)]),
        place,
        text: place || token.content,
        anchor: "part-" + ++heading,
        line: tokens[i - 1].map?.[0],
        level: Number(tokens[i - 1].tag.slice(1)),
      });
    }
    if (token.type === "code_block" || token.type === "fence")
      parts.push({
        key: JSON.stringify(["code", ruleKey(place), words(token.content)]),
        place,
        text: token.content.trim(),
      });
    for (const child of token.children ?? []) {
      const address = child.attrs?.find(([name]) => name === "href" || name === "src")?.[1];
      if (address)
        parts.push({ key: JSON.stringify(["destination", ruleKey(place), address]), place, text: String(address) });
    }
  }
  return parts;
}

/** Commas, emphasis and bullet order cannot change a pending check's identity. */
export function pageCheckKey(source: string) {
  const sentences = pageRules(source)
    .map((sentence) =>
      JSON.stringify([
        sentence.under,
        sentence.step ?? null,
        ruleKey(sentence.nearby ?? ""),
        words(sentence.text),
        sentence.paragraph.map((part) => words(part.text)),
      ]),
    )
    .sort();
  return sourceHash(
    JSON.stringify([
      sentences,
      outsideSentences(source)
        .map(({ key }) => key)
        .sort(),
    ]),
  );
}

export function unexplainedPlaces(before: string, after: string): string[] {
  if (pageCheckKey(before) === pageCheckKey(after)) return [];
  return difference(before, after);
}

function difference(before: string, after: string) {
  const old = pageRules(before),
    current = pageRules(after),
    places = new Set<string>(),
    was = outsideSentences(before),
    now = outsideSentences(after);
  findPartners(old, current);
  function changed(page: typeof old, parts: typeof was, other: typeof was) {
    for (const part of parts)
      if (!other.some(({ key }) => key === part.key)) {
        // A changed section with content is already on the rule cards.
        if (
          part.anchor &&
          part.place &&
          page.some((s) => s.heading === part.place || s.heading.startsWith(part.place + " / "))
        )
          continue;
        places.add(part.place);
      }
    for (const sentence of page) {
      const partner = sentence.partner;
      if (!partner || partner.key !== sentence.key) continue;
      const regrouped = sentence.paragraph.some(
        (other) => other.partner && other.partner.paragraph !== partner.paragraph,
      );
      // A removed or rewritten sentence already has a card with its paragraph context.
      // Only a regrouping of otherwise intact words needs this additional check.
      const wordingCard = [...sentence.paragraph, ...partner.paragraph].some(
        (line) => !line.partner || line.partner.key !== line.key,
      );
      const betweenLists =
        sentence.nearby !== partner.nearby &&
        page.some((s) => s.text === partner.nearby) &&
        partner.section.some((s) => s.text === sentence.nearby);
      if (
        sentence.step !== partner.step ||
        betweenLists ||
        (regrouped && !sentence.inBullet && !wordingCard) ||
        signs(sentence.text) !== signs(partner.text)
      ) {
        places.add(sentence.heading || partner.heading);
      }
    }
  }
  changed(old, was, now);
  changed(current, now, was);
  return [...places];
}

export type PageCheck = {
  id: string;
  ids?: string[];
  places: string[];
  details?: { before: string[]; after: string[]; historical: boolean };
  anchor?: string;
};

/** Read the same parsed text as the page, with no Markdown delimiters. */
function plainSection(source: string) {
  const lines: string[] = [];
  let row: string[] | undefined;
  for (const token of markdown.parse(source, {})) {
    if (token.type === "tr_open") row = [];
    else if (token.type === "tr_close") {
      lines.push(row!.join("; "));
      row = undefined;
    } else if (token.type === "inline") {
      const addresses = (token.children ?? []).flatMap(
        (part) => part.attrs?.filter(([name]) => name === "href" || name === "src").map(([, value]) => value) ?? [],
      );
      const text = [shownText(token), ...addresses.map((address) => `(${address})`)].filter(Boolean).join(" ");
      if (text) (row ?? lines).push(text);
    } else if (token.type === "fence" || token.type === "code_block") lines.push(token.content.trimEnd());
  }
  return lines.join("\n");
}

/** A fallback still shows real sections, never a guessed earlier version. */
function sectionText(source: string, places: string[]) {
  const lines = source.split("\n"),
    headings = outsideSentences(source).filter((part) => part.anchor);
  const opening = places.includes("")
    ? plainSection(lines.slice(0, headings.find((part) => part.place)?.line ?? lines.length).join("\n"))
    : "";
  const sections = headings
    .filter((part) => part.place && places.includes(part.place))
    .map((part) => {
      const end = headings.find((next) => next.line! > part.line! && next.level! <= part.level!)?.line ?? lines.length;
      return plainSection(lines.slice(part.line, end).join("\n"));
    })
    .filter(Boolean);
  return [opening, ...sections].filter(Boolean);
}

const checkId = (building: string, before: string, after: string, seen: string) =>
  sourceHash(JSON.stringify([building, before, after, seen]));

export async function rememberPageCheck(db: Queries, buildingId: string, before: string, after: string, lastSeen = "") {
  const places = unexplainedPlaces(before, after);
  if (!places.length) return;
  const id = checkId(buildingId, pageCheckKey(before), pageCheckKey(after), lastSeen);
  await db.query("INSERT INTO page_checks(id,building_id,places) VALUES ($1,$2,$3) ON CONFLICT(id) DO NOTHING", [
    id,
    buildingId,
    JSON.stringify(places),
  ]);
}

export async function pendingPageChecks(
  db: Queries,
  buildingId: string,
  pages: { body: string; seenAt: string }[],
  initial?: string,
): Promise<PageCheck[]> {
  const checks = (
    await db.query<PageCheck>(
      "SELECT id,places FROM page_checks WHERE building_id=$1 AND checked_at IS NULL ORDER BY id",
      [buildingId],
    )
  ).rows;
  if (!checks.length || !pages.length) return checks;
  const headings = outsideSentences(pages[0].body).filter((p) => p.anchor);
  for (const check of checks) check.anchor = headings.find((p) => check.places.includes(p.place))?.anchor;
  // A page may have been read again since the check. Never guess a pair from its section name.
  const pending = new Map(checks.map((check) => [check.id, check]));
  let after = pageCheckKey(pages[0].body);
  for (let i = 0; i < pages.length && pending.size; i++) {
    const older = pages[i + 1],
      source = older?.body ?? initial;
    if (source === undefined) break;
    const before = pageCheckKey(source);
    const check = pending.get(checkId(buildingId, before, after, older?.seenAt ?? ""));
    if (check) {
      check.details = {
        before: sectionText(source, check.places),
        after: sectionText(pages[0].body, check.places),
        historical: false,
      };
      pending.delete(check.id);
    }
    after = before;
  }
  for (const check of pending.values()) {
    const current = sectionText(pages[0].body, check.places);
    check.details = {
      before: [t("updates.check.earlier.unknown")],
      after: current.length ? current : [plainSection(pages[0].body)].filter(Boolean),
      historical: false,
    };
  }
  const distinct = new Map<string, PageCheck>();
  for (const check of checks) {
    const key = JSON.stringify([[...check.places].sort(), check.details]);
    const prior = distinct.get(key);
    if (prior) prior.ids = [...(prior.ids ?? [prior.id]), check.id];
    else distinct.set(key, check);
  }
  return [...distinct.values()];
}

export async function checkPages(db: Queries, buildingId: string, ids: string[], now: Date) {
  const known = (
    await db.query<{ id: string }>("SELECT id FROM page_checks WHERE building_id=$1 AND id=ANY($2::text[])", [
      buildingId,
      ids,
    ])
  ).rows;
  if (!ids.length || new Set(ids).size !== known.length)
    throw new AppError(409, "page_check_changed", t("updates.reload"));
  await db.query("UPDATE page_checks SET checked_at=$3 WHERE building_id=$1 AND id=ANY($2::text[])", [
    buildingId,
    ids,
    now.toISOString(),
  ]);
}
