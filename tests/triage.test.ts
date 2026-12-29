import { checkedRecordings as checkedQuizzes } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { placeOf } from "../src/triage.ts";
import type { Facts } from "../src/triage.ts";
import { appliesTo, isYes, notAsked, stayQuestions, topicsOf } from "../src/stay.ts";
import type { Stay, StayAnswer, Topic } from "../src/stay.ts";
import type { Question } from "../src/model.ts";
import { config } from "../src/config.ts";

const topics: Topic[] = [
  {
    id: "parking",
    name: "Parking",
    words: ["parking", "garage", "cars?"],
    stay: {
      ask: "Are you, or is a visitor of yours, coming by car?",
      says: "Coming by car",
      more: { one: "One car", more: "More than one", says: "Coming with more than one car" },
    },
  },
  {
    id: "pets",
    name: "Pets",
    words: ["pets?", "dogs?"],
    stay: { ask: "Are you bringing an animal?", says: "Bringing an animal" },
  },
  {
    id: "check-in",
    name: "Check-in",
    words: ["check-?in", "door code"],
    stay: {
      ask: "Will you arrive early in the day or late in the evening?",
      says: "Arriving early or late",
      onlyAdds: true,
    },
  },
  { id: "noise", name: "Noise", words: ["quiet", "noise"] },
  { id: "deposits", name: "Deposit", words: ["deposit"] },
];
const q = (more: Partial<Question>): Question => ({
  id: "q",
  ruleId: "q",
  prompt: "P",
  options: [],
  correctOptionIds: ["a", "b"],
  quotes: ["x"],
  condition: "c",
  section: "s",
  beforeArrival: false,
  consequences: ["none"],
  ...more,
});
const rules = {
  towing: q({ topics: ["parking"], beforeArrival: true, consequences: ["towing", "money"] }),
  secondCar: q({ topics: ["parking"], beforeArrival: true, consequences: ["money"] }),
  quiet: q({ topics: ["noise"], consequences: ["losing-stay"] }),
  gym: q({ topics: [] }),
  smoking: q({ topics: [], consequences: ["money"] }),
  early: q({
    topics: ["check-in"],
    beforeArrival: true,
    consequences: ["lockout"],
    applicability: { kind: "outside-checkin", evidence: ["x"] },
  }),
  permit: q({
    topics: ["parking"],
    beforeArrival: true,
    consequences: ["money"],
    applicability: { kind: "second-car", evidence: ["x"] },
  }),
  doorCode: q({ topics: ["check-in"], everyone: true, consequences: ["lockout"] }),
  animal: q({ topics: ["pets"], beforeArrival: true, consequences: ["losing-stay"] }),
};
const right = { wrongOptionIds: [], missedOptionIds: [], unsure: false, leftOpen: false };
const wrong = { ...right, wrongOptionIds: ["c"], missedOptionIds: ["a", "b"] },
  half = { ...right, missedOptionIds: ["b"] },
  unsure = { ...right, unsure: true, missedOptionIds: ["a", "b"] };
const stay = (answers: Record<string, StayAnswer>): Stay =>
  Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { ask: "ask", says: "says", answer }]));
const where = (question: Question, result: Facts["result"], said: Stay | null = null, more: Partial<Facts> = {}) => {
  const place = placeOf({
    question,
    result,
    applies: appliesTo(question, said, topics),
    reply: null,
    brings:
      question.applicability?.kind !== "outside-checkin" &&
      topicsOf(question, topics).some(
        (id) => isYes(said?.[id]?.answer) && topics.some((t) => t.id === id && t.stay && !t.stay.onlyAdds),
      ),
    changed: false,
    ...more,
  });
  return place.place === "contact" ? place.reason : place.place;
};

test("who stands on the list of the desk: the reviewed cases, by their number", () => {
  const car = stay({ parking: "yes" }),
    none = stay({ parking: "no", pets: "no", "check-in": "no" });
  const cases: [string, string, string][] = [
    ["1 no car, wrong about towing", where(rules.towing, wrong, none), "none"],
    ["2 a car, wrong about towing", where(rules.towing, wrong, car), "arrange"],
    ["4 a car, all right, it works", where(rules.towing, right, car, { reply: "works" }), "quiet"],
    ["5 a car, all right, said nothing", where(rules.towing, right, car), "quiet"],
    [
      "only the arrival part applies, not the car",
      where(
        q({ topics: ["parking", "check-in"], beforeArrival: true }),
        right,
        stay({ parking: "no", "check-in": "yes" }),
      ),
      "none",
    ],
    ["6 half right on quiet hours", where(rules.quiet, half), "tell"],
    ["7 half right on the second car", where(rules.secondCar, half, car), "arrange"],
    ["8 half right on the gym", where(rules.gym, half), "none"],
    ["9 one right and one wrong pick", where(rules.towing, { ...wrong, missedOptionIds: ["b"] }), "arrange"],
    ["10 smoking fee", where(rules.smoking, wrong), "tell"],
    ["11 quiet hours", where(rules.quiet, wrong), "tell"],
    ["13 gym hours", where(rules.gym, wrong), "none"],
    ["14 not sure, all trip answers no", where(rules.towing, unsure, none), "none"],
    ["17 trip step skipped", where(rules.towing, wrong, null), "arrange"],
    ["17 trip step answered, but not this one", where(rules.towing, wrong, stay({ pets: "no" })), "arrange"],
    ["17 not sure yet", where(rules.towing, wrong, stay({ parking: "unsure" })), "arrange"],
    ["18 door code, arriving at a normal hour", where(rules.doorCode, wrong, none), "tell"],
    ["18 door code, arriving late", where(rules.doorCode, wrong, stay({ "check-in": "yes" })), "costly"],
    [
      "12 late check-out, arriving late",
      where(q({ topics: ["check-in"], consequences: ["money", "lockout"] }), wrong, stay({ "check-in": "yes" })),
      "tell",
    ],
    [
      "the deposit, arriving late",
      where(
        q({ topics: ["deposits", "check-in"], everyone: true, consequences: ["money"] }),
        wrong,
        stay({ "check-in": "yes" }),
      ),
      "tell",
    ],
    ["19 an animal, wrong about its papers", where(rules.animal, wrong, stay({ pets: "yes" })), "arrange"],
    ["20 no animal", where(rules.animal, wrong, none), "none"],
    ["25 early check-in, arriving at a normal hour", where(rules.early, wrong, none), "tell"],
    ["25 early check-in, arriving early", where(rules.early, wrong, stay({ "check-in": "yes" })), "arrange"],
    ["25 early check-in, trip step skipped", where(rules.early, wrong), "arrange"],
    [
      "known early check-in does not need arranging for every late guest",
      where(rules.early, right, stay({ "check-in": "yes" })),
      "none",
    ],
    ["26 second car, one car", where(rules.permit, wrong, car), "tell"],
    ["26 second car, more than one", where(rules.permit, wrong, stay({ parking: "more" })), "arrange"],
    ["26 second car, not sure yet", where(rules.permit, wrong, stay({ parking: "unsure" })), "arrange"],
    ["26 second car, no car", where(rules.permit, wrong, none), "none"],
    ["more than one car, the garage", where(rules.towing, wrong, stay({ parking: "more" })), "arrange"],
    [
      "24 read it since and says it works: that is no booking",
      where(rules.towing, wrong, car, { reply: "works" }),
      "arrange",
    ],
    ["the page has changed since", where(rules.towing, right, car, { changed: true }), "changed"],
  ];
  assert.deepEqual(
    cases.map(([name, got]) => `${name}: ${got}`),
    cases.map(([name, , want]) => `${name}: ${want}`),
  );
});

test("what a question does not say about itself is taken as important", () => {
  const silent = { ...rules.gym, consequences: undefined };
  assert.equal(where(silent, wrong), "tell");
  assert.equal(
    placeOf({ question: {}, result: wrong, applies: "maybe", reply: null, changed: false }).place,
    "contact",
  );
});

test('a "no" only switches off what means nothing without that thing', () => {
  const none = stay({ parking: "no", pets: "no", "check-in": "no" });
  assert.equal(appliesTo(rules.towing, none, topics), "no");
  assert.equal(appliesTo({ ...rules.towing, everyone: true }, none, topics), "maybe");
  assert.equal(appliesTo(q({ topics: ["parking", "check-in"] }), none, topics), "maybe");
  assert.equal(appliesTo(q({ topics: ["parking", "noise"] }), none, topics), "maybe");
  assert.equal(appliesTo(q({ topics: ["parking", "pets"] }), stay({ parking: "no", pets: "yes" }), topics), "yes");
  assert.equal(appliesTo(rules.doorCode, none, topics), "maybe");
  for (const kind of ["unknown", "always"] as const)
    assert.equal(
      appliesTo({ ...rules.permit, applicability: { kind, evidence: [] } }, stay({ parking: "yes" }), topics),
      "yes",
    );
  assert.equal(appliesTo({ ...rules.permit, everyone: true }, none, topics), "maybe");
  assert.equal(appliesTo(q({ topics: [], quotes: ["Nothing we know."], section: "" }), none, topics), "maybe");
});

test("older questions find their topic by their own words, and only topics on the page are asked about", () => {
  assert.deepEqual(
    topicsOf(q({ topics: ["other"], quotes: ["Dogs up to 15 kg are welcome."], section: "Pets" }), topics),
    ["pets"],
  );
  assert.deepEqual(
    topicsOf(
      q({
        topics: ["other"],
        quotes: ["Smoking is allowed only in the marked area behind the parking lot."],
        section: "Smoking",
      }),
      [...topics, { id: "smoking", name: "Smoking", words: ["smoking"] }],
    ),
    ["smoking"],
  );
  assert.deepEqual(
    stayQuestions(topics, "Dogs are welcome. Check-in is from 3 PM. Quiet hours start at 9.").map((topic) => topic.id),
    ["pets", "check-in"],
  );
  assert.deepEqual(
    notAsked(stay({ parking: "yes", pets: "yes" }), [rules.towing], topics).map((topic) => topic.id),
    ["pets"],
  );
});

test("the quizzes in use: every question finds its topic, so a guest without an animal is never bothered about pets", () => {
  const live = checkedQuizzes().flatMap((quiz) => quiz.questions),
    named = (condition: RegExp) =>
      live
        .filter((question) => condition.test(question.condition))
        .map((question) => topicsOf(question, config.topics)[0]);
  assert.deepEqual(
    [named(/pet/i), named(/smoke/i), named(/damaged/i)].map((ids) => [...new Set(ids)]),
    [["pets"], ["smoking"], ["deposits"]],
  );
  for (const question of live.filter((question) => /pet/i.test(question.condition)))
    assert.equal(appliesTo(question, stay({ pets: "no" }), config.topics), "no");
  assert.deepEqual(topicsOf({ quotes: ["A $250 security deposit is held on your card at check-in."] }, config.topics), [
    "deposits",
  ]);
});
