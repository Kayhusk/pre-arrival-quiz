import { recordedQuizzes, readRules } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Arrival, Attempt, Quiz } from "../src/model.ts";
import type { Stay, StayAnswer } from "../src/stay.ts";
import type { Reply } from "../src/triage.ts";
import { normalizeQuote } from "../src/quizzes.ts";
import { scoreQuiz } from "../src/scoring.ts";
import { h, questionPage, resultPage, rulesPage, start } from "../src/views.ts";
import { partAbout, partsNotTold, rulesAbout } from "../src/rules-page.ts";

import { inReadingOrder, ruleEvidence } from "../src/evidence.ts";
import { wholeRule } from "../src/whole-rule.ts";
import { config, getBuilding } from "../src/config.ts";

const live = (JSON.parse(readFileSync("fixtures/recorded-live-0.2.0.json", "utf8")) as Quiz[]).find(
  (q) => q.buildingId === "harbor-lofts",
)!;
const now = new Date("2026-12-29T17:00:00Z");
const dana = (quiz: Quiz): Arrival => ({
  id: "demo",
  buildingId: quiz.buildingId,
  guestName: "Dana <test>",
  arrivalDate: "2026-12-30",
  token: "example",
});
const say = (answers: Record<string, StayAnswer>): Stay =>
  Object.fromEntries(
    Object.entries(answers).map(([id, answer]) => [
      id,
      {
        ask: "",
        says:
          answer === "more"
            ? config.topics.find((t) => t.id === id)!.stay!.more!.says
            : config.topics.find((t) => t.id === id)!.stay!.says,
        answer,
      },
    ]),
  );
/** Everything right, except what `picks` says for a question. */
const taken = (quiz: Quiz, picks: Record<string, string[]> = {}, stay: Stay | null = null): Attempt => {
  const answers = Object.fromEntries(
    quiz.questions.map((q) => [q.id, { optionIds: picks[q.id] ?? q.correctOptionIds, unsure: false, leftOpen: false }]),
  );
  return {
    id: "demo",
    arrivalId: "demo",
    quizId: quiz.id,
    number: 1,
    revision: 1,
    answers,
    stay,
    result: scoreQuiz(quiz, answers),
    startedAt: "2026-12-29T10:00:00Z",
    submittedAt: "2026-12-29T10:01:00Z",
  };
};
const result = (
  quiz: Quiz,
  picks: Record<string, string[]> = {},
  { stay = null as Stay | null, rulesText = quiz.rulesText, replies = {} as Record<string, Reply> } = {},
) => resultPage(dana(quiz), taken(quiz, picks, stay), quiz, { rulesText }, false, now, replies);
const wrongIn = (quiz: Quiz, id: string) => {
  const q = quiz.questions.find((q) => q.id === id)!;
  return q.options.find((o) => !q.correctOptionIds.includes(o.id))!;
};
const inOrder = (page: string, texts: string[]) => {
  const at = texts.map((text) => {
    const i = page.indexOf(h(text));
    assert(i > 0, text);
    return i;
  });
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    texts.join(" < "),
  );
};
const parking = live.questions.find((q) => q.section === "Parking")!,
  smoking = live.questions.find((q) => q.ruleId === "no-smoking")!,
  doorCode = live.questions.find((q) => q.ruleId === "door-code")!;

test("the first page says what the score is, who sees what, and links to the rules", () => {
  for (const quiz of recordedQuizzes()) {
    const page = start(dana(quiz), quiz, null, now),
      line = h(normalizeQuote(getBuilding(quiz.buildingId).intro));
    assert(
      !page.includes(quiz.provenance) &&
        !/\{[a-z]+\}/.test(page) &&
        page.includes(line) &&
        page.includes("Dana &lt;test&gt;, you arrive tomorrow, Wed, Dec 30."),
    );
    assert(
      page.includes("ticking everything gets you nothing") &&
        page.includes("The score doesn&#39;t affect your booking or check-in.") &&
        page.includes(`href="/rules/${quiz.buildingId}?guest=example"`) &&
        page.includes("The manager sees how many guests knew each rule, without names."),
    );
    // The check-in line goes when the rules page no longer has it.
    assert(
      !start(dana(quiz), quiz, null, now, quiz.rulesText.replace(/\*\*[34]:00 PM\*\*/, "**5:00 PM**")).includes(line),
    );
  }
});

test('a question that takes one answer has round buttons, with "not sure" as one of them; the others never say how many are right', () => {
  const attempt = { ...taken(live), submittedAt: null, result: null, answers: {} },
    quiz = { ...live, questions: live.questions.map((q, i) => (i ? q : { ...q, pick: "one" as const })) };
  const one = questionPage(dana(live), attempt, quiz, 0),
    several = questionPage(dana(live), attempt, quiz, 1);
  assert(
    !one.includes("Pick one.") &&
      !one.includes('aria-describedby="how"') &&
      !one.includes('id="how"') &&
      one.split('type="radio" name="optionIds"').length === 6 &&
      !one.includes('type="checkbox"') &&
      !one.includes("notSure"),
  );
  assert(
    several.includes("Choose all that apply.") &&
      several.split('type="checkbox"').length === 6 &&
      several.includes('name="notSure"'),
  );
});

test("what the guest got wrong stands before what we did not ask, each with the pick and the sentence that says no to it", () => {
  const page = result(live, {
    [parking.id]: [wrongIn(live, parking.id).id],
    [smoking.id]: [wrongIn(live, smoking.id).id],
  });
  inOrder(
    page,
    [
      "What you missed</h2>",
      parking.condition,
      smoking.condition,
      "What we didn't ask",
      "Anything else?",
      "All questions and your answers",
    ].map((text) => text.replace("</h2>", "")),
  );
  for (const q of [parking, smoking]) {
    const pick = wrongIn(live, q.id),
      at = page.indexOf(h(`You picked “${pick.text}”`)),
      rule = h(wholeRule(live.rulesText, pick.quote));
    assert(
      at > 0 && page.indexOf("<blockquote", at) === page.indexOf(`<blockquote class="rule">&ldquo;${rule}`, at),
      q.id,
    );
  }
  assert(!/all set|Incorrect answer/.test(page) && page.includes("You knew 6 of 8 rules. Your score is "));
  assert(
    result(live).includes("You knew every rule we asked about.") && !result(live).includes("What you missed</h2>"),
  );
});

test("everything the guest got wrong stands above the first rule nobody asked about, and no rule stands twice", () => {
  const stay = say({ pets: "yes", parking: "yes", "check-in": "no", visitors: "no" }),
    wrong = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, [wrongIn(live, id).id]])),
    words = config.topics.find((topic) => topic.id === "parking")!.words;
  const top = (page: string) => page.slice(0, page.indexOf("What we didn")),
    quoted = (page: string) =>
      [...top(page).matchAll(/<blockquote class="rule">(.*?)<\/blockquote>/g)].map((m) => m[1]);
  const both = result(live, wrong(parking.id, smoking.id), { stay });
  inOrder(both, [
    "What you missed",
    parking.condition,
    smoking.condition,
    "Before you arrive",
    "The house rules also say:",
  ]);
  assert(top(both).lastIndexOf("You picked") < both.indexOf("The house rules also say:"));
  assert.equal(new Set(quoted(both)).size, quoted(both).length);
  // The one thing missed is about the car: it stays in that card, together with the question, and the card comes first.
  const car = result(live, wrong(parking.id), { stay });
  assert(!car.includes("What you missed"));
  inOrder(car, [
    "Before you arrive",
    "Coming by car",
    "You picked",
    "The house rules also say:",
    "Does this work for you?",
    "Bringing an animal",
  ]);
  // Whatever was missed, a guest with a car finds every parking rule.
  for (const page of [both, car, result(live, wrong(smoking.id), { stay })])
    for (const rule of rulesAbout(live.rulesText, words))
      for (const sentence of rule.split(/(?<=\.) (?=[A-Z])/)) assert(top(page).includes(h(sentence)), sentence);
});

test("the house rules on a topic: the sentences that name it, whole and word for word, nothing from elsewhere", () => {
  const words = (id: string) => config.topics.find((topic) => topic.id === id)!.words,
    [harbor, pine] = ["harbor-lofts", "pine-court"].map(readRules);
  assert.deepEqual(rulesAbout(harbor, words("pets")), [
    "Pets are not allowed, except registered service animals with documentation sent before arrival.",
  ]);
  assert.deepEqual(rulesAbout(pine, words("visitors")), [
    "Visitors may come until 9:00 PM and must sign in at the concierge desk.",
  ]);
  assert(
    rulesAbout(pine, words("parking")).some((rule) => rule.startsWith("Do not park in a resident's numbered space")),
  );
  assert(
    rulesAbout(pine, words("pets")).length === 2 &&
      !rulesAbout(pine, words("parking")).some((rule) => /smoking|shed/i.test(rule)),
  );
  assert.deepEqual(rulesAbout("# House\nNo pets here.\n## Noise\nQuiet from ten.", words("visitors")), []);
  for (const page of ["Visitors must sign in at the desk.", "# House\nVisitors must sign in at the desk."])
    assert.deepEqual(rulesAbout(page, words("visitors")), ["Visitors must sign in at the desk."]);
  assert.deepEqual(rulesAbout("# House\nWe love dogs.\n## Good to know\n- No dogs in the unit.", words("pets")), [
    "No dogs in the unit.",
  ]);
});

test("no sentence hangs in the air: it comes with the one before if it needs it", () => {
  const picks = { [doorCode.id]: [doorCode.options.find((o) => /stops working/.test(o.quote))!.id] };
  assert(
    result(live, picks).includes(
      "Your door code arrives by SMS two hours before check-in. It stops working at check-out time.",
    ),
  );
  const page =
    "# A\nWe do not hold a deposit. Instead, damage is charged. Normal wear is never charged.\n- Quiet from ten. The second ends the stay.\n- It is new.";
  assert.equal(wholeRule(page, "damage is charged"), "We do not hold a deposit. Instead, damage is charged.");
  assert.equal(wholeRule(page, "Normal wear"), "Normal wear is never charged.");
  assert.equal(wholeRule(page, "The second ends the stay."), "Quiet from ten. The second ends the stay.");
  assert.equal(wholeRule(page, "It is new"), "It is new.");
  assert.equal(wholeRule(page, "not there"), "not there");
});

test('what the guest told us about comes first, with a question whether it works; a "no" takes a topic off the page', () => {
  const picks = { [parking.id]: [wrongIn(live, parking.id).id] };
  const car = result(live, picks, { stay: say({ parking: "yes", pets: "no", visitors: "yes", "check-in": "no" }) });
  inOrder(car, ["Before you arrive", "Coming by car", "Does this work for you?", "What we didn"]);
  assert(
    car.includes('id="topic-parking"') &&
      car.includes('name="reply" value="works"') &&
      car.includes('name="reply" value="help"') &&
      !car.includes('id="topic-pets"'),
  );
  // A yes the quiz has no question for says so, and leads to the right heading.
  assert(
    car.includes('id="topic-visitors"') &&
      car.indexOf('We didn&#39;t ask you about this.</p><blockquote class="rule">&ldquo;The maximum occupancy') >
        car.indexOf('id="topic-visitors"') &&
      car.includes("Visitors are welcome between 9:00 AM and 10:00 PM. Anyone staying past 10:00 PM counts as a guest"),
  );
  const without = result(live, picks, { stay: say({ parking: "no" }) }),
    shown = without.slice(0, without.indexOf('<details class="all">'));
  assert(!shown.includes(h(parking.condition)) && without.includes("You told us this isn&#39;t about you."));
  assert(
    !result(live, picks).includes("Does this work for you?"),
    "nobody is asked who was never asked about the stay",
  );
});

test("a yes to a car, an animal or visitors shows every rule of the house on it, whatever the quiz asked, and none twice", () => {
  const words = (id: string) => config.topics.find((topic) => topic.id === id)!.words;
  // The case of a new set: its only parking question is about something else than the height.
  const only = {
    ...live,
    questions: live.questions.filter((q) => q.id === parking.id || q.section !== "Parking"),
  };
  const narrow = {
    ...only,
    questions: only.questions.map((q) =>
      q.id === parking.id
        ? {
            ...q,
            quotes: ["A car parked in the garage without a booking is towed at the owner's expense."],
            contextQuotes: [],
            options: q.options.map((o) => ({ ...o, quote: "is towed at the owner's expense" })),
          }
        : q,
    ),
  };
  for (const picks of [{}, { [parking.id]: [wrongIn(live, parking.id).id] }] as Record<string, string[]>[]) {
    const page = result(narrow, picks, { stay: say({ parking: "yes", pets: "yes", visitors: "yes" }) });
    for (const id of ["parking", "pets", "visitors"]) {
      const from = page.indexOf(`id="topic-${id}"`),
        card = page.slice(from, page.indexOf("</section>", from)),
        quotes = [...card.matchAll(/<blockquote class="rule">&ldquo;(.*?)&rdquo;/g)].map((m) => m[1]);
      for (const rule of rulesAbout(live.rulesText, words(id)))
        for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(rule))
          assert.equal(quotes.filter((quote) => quote.includes(h(segment.trim()))).length, 1, `${id}: ${segment}`);
    }
    assert(page.includes("The house rules also say:") && page.includes("Vehicles taller than 2.0 m do not fit"));
  }
  assert(!result(narrow, {}, { stay: say({ parking: "no" }) }).includes("Vehicles taller than 2.0 m do not fit"));
});

test('"works for me" says what is still to arrange, "I need help" that the desk sees it, both can be changed', () => {
  const stay = say({ parking: "yes" }),
    picks = { [parking.id]: [wrongIn(live, parking.id).id] };
  const works = result(live, picks, { stay, replies: { parking: "works" } });
  assert(
    works.includes("You said this works for you. If you still have to book or send something, reply to the message") &&
      !works.includes('value="works"') &&
      works.includes(">Change this</button>"),
  );
  // The desk may have arranged it since: the page never says that it isn't.
  assert(!works.includes("arranged"));
  assert(
    result(live, {}, { stay, replies: { parking: "help" } }).includes(
      "The front desk can see that you need help with this.",
    ),
  );
  assert(
    result(live).includes("Please write to me") &&
      result(live, {}, { replies: { "": "help" } }).includes("you&#39;d like to hear from them"),
  );
});

test("after the rules page changed: what still stands stays, an old sentence is never shown as a rule", () => {
  const picks = { [parking.id]: [wrongIn(live, parking.id).id] },
    more = result(live, picks, { rulesText: live.rulesText + "\nOne more line." });
  assert(more.includes("House rule updates"), "the added line appears as news");
  assert(more.includes("One more line."));
  assert(!more.includes("The rules on this page are still the same."));
  assert(more.includes(h(parking.condition)));
  assert(!more.includes("This rule has changed."));
  const other = result(live, picks, { rulesText: "Other rules" }),
    outside = other.replace(/<details>[^]*?<\/details>/g, "");
  assert(
    other.includes("Other rules") && !other.includes("no longer applies") && !outside.includes(h(parking.quotes[0])),
  );
});

test("the result names every part of the rules it did not ask about, and links to it", () => {
  const told = live.questions.flatMap((q) => q.quotes),
    parts = partsNotTold(live.rulesText, told),
    page = result(live),
    rules = rulesPage(live.buildingId, live.rulesText, "/");
  assert.deepEqual(
    parts.filter((p) => !p.some).map((p) => p.title),
    ["Guests and visitors", "Trash and recycling", "Amenities", "Emergencies"],
  );
  assert.deepEqual(
    parts.filter((p) => p.some).map((p) => p.title),
    ["Parking", "Smoking and pets", "Deposits and damages"],
    "only smoking was asked, not pets",
  );
  for (const part of parts) {
    assert(page.includes(`#${part.id}">${h(part.title)}</a>`));
    assert(rules.includes(` id="${part.id}">${h(part.title)}</h2>`));
  }
  // A new sentence is a rule nobody told this guest.
  assert(
    partsNotTold(live.rulesText.replace("## Parking", "- No drums at any hour.\n## Parking"), told).some(
      (p) => p.title === "Noise" && p.some,
    ),
  );
  assert.deepEqual(partsNotTold("no headings here\nonly lines", []), []);
  assert.deepEqual(
    partsNotTold("# A\nHello.\n## B\n| x | y |\n|---|---|\n| No dogs | ever |\n## C\nQuiet at ten. No drums.\n## D\n", [
      "Quiet at ten.",
    ]).map((p) => [p.title, p.some]),
    [
      ["B", false],
      ["C", true],
    ],
  );
  assert(
    result(
      live,
      {},
      { rulesText: live.rulesText + Array.from({ length: 12 }, (_, i) => `\n## Extra ${i}\nSomething.`).join("") },
    ).includes("Please read these in the house rules: 16 parts</summary>"),
  );
  assert.equal(partAbout("# Pets\nHi.\n## Rooms\nNo dogs.\n## Dogs\nNone.", ["dogs?"]), "part-3");
  assert.equal(partAbout("# A\n## Rooms\nNo dogs.", ["dogs?"]), "part-2");
  assert.equal(partAbout("# A", ["dogs?"]), "");
});

test("no words are quoted twice, and a partly right answer says at once what was missing", () => {
  for (const quiz of [live, ...recordedQuizzes()])
    for (const question of quiz.questions) {
      const quotes = ruleEvidence(question).map((q) => q.replace(/[.!?]$/, ""));
      quotes.forEach((q, i) => assert(!quotes.some((other, j) => i !== j && other.includes(q)), q));
    }
  const [first, second] = parking.correctOptionIds;
  assert(
    result(live, { [parking.id]: [first] }).includes(
      `<p class="half">${h(`Right, and there's one more: “${parking.options.find((o) => o.id === second)!.text}”`)}</p>`,
    ),
  );
});

test("what cannot come at all stands before what has to be booked under the same heading", () => {
  const quiz = structuredClone(live),
    booking = quiz.questions.find((q) => q.section === "Parking")!,
    check = quiz.generation!.checked!.find((c) => c.question.id === booking.id)!;
  const tall = { ...booking, id: "tall", ruleId: "tall", prompt: "You come in a tall van?" };
  quiz.questions.unshift(tall);
  quiz.weights.unshift(0.1);
  check.arrivalVerdict.probabilities = { ...check.arrivalVerdict.probabilities, bring: 0.1 };
  quiz.generation!.checked!.push({
    ...check,
    question: tall,
    arrivalVerdict: { ...check.arrivalVerdict, probabilities: { ...check.arrivalVerdict.probabilities, bring: 0.9 } },
  });
  const order = inReadingOrder(quiz, quiz.questions).map((q) => q.id);
  assert.equal(order.indexOf(booking.id) - order.indexOf("tall"), 1);
});
