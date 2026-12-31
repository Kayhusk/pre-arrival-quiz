/** The manager's page where a house rule gets changed. The person there changes a price now and then and is afraid of breaking something. */
export const rulesText = {
  "nav.rules": "House rules",
  "edit.title": "House rules at {building}",
  "edit.how":
    "Guests, the front desk and the questions all use these rules. You change one rule at a time and can undo it.",
  "edit.parts": "On this page",
  "edit.last": "Last changed {time}.",
  "edit.undo.last": "Undo the last change",

  // One rule. The first button opens the field in place, the same button closes it again.
  "edit.change": "Change",
  "edit.keep": "Leave it as it is",
  "edit.rule": "The rule",
  "edit.save": "Save",
  "edit.remove": "Take this rule out",
  "edit.add": "Add a rule",
  "edit.add.keep": "Don't add one",
  "edit.new": "New rule under “{part}”",

  // Right where the change was made.
  "edit.saved": "Saved. The front desk shows who needs to know.",
  "edit.removed": "Taken out:",
  "edit.undo": "Undo",
  "edit.quiz.fits": "Guests get questions about these rules.",
  "edit.running": "The AI is writing new questions. If you change a rule now, it has to start again.",
  "edit.running.saved":
    "The AI was still writing when you saved, so its questions won't fit these rules. Please write new ones when it has stopped.",
  "edit.running.link": "See how far it is",

  // What went wrong. {text} is what the person typed.
  "edit.problem.stale":
    "Somebody else changed the rules while you had this page open, so your change wasn't saved. These are the rules now.",
  "edit.problem.typed": "You typed: “{text}”",
  "edit.problem.empty": "Please type the rule. To get rid of it, press “Take this rule out”.",
  "edit.problem.empty.new": "Please type the new rule.",
  "edit.problem.line": "That can't be saved as one rule. Please type it as plain text, in one line.",
  "edit.problem.long": "That's too long. Please make it shorter.",
  "edit.problem.version": "That version isn't there any more, so nothing changed.",
  "edit.problem.undo": "There's nothing left to undo.",
  "edit.problem.failed": "Something went wrong, so nothing was saved. Please try again.",

  // At the end of the page.
  "edit.history": "Earlier versions",
  "edit.history.what": "Bringing one back changes the whole page to how it was then. You can undo that too.",
  "edit.history.original": "The first version",
  "edit.history.then": "Then:",
  "edit.history.back": "Bring this one back",
  "edit.history.read": "Read this version",
  "edit.history.older": "Show older versions",
  "edit.history.more": "And {n} more differences",
  "edit.history.more.one": "And 1 more difference",
} as const;

type Key = keyof typeof rulesText;
/** Error code to its text. Every other code gets edit.problem.failed. */
export const rulesProblem: Record<string, Key> = {
  stale_rules: "edit.problem.stale",
  rule_empty: "edit.problem.empty",
  rule_format: "edit.problem.line",
  rule_too_long: "edit.problem.long",
  rules_too_large: "edit.problem.long",
  version_missing: "edit.problem.version",
  nothing_to_undo: "edit.problem.undo",
};
