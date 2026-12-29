/** The manager's list of the rules guests miss. "Missed" means a wrong answer, only part of it, not sure, or left open. The page with the questions has text.questions.ts. */
export const managerText = {
  "mgr.title": "Most missed rules at {building}",
  "mgr.taken": "{t} of {a} guests answered the questions",
  "mgr.taken.one": "1 of 1 guest answered the questions",
  "mgr.sample": "Includes 1 sample guest.",
  "mgr.samples": "Includes {n} sample guests.",
  "mgr.older.one": "1 answer is left out because the rule changed.",
  "mgr.older": "{n} answers are left out because the rules changed.",
  "mgr.few": "Wait until {n} guests have answered before you change a house rule.",
  "mgr.empty": "Nobody has answered yet.",
  "mgr.changed":
    "The house rules have changed, and nobody has answered since. The list starts again with the next guest.",
  "mgr.write": "Write new questions with AI",

  // After the share: "40% missed it (2 of 5 guests)".
  "mgr.each": "missed it ({n} of {s} guests)",
  "mgr.each.one": "missed it (1 of 1 guest)",
  "mgr.split.wrong": "{w} picked a wrong answer",
  "mgr.split.incomplete": "{n} knew part of it",
  "mgr.split.unsure.one": "1 wasn't sure",
  "mgr.split.unsure": "{u} weren't sure",
  "mgr.split.open": "{o} left it open",
  "mgr.part.one": "1 guest missed this part.",
  "mgr.part": "{n} guests missed this part.",
  "mgr.pick": "Most common wrong answer: “{option}”",
  "mgr.flag":
    "Most guests missed this. If the question is unclear, take it out. If it's clear, explain the rule better in the house rules.",
  "mgr.small": "Few guests so far",
  "mgr.before": "Before the house rules changed, {n} of {s} missed it.",
  "mgr.again": "{n} of {s} missed the new question. With the old one it was {b} of {bs}.",
  "mgr.again.still":
    "Guests miss this however we ask. Explain it better in the house rules and in the booking message.",
  "mgr.again.better": "Fewer guests miss the new question, so the old one may have been unclear.",

  "mgr.known": "Everyone got these right ({x})",
  "mgr.known.count": "All {s} guests",
  "mgr.known.one": "1 guest",
  "mgr.choices": "What guests picked",
  "mgr.versions": "What guests picked ({n} questions)",
  "mgr.details": "{label} for {prompt}",
  "mgr.right": "Right",
  "mgr.wrong": "Wrong",
  "mgr.picked": "{n} of {s}",
  "mgr.unsure": "Not sure",
  "mgr.open": "Left open",
} as const;
