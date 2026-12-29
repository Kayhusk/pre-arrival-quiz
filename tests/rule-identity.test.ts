import { recordedQuizzes } from "./store-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assignRuleIds } from "../src/rule-identity.ts";

import type { Question } from "../src/model.ts";

const page = "Alpha rule. Beta rule. Gamma rule.";
function question(id: string, quotes: string[], ruleId = id): Question {
  return {
    id,
    ruleId,
    prompt: id,
    options: ["a", "b", "c", "d"].map((id, i) => ({ id, text: id, quote: quotes[i % quotes.length] })),
    correctOptionIds: quotes.map((_, i) => String.fromCharCode(97 + i)),
    quotes,
    condition: "When you arrive",
    section: "Arrival",
    beforeArrival: true,
  };
}
test("rule identity follows the words a right answer rests on, strongest evidence used once, and never a name alone", () => {
  const old = recordedQuizzes()[0];
  old.rulesText = page;
  old.questions = [question("writer-old", ["Alpha rule.", "Beta rule."], "stable-old")];
  const snapshot = JSON.stringify(old);
  const assigned = assignRuleIds(
    [
      question("weak", ["Alpha rule."]),
      question("strong", ["Alpha rule.", "Beta rule."]),
      question("writer-old", ["Gamma rule."]),
    ],
    page,
    [old],
  );
  assert.equal(assigned[1].ruleId, "stable-old");
  assert.notEqual(assigned[0].ruleId, "stable-old");
  assert.notEqual(assigned[2].ruleId, "stable-old");
  assert.equal(new Set(assigned.map((q) => q.ruleId)).size, 3);
  assert.notEqual(assignRuleIds([question("writer-old", ["Gamma rule."])], page, [old])[0].ruleId, "stable-old");
  assert.equal(JSON.stringify(old), snapshot, "earlier versions stay immutable");
});
test("a renamed writer label still groups the same actual house rule", () => {
  const old = recordedQuizzes()[0],
    gym = old.questions.find((q) => q.id === "gym")!;
  const next = { ...gym, id: "fitness-access-hours", ruleId: "fitness-access-hours" };
  assert.equal(assignRuleIds([next], old.rulesText, [old])[0].ruleId, gym.ruleId);
});
