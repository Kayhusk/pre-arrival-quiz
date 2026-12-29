import {getBuilding} from './config.ts';
import {arrivalDay} from './dates.ts';
import type {Arrival,Attempt,Quiz,DeskRow} from './model.ts';
import type { Issue } from './model.ts';
import { ruleEvidence } from './evidence.ts';

export type MessageFacts = {
  hello: string; /** "tomorrow, Wed, Dec 30" */ arriving: string; past: boolean; /** The address of the house rules. */ rules: string;
  /** What this guest may have to settle first, or everything else they didn't know. */ settle: boolean; issues: Issue[];
  /** Sent without one answer. */ blank: boolean; /** Is this sentence still on the rules page? */ stands: (sentence: string) => boolean;
};
type Topic = { heading: string; quotes: string[]; everyone: boolean };

/** One heading per topic, and no sentence twice: not within a topic, and not in the next one either. */
function topics(issues: Issue[], stands: MessageFacts['stands']): Topic[] {
  const out: Topic[] = [], said = new Set<string>();
  for (const { question, result } of issues) {
    const quotes = ruleEvidence(question, result).filter(q => stands(q) && !said.has(q));
    if (!quotes.length) continue;
    quotes.forEach(q => said.add(q));
    const same = out.find(topic => topic.heading === question.condition);
    if (same) { same.quotes.push(...quotes); same.everyone &&= !!question.everyone; }
    else out.push({ heading: question.condition, quotes, everyone: !!question.everyone });
  }
  return out;
}
const written = (list: Topic[]) => list.map(topic => `${topic.heading}:\n${topic.quotes.map(q => `"${q}"`).join('\n')}`);

/** The ready message for a guest who has sent the quiz. Only what the page says now goes out; '' if nothing of it is left. */
export function guestMessage({ hello, arriving, past, rules, settle, issues, blank, stands }: MessageFacts): string {
  const list = topics(issues.filter(i => !i.knew), stands);
  if (blank) {
    // Nobody reads eight rules in a message. What every guest has to do stands in full, the rest is a question.
    const plans = list.filter(topic => !topic.everyone).map(topic => `- ${topic.heading.replace(/^if (.)/i, (_, first: string) => first.toUpperCase())}`);
    return [`${hello} You sent the quiz without answers, so please read the house rules${past ? '' : ` before you arrive ${arriving}`}: ${rules}`,
      ...(settle ? written(list.filter(topic => topic.everyone)) : []),
      settle && plans.length ? `Is one of these true for you? Then please reply here${past ? '' : ', so we can sort it out before you come'}:\n${plans.join('\n')}` : 'Questions? Just reply here.'].join('\n\n');
  }
  if (!list.length) return '';
  const opening = !settle ? 'Good to know for your stay' : past ? 'About your stay' : `Before you arrive ${arriving}`;
  const closing = !settle ? '' : list.every(topic => topic.everyone) ? 'Questions? Just reply here.' : past ? 'Please reply here and we will sort it out.' : 'Please reply here and we will sort it out before you come.';
  return [`${hello} ${opening}:`, ...written(list), `We didn't ask about everything. All the house rules: ${rules}`, closing].filter(Boolean).join('\n\n');
}

export function deskMessage({arrival,attempt,quiz,state,issues,settleIssues,quizPaused,date,stands}:{arrival:Arrival;attempt:Attempt|null;quiz:Quiz|null;state:DeskRow['state'];issues:Issue[];settleIssues:Issue[];quizPaused:boolean;date:string;stands:(text:string)=>boolean}) {
  const buildingId=arrival.buildingId,building=getBuilding(buildingId);
      const arriving = arrivalDay(arrival.arrivalDate, date), past = arrival.arrivalDate < date, hello = `Hi ${arrival.guestName}, this is ${building.desk} at ${building.name}.`;
      let message = '';
      if (state === 'none') {
        message = past ? `${hello} Please read the house rules: /rules/${buildingId}` : arrival.arrivalDate === date || !quiz || (quizPaused && !attempt) ? `${hello} Before you arrive, please read the house rules: /rules/${buildingId}` : `${hello} Here are ${quiz.questions.length} short questions about the house, so we can sort things out before you arrive ${arriving}: /guest/${arrival.token}`;
      } else if (issues.length) {
        message = guestMessage({ hello, arriving, past, rules: `/rules/${buildingId}`, settle: state === 'settle', issues: state === 'settle' ? settleIssues : issues, blank: attempt!.result!.questions.every(q => q.leftOpen), stands });
      }
  return message;
}
