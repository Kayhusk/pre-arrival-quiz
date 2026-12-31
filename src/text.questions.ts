/**
 * The manager's page with the questions: write new ones, take one out.
 * {keep} is always questions.keep or, when guests have no questions right now, questions.keep.none.
 * {topics} and {topic} are topic names in small letters; several are joined with "or".
 * "Right", "Wrong" and "Read the house rules" stand in the other files: mgr.right, mgr.wrong, desk.rules.
 */
export const questionsText = {
  "questions.title": "Questions for guests at {building}",
  "questions.write": "Write new questions",
  "questions.how":
    "An AI writes them from the house rules, and a second AI checks them. Guests who have started keep their questions.",
  "questions.replace": "Once the checks pass, new guests get the new questions right away and you can't switch back.",
  "questions.replace.held": "If you use this set, new guests get it right away and you can't switch back.",
  "questions.now": "Guests get these {n} questions. Last changed {date}.",
  "questions.none": "There are no questions yet, so guests get the house rules.",
  "questions.old": "The house rules have changed, so new guests get the house rules instead of questions.",

  // Before the button: what the new questions will be about. {subject} is the topic's name.
  "questions.next": "New questions will try another way of asking about what most guests missed:",
  "questions.next.rule": "{subject}: {n} of {s} guests missed it.",
  "questions.pick": "Their most common wrong answer was “{option}”.",
  "questions.few.none": "Nobody has answered the new questions yet.",
  "questions.few.one": "Only 1 guest has answered these so far. New ones would rest on very little.",
  "questions.few": "Only {n} guests have answered these so far. New ones would rest on very little.",
  "questions.few.mixed": "Few guests have answered the new questions so far. New ones would rest on very little.",
  "questions.few.rules.one":
    "Only 1 guest has answered questions about these rules. New questions would rest on very little.",
  "questions.few.rules":
    "Only {n} guests have answered questions about these rules. New questions would rest on very little.",

  // While the AI writes, and afterwards.
  "questions.running":
    "The AI started writing at {time}. This can take two minutes, and you can leave this page. {keep}",
  "questions.step.rules": "Reading the house rules",
  "questions.step.write": "Writing the questions",
  "questions.step.check": "Checking the questions",
  "questions.step.done": "Done",
  "questions.ready": "The new questions are ready. Guests who start now get them.",
  "questions.keep": "Guests keep the current questions.",
  "questions.keep.none": "Guests get the house rules until there are questions.",

  // What went wrong. The page picks the text by the error's code, see questionsProblem below.
  "questions.problem.previous": "The last attempt to write questions failed. {keep}",
  "questions.problem.failed": "Something went wrong while the AI was writing. {keep} Please try again.",
  "questions.problem.time": "The AI took too long, so we stopped it. {keep} Please try again.",
  "questions.problem.few":
    "Fewer than {min} questions passed the check, so we didn't use them. {keep} Please try again.",
  "questions.problem.pulled":
    "The new questions included one you took out before, so we didn't use them. {keep} Please try again.",
  "questions.problem.changed":
    "The house rules changed or didn't load while the AI was writing, so we didn't use its questions. {keep} Please try again.",
  "questions.problem.unread":
    "We couldn't load the house rules, so no questions were written. {keep} Please try again later.",
  "questions.problem.link":
    "The link to the house rules doesn't open a page we can read, so no questions were written. {keep} Please have the link checked.",
  "questions.problem.limit": "You've used all {limit} tries for today. {keep} You can write new ones tomorrow.",
  "questions.problem.limit.all":
    "All tries for today are used up, counting every building. {keep} You can write new ones tomorrow.",
  "questions.problem.limit.unset": "New questions can't be written here yet, because no daily limit is set. {keep}",
  "questions.problem.ai": "New questions can't be written here yet. Please ask whoever set this up to connect the AI.",
  "questions.problem.stale": "The current questions changed after these were written, so these can't be used any more.",
  "questions.problem.rules":
    "The house rules changed after these questions were written, so they can't be used any more.",
  "questions.problem.unreachable":
    "We couldn't load the house rules just now, so nothing changed. {keep} Please try again in a moment.",
  "questions.problem.draft": "These questions aren't waiting any more. Below are the ones guests get now.",

  // New questions without one on a topic that must be asked.
  "questions.held": "The new questions are ready, but none of them is about {topics}. {keep}",
  "questions.held.again": "Try again",
  "questions.held.use": "Use them anyway",
  "questions.gap": "Guests aren't asked about {topics}.",

  // Taking one out. When the last question on a topic would go, the first button is questions.out.anyway, with questions.out.topic above it.
  "questions.out": "Take this question out",
  "questions.out.what": "New guests won't get this question any more. Guests who have started keep it.",
  "questions.out.topic": "This is the only question about {topic}. Without it, new guests won't be asked about that.",
  "questions.out.why": "Why are you taking it out?",
  "questions.out.yes": "Take it out",
  "questions.out.anyway": "Take it out anyway",
  "questions.out.no": "Keep it",
  "questions.out.done": "The question is out. New guests get the other {n}.",
  "questions.out.few": "Guests need at least {min} questions, so you can't take one out.",
  "questions.out.reason": "Please say why you're taking it out.",
  "questions.out.changed":
    "The questions have changed since you opened this page, so nothing was taken out. These are the current ones.",
  "questions.out.rules": "The house rules have changed, so nothing was taken out.",
  "questions.out.unread": "We can't load the house rules right now, so nothing was taken out. Please try again later.",

  // What these questions ask again because guests kept missing it. {about} is the topic in small letters.
  "questions.again": "What guests kept missing",
  "questions.again.yes": "There's a new question about {about}.",
  "questions.again.no": "There's no new question about {about} this time.",
  "questions.again.before": "{n} of {s} guests missed the old one.",
  "questions.again.missed": "{n} of {s} guests missed it.",
  "questions.again.since": "So far, {n} of {s} missed the new one.",
  "questions.again.since.none": "Nobody has answered the new one yet.",

  // The fold about the last run. Two decimals in {usd}.
  "questions.run": "How these questions were written",
  "questions.run.last": "What happened last time",
  "questions.run.time": "Started {time}, took {s} seconds. The house rules came from {address}.",
  "questions.run.counts": "The AI wrote {w} questions, {c} passed the check, and {s} are in use.",
  "questions.run.cost": "It cost about ${usd}.",
  "questions.run.cost.least": "It cost at least ${usd}.",
} as const;

type Key = keyof typeof questionsText;
/** Error code of a run, or of the press on the button, to its text. Every other code gets questions.problem.failed. */
export const questionsProblem: Record<string, Key> = {
  generation_timeout: "questions.problem.time",
  generation_expired: "questions.problem.time",
  not_enough_checked: "questions.problem.few",
  question_pulled: "questions.problem.pulled",
  rules_changed_during_generation: "questions.problem.changed",
  rules_unreachable: "questions.problem.unreachable",
  stale_quiz: "questions.problem.stale",
  rules_changed: "questions.problem.rules",
  draft_unavailable: "questions.problem.draft",
  rules_fetch_failed: "questions.problem.link",
  rules_format: "questions.problem.link",
  rules_too_large: "questions.problem.link",
  rules_encoding: "questions.problem.link",
  rules_relative_path: "questions.problem.link",
  generation_limit: "questions.problem.limit",
  hosted_generation_limit: "questions.problem.limit.all",
  hosted_limit_required: "questions.problem.limit.unset",
  recorded_mode: "questions.problem.ai",
  generation_busy: "questions.running",
};
/** Error code after "Take it out" to its text. */
export const questionsOutProblem: Record<string, Key> = {
  reason_required: "questions.out.reason",
  too_few_questions: "questions.out.few",
  rules_changed: "questions.out.rules",
  rules_unavailable: "questions.out.unread",
  stale_quiz: "questions.out.changed",
  question_missing: "questions.out.changed",
  topic_required: "questions.out.changed",
};
