import { recordedQuizzes, readRules } from "./store-fixture.ts";
import { test } from "node:test";
import { ruleNames } from "../src/generation-names.ts";
import type { CheckedCandidate } from "../src/generation-types.ts";
import type { AskedAgain, Learned } from "../src/learning.ts";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { knownRules, matchRules, rulesForWriter, rulesFromQuizzes, saveRules } from "../src/rule-registry.ts";
import type { KnownRule } from "../src/rule-registry.ts";
import { sameRule } from "../src/rule-identity.ts";

import type { Question } from "../src/model.ts";

const page = readRules("harbor-lofts");
/** A question whose right answers rest on these words from the page. */
function ask(name: string, right: string[], section = "Parking", topics = ["parking"]): Question {
  return {
    id: name,
    ruleId: name,
    prompt: name,
    condition: "If you come by car",
    section,
    topics,
    beforeArrival: true,
    quotes: [],
    correctOptionIds: right.map((_, i) => "abcd"[i]),
    options: ["a", "b", "c", "d"].map((id, i) => ({
      id,
      text: right[i] ?? `wrong ${id}`,
      quote: right[i] ?? "Street parking is metered",
    })),
  };
}
const known = (questions: Question[], text = page): KnownRule[] =>
  rulesFromQuizzes([{ ...recordedQuizzes()[0], rulesText: text, questions }]);
const four = () => [
  ask("booking", ["must be booked in advance"]),
  ask("height", ["Vehicles taller than **2.0 m** do not fit"]),
  ask("street", ["metered from 8:00 AM to 8:00 PM"]),
  ask("towing", ["without a booking is towed"]),
];

test("four rules under Parking keep their ids, however the writer names or orders them", () => {
  const rules = known(four()),
    renamed = four()
      .reverse()
      .map((q, i) => ({ ...q, id: `n${i}`, ruleId: `name-${i}` }));
  assert.deepEqual(
    matchRules(renamed, page, rules).questions.map((q) => q.ruleId),
    ["towing", "street", "height", "booking"],
  );
  // Names swapped on purpose: the words on the page win over the writer.
  const swapped = four();
  [swapped[0].ruleId, swapped[1].ruleId] = ["height", "booking"];
  const { questions, matches } = matchRules(swapped, page, rules);
  assert.deepEqual(
    questions.map((q) => q.ruleId),
    ["booking", "height", "street", "towing"],
  );
  assert.deepEqual(matches[0], { id: "booking", how: "known", claimed: "height" });
});

test("two rules in one sentence stay two, also when the writer gives one the name of the other", () => {
  const booking = ask("booking", ["must be booked in advance"]),
    price = ask("price", ["costs **$18 per night**"]);
  assert.equal(sameRule(booking, price, page), false);
  assert.equal(sameRule(booking, ask("book-first", ["A spot must be booked in advance"]), page), true);
  assert.deepEqual(matchRules([price], page, known([booking])).matches[0], {
    id: "price",
    how: "new",
    claimed: "price",
  });
  assert.deepEqual(
    matchRules([booking, price], page, known([price, booking])).questions.map((q) => q.ruleId),
    ["booking", "price"],
  );
  const misnamed = matchRules([{ ...price, ruleId: "booking" }], page, known([booking])).matches[0];
  assert.equal(misnamed.how, "new");
  assert.notEqual(misnamed.id, "booking");
});

test("a name alone proves nothing", () => {
  const rules = known([ask("booking", ["must be booked in advance"])]);
  const { matches, questions } = matchRules(
    [ask("booking", ["Vehicles taller than **2.0 m** do not fit"])],
    page,
    rules,
  );
  assert.equal(matches[0].how, "new");
  assert.notEqual(questions[0].ruleId, "booking");
});

test("a removed rule never hands its id to a neighbour, whatever the writer calls it", () => {
  const rules = known([ask("garage-booking", ["must be booked in advance"])]),
    without = page
      .split("\n")
      .filter((line) => !line.includes("booked in advance"))
      .join("\n");
  assert.notEqual(without, page);
  const height = matchRules([ask("garage-booking", ["Vehicles taller than **2.0 m** do not fit"])], without, rules);
  assert.equal(height.matches[0].how, "new");
  assert.notEqual(height.questions[0].ruleId, "garage-booking");
});

test("an edited sentence keeps its rule only when nothing else could be meant", () => {
  const late = ask("late-check-out", ["costs **$40 per hour**"], "Check-in and check-out", ["check-in"]),
    rules = known([late, ...four()]);
  const edited = page.replace("$40 per hour", "$50 per hour"),
    now = (name: string) => ask(name, ["costs **$50 per hour**"], "Check-in and check-out", ["check-in"]);
  assert.deepEqual(matchRules([now("staying-longer")], edited, rules).matches[0], {
    id: "late-check-out",
    how: "moved",
    claimed: "staying-longer",
  });
  // Two of the four parking rules are gone and one new sentence came: nobody can say which one it was.
  const rebuilt = page
    .replace(/- Vehicles taller.*\n/, "")
    .replace(/- A car parked in the garage.*\n/, "- Trailers are not allowed in the garage.\n");
  assert.equal(
    matchRules([ask("trailers", ["Trailers are not allowed in the garage"])], rebuilt, rules).matches[0].how,
    "new",
  );
  // While the old sentence still stands on the page, heading and topic prove nothing.
  assert.equal(
    matchRules(
      [ask("trailers", ["Trailers are not allowed in the garage"])],
      page + "\n## Parking\n- Trailers are not allowed in the garage.\n",
      rules,
    ).matches[0].how,
    "new",
  );
});

test("ids are written when a quiz goes live, start from stored quizzes, and a removed rule keeps its id for ever", async () => {
  const db = new PGlite();
  await db.exec(
    `CREATE TABLE building_rules (building_id text NOT NULL,id text NOT NULL,meaning text NOT NULL,section text NOT NULL,topics jsonb NOT NULL,evidence jsonb NOT NULL,applicability jsonb NOT NULL,retired boolean NOT NULL DEFAULT false,PRIMARY KEY (building_id,id))`,
  );
  const rows = async () =>
    Object.fromEntries(
      (
        await db.query<{ id: string; retired: boolean }>(
          "SELECT id,retired FROM building_rules WHERE building_id=$1 ORDER BY id",
          ["h"],
        )
      ).rows.map((r) => [r.id, r.retired]),
    );
  try {
    const earlier = [{ ...recordedQuizzes()[0], rulesText: page, questions: four() }];
    let rules = await knownRules(db, "h", earlier);
    assert.equal(rules.length, 4);
    assert.deepEqual(await rows(), {}, "reading writes nothing");
    const price = ask("price", ["costs **$18 per night**"]),
      first = matchRules([four()[0], price], page, rules);
    await saveRules(db, "h", first.questions, page, first.matches, rules);
    assert.deepEqual(await rows(), { booking: false, height: false, price: false, street: false, towing: false });
    assert(
      rulesForWriter(await knownRules(db, "h", []), page).some(
        (r) => r.rule === "price" && r.sentences[0].includes("$18 per night") && r.still_on_page,
      ),
    );
    // Towing leaves the page. A new rule with the same name gets another id.
    const without = page.replace(
      /- A car parked in the garage.*\n/,
      "- Bicycles left in the garage are towed after two days.\n",
    );
    rules = await knownRules(db, "h", []);
    assert.equal(rulesForWriter(rules, without).find((r) => r.rule === "towing")!.still_on_page, false);
    const second = matchRules([four()[0]], without, rules);
    await saveRules(db, "h", second.questions, without, second.matches, rules);
    assert.equal((await rows()).towing, true);
    rules = await knownRules(db, "h", []);
    const third = matchRules([ask("towing", ["Bicycles left in the garage are towed"])], without, rules);
    assert.deepEqual(third.matches[0], { id: "towing-2", how: "new", claimed: "towing" });
    // The old sentence comes back: the same rule again.
    assert.equal(matchRules([four()[3]], page, rules).questions[0].ruleId, "towing");
    await saveRules(db, "h", third.questions, without, third.matches, rules);
    await assert.rejects(saveRules(db, "h", third.questions, without, third.matches, rules), {
      code: "rules_moved_on",
    });
  } finally {
    await db.close();
  }
});

test("a second try that finds no place gives the old number back to the question that is asked", async () => {
  const old = ask("booking", ["must be booked in advance"]),
    rules = known([old]),
    asked = ask("booking", ["A spot must be booked in advance"]),
    other = ask("height", ["Vehicles taller than **2.0 m** do not fit"]);
  const checked = [other, asked].map((question, i) => ({
    question: { ...question, id: `q${i}` },
  })) as unknown as CheckedCandidate[];
  const names = ruleNames(
    page,
    rules,
    [{ ruleId: "booking" }] as unknown as Learned[],
    [{ ruleId: "booking", from: null, tests: (q: Question) => q.id === "q0" }] as unknown as AskedAgain[],
    async () => 1,
  );
  await names.find(checked, new AbortController().signal);
  assert.deepEqual(
    names.assign(checked).questions.map((q) => q.ruleId),
    ["booking", "booking-2"],
  );
  names.release(["booking"]);
  assert.deepEqual(names.retested(), []);
  assert.deepEqual(
    names.assign(checked).questions.map((q) => q.ruleId),
    ["height", "booking"],
  );
});
