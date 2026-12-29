import { staffText } from './text.staff.ts';
// Stable names from the design handoff. Source rules and user input are escaped by views.ts.
export const text = {
  ...staffText,
  'guest.start.title': 'Before you come to',
  'guest.start.what': '{n} short questions about the house, so {desk} can sort things out with you before you arrive.',
  'guest.start.unsure': 'Not sure about one? Say so. That helps just as much.',
  'guest.start.who': '{desk} sees your answers.', 'guest.start.button': 'Start',
  'guest.start.resume': 'Go on with your answers', 'guest.q.progress': 'Question {k} of {n}',
  'guest.q.how': "Choose all that apply.",
  'guest.q.unsure': "I'm not sure", 'guest.q.next': 'Next', 'guest.q.back': 'Back',
  'guest.q.send': 'Send my answers', 'guest.q.sendnote': "You can review your answers after sending, but you can’t change them.",
  'guest.open.title.one': 'One question is still open', 'guest.open.title.many': '{m} questions are still open',
  'guest.open.text': "You can skip questions. {desk} will see what you skipped.",
  'guest.open.answer': 'Go to the question', 'guest.open.send': 'Send my answers',
  'guest.done.title': 'Thanks, {name}. {desk} has your answers.',
  'guest.done.allright': "You got every answer right.",
  'guest.done.before': 'Before you arrive', 'guest.done.know': 'Good to know for your stay',
  'guest.done.right': 'Answers you got right ({r})',
  'guest.done.reopen': 'Open this link again to read your answers.',
  'guest.changed': 'Your answers are saved. The house rules have changed since you started. Please read the current ones.',
  'guest.opt.right.picked': 'Right, you picked it', 'guest.opt.right.missed': 'The right answer',
  'guest.opt.right.multiple': 'Correct option', 'guest.opt.wrong.picked': "Incorrect selection",
  'guest.q.clears': 'Your other picks won’t count.',
  'guest.done.details': 'See the answer choices',
  'guest.done.skipped': 'Left unanswered',
  'guest.done.unsure': 'You weren’t sure',
  'guest.done.correct': 'Answered correctly',
  'guest.done.review': 'Incorrect answer',
  'guest.done.incomplete': 'Partly correct',
  'guest.done.contact': 'If any of these apply, contact {desk} before you arrive.',
  'guest.done.rules': 'Read all the house rules',
  'guest.done.current': 'Read current rules',
  'demo.note': 'PoC local demo. All guests are made up.',
  'privacy': '{desk} can see your answers and saved score. Wrong picks lower the score. This won’t affect your booking or check-in. The manager sees results grouped by rule.',
} as const;
export function t(key: keyof typeof text, values: Record<string, string | number> = {}) {
  return text[key].replace(/\{([^}]+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}
