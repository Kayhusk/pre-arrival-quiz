import { config } from './config.ts';

// Which drawing in public/subjects.svg belongs to a rule. Works for any rules page:
// the rule's own words decide, then its heading, and "house" is the neutral answer.
export type RuleText = { quotes: string[]; section?: string };
const lists = Object.entries((config as unknown as { subjects: Record<string, string[]> }).subjects)
  .map(([name, words]) => ({ name, pattern: new RegExp(`\\b(${words.join('|')})\\b`, 'i') }));

export function subjectFor({ quotes, section = '' }: RuleText): string {
  for (const text of [quotes.join(' '), section]) {
    const found = lists.find(list => list.pattern.test(text));
    if (found) return found.name;
  }
  return 'house';
}
export const subjectImage = (rule: RuleText, size: number) =>
  `<img class="subject" src="/subjects.svg#${subjectFor(rule)}" alt="" width="${size}" height="${size}">`;
