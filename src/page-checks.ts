import MarkdownIt from "markdown-it";
import { pageRules, findPartners, ruleKey } from "./rule-changes.ts";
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
    parts: { key: string; place: string }[] = [];
  let place = "";
  for (const [i, token] of tokens.entries()) {
    if (token.type === "inline" && tokens[i - 1]?.type === "heading_open") {
      path.length = Number(tokens[i - 1].tag.slice(1)) - 1;
      path.push(token.content.replace(/[*_]/g, ""));
      place = path
        .slice(hasPageTitle ? 1 : 0)
        .filter(Boolean)
        .join(" / ");
      parts.push({ key: JSON.stringify(["heading", words(place || token.content)]), place });
    }
    if (token.type === "code_block" || token.type === "fence")
      parts.push({ key: JSON.stringify(["code", ruleKey(place), words(token.content)]), place });
    for (const child of token.children ?? []) {
      const address = child.attrs?.find(([name]) => name === "href" || name === "src")?.[1];
      if (address) parts.push({ key: JSON.stringify(["destination", ruleKey(place), address]), place });
    }
  }
  return parts;
}

/** Commas, emphasis and bullet order cannot change a pending check's identity. */
export function pageCheckKey(source: string) {
  const sentences = pageRules(source)
    .map((sentence) =>
      JSON.stringify([sentence.under, words(sentence.text), sentence.paragraph.map((part) => words(part.text))]),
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
  const old = pageRules(before),
    current = pageRules(after),
    places = new Set<string>();
  findPartners(old, current);
  for (const sentence of [...old, ...current]) {
    const partner = sentence.partner;
    if (!partner || partner.key !== sentence.key) continue;
    const regrouped = sentence.paragraph.some(
      (other) => other.partner && other.partner.paragraph !== partner.paragraph,
    );
    if (sentence.under !== partner.under || regrouped || signs(sentence.text) !== signs(partner.text))
      places.add(sentence.heading || partner.heading);
  }
  const was = outsideSentences(before),
    now = outsideSentences(after);
  for (const [page, other] of [
    [was, now],
    [now, was],
  ])
    for (const part of page) if (!other.some(({ key }) => key === part.key)) places.add(part.place);
  return [...places];
}

export type PageCheck = { id: string; places: string[] };

export async function rememberPageCheck(db: Queries, buildingId: string, before: string, after: string, lastSeen = "") {
  const places = unexplainedPlaces(before, after);
  if (!places.length) return;
  const id = sourceHash(JSON.stringify([buildingId, pageCheckKey(before), pageCheckKey(after), lastSeen]));
  await db.query("INSERT INTO page_checks(id,building_id,places) VALUES ($1,$2,$3) ON CONFLICT(id) DO NOTHING", [
    id,
    buildingId,
    JSON.stringify(places),
  ]);
}

export async function pendingPageChecks(db: Queries, buildingId: string): Promise<PageCheck[]> {
  return (
    await db.query<PageCheck>(
      "SELECT id,places FROM page_checks WHERE building_id=$1 AND checked_at IS NULL ORDER BY id",
      [buildingId],
    )
  ).rows;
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
