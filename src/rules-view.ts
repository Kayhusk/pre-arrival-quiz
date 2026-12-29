import { getBuilding } from "./config.ts";
import { t } from "./text.ts";
import { renderRules } from "./rules-page.ts";
import { readAt } from "./dates.ts";
import { h, layout } from "./view-common.ts";

/** The house rules as they stand on the page. `back`: the guest's own page, if somebody came from there. */
export function rulesPage(buildingId: string, source: string, back: string | null, cachedAt: string | null = null) {
  const b = getBuilding(buildingId),
    link = back ? `<p><a class="rules-link" href="${h(back)}">${h(t("rules.back"))}</a></p>` : "";
  return layout(
    b.name,
    `${link}${cachedAt ? `<p class="notice">${h(t("rules.unread", { date: readAt(cachedAt, b.timeZone) }))}</p>` : ""}<article class="house-rules">${renderRules(source)}</article>`,
  );
}
