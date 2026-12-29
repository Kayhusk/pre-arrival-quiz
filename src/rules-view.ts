import {getBuilding} from './config.ts';
import {t} from './text.ts';
import {renderRules} from './rules-page.ts';
import {readAt} from './dates.ts';
import {h, layout} from './view-common.ts';
export function rulesPage(buildingId: string, source: string, back: string, cachedAt: string|null=null) {
  return layout(getBuilding(buildingId).name,`<p><a class="rules-link" href="${h(back)}">Back to your page</a></p>${cachedAt?`<p class="notice">${h(t('rules.unread', { date: readAt(cachedAt, getBuilding(buildingId).timeZone) }))}</p>`:''}<article class="house-rules">${renderRules(source)}</article><p><a class="rules-link" href="${h(back)}">Back to your page</a></p>`);
}
