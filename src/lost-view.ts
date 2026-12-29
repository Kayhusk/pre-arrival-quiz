import { AppError } from './config.ts';
import { t } from './text.ts';
import { h, layout } from './view-common.ts';

type Lost = 'link' | 'page' | 'old' | 'busy';
/** A page for whoever ends up nowhere. It never leads back to the address that just failed, and it is decided by the code, not by the words of the error. */
export function lostPage(error: unknown, path: string) {
  const code = error instanceof AppError ? error.code : '', status = error instanceof AppError ? error.status : 500;
  const guest = /^\/guest\/[^/]+/.exec(path)?.[0];
  const kind: Lost = code === 'link_not_found' ? 'link' : status >= 500 ? 'busy' : guest ? 'old' : 'page';
  // An unknown attempt under a link that works: the link itself still knows where to go on.
  const go = { link: ['/', 'lost.home'], page: ['/', 'lost.home'], old: [guest ?? '/', 'lost.old.go'], busy: [guest ?? (/^\/(desk|manager)/.exec(path)?.[0] ?? '/'), 'lost.busy.go'] } as const;
  const [href, label] = go[kind];
  return layout(t(`lost.${kind}.title`), `<h1>${h(t(`lost.${kind}.title`))}</h1><p>${h(t(`lost.${kind}.text`))}</p>${kind === 'link' ? '' : `<a class="button main" href="${h(href)}">${h(t(label))}</a>`}`);
}
