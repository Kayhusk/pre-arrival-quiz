import type { Building } from './config.ts';
import { normalizeQuote } from './quizzes.ts';
import { t } from './text.ts';

export const h = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
export const clean = (value: string) => h(normalizeQuote(value));
export const hidden = (name: string, value: unknown) => `<input type="hidden" name="${h(name)}" value="${h(value)}">`;
export const quote = (value: string) => `<blockquote class="rule">&ldquo;${clean(value)}&rdquo;</blockquote>`;
export const root = (token: string, id: string) => `/guest/${encodeURIComponent(token)}/attempts/${encodeURIComponent(id)}`;

export function layout(title: string, content: string, page: 'guest' | 'directory' | 'booking' = 'guest') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${h(title)}</title><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/style.css">${page === 'guest' ? '' : '<link rel="stylesheet" href="/home.css">'}<script src="/app.js" defer></script></head><body><main class="${page}">${content}<footer class="foot">${h(t('demo.note'))}</footer></main></body></html>`;
}

export function houseArt(b: Building) {
  return `<img class="scene" src="/${h(b.art || 'street.svg')}" width="480" height="188" alt="">`;
}

export function staffLinks(b: Building) {
  return `<a href="/desk?building=${h(b.id)}" aria-label="Front desk at ${h(b.name)}">Front desk</a>
    <a href="/manager?building=${h(b.id)}" aria-label="Manager at ${h(b.name)}">Manager</a>`;
}

export function sentenceStart(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
