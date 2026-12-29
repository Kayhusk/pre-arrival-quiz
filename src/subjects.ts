import { config } from './config.ts';

// Which drawing in public/subjects.svg belongs to a rule. Works for any rules page:
// the rule's own words decide, then its heading, and "house" is the neutral answer.
export type RuleText = { quotes: string[]; section?: string };
const lists=config.topics.map(topic=>({...topic,pattern:new RegExp(topic.words.join('|'),'i')}));

export function subjectFor({ quotes, section = '' }: RuleText): string {
  for (const text of [quotes.join(' '), section]) {
    const found = lists.find(list => list.pattern.test(text));
    if (found) return found.drawing;
  }
  return 'house';
}
/** The rule's topic in words, the same one the drawing shows. */
export const subjectName = (rule: RuleText) => {
  return config.topics.find(topic=>topic.drawing===subjectFor(rule))?.name??rule.section??'House rules';
};
export const subjectImage = (rule: RuleText, size: number) =>
  `<img class="subject" src="/subjects.svg#${subjectFor(rule)}" alt="" width="${size}" height="${size}">`;
