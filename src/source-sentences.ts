import {normalizeQuote} from './quizzes.ts';

export function wholeSourceSentences(page:string) {
  const prose=normalizeQuote(page.split('\n').filter(line=>!/^\s*#{1,6}\s/.test(line)).map(line=>line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')).join('\n'));
  return [...new Intl.Segmenter('en',{granularity:'sentence'}).segment(prose)].map(s=>s.segment.trim());
}
