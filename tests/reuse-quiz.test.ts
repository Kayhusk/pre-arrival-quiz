import { test } from "node:test";
import assert from "node:assert/strict";
import { LiveStore as Store } from "./store-fixture.ts";
import { editorState, saveRules } from "../src/managed-rules.ts";
import { editorBlocks } from "../src/rules-editing.ts";
import { requestId } from "../src/idempotency.ts";
import { sourceHash } from "../src/rules.ts";
import { withdraw } from "../src/withdraw.ts";

test("Undo reuses a checked quiz for that exact page without AI work, retaining withdrawn questions and trip settings", async () => {
  for (const scenario of ["same", "withdrawn", "trip-changed"] as const) {
    const store = new Store();
    await store.init();
    try {
      const id = "harbor-lofts",
        original = await store.currentQuiz(id);
      let expected = original.id;
      if (scenario === "withdrawn")
        expected = (
          await withdraw(
            store,
            {
              buildingId: id,
              quizId: original.id,
              questionId: original.questions[0].id,
              reason: "This question needs replacing",
              acknowledge: true,
            },
            [],
            requestId(),
          )
        ).id;
      if (scenario === "trip-changed") {
        await store.db.query(
          "UPDATE quiz_versions SET definition=jsonb_set(definition,'{settingsSnapshot,topics}','[]'::jsonb) WHERE building_id=$1",
          [id],
        );
      }
      const first = await editorState(store, id),
        rule = editorBlocks(first.text).find((b) => b.text.includes("$18"))!;
      const saved = await saveRules(
        store,
        {
          buildingId: id,
          version: first.version,
          action: "change",
          line: String(rule.line),
          text: rule.text.replace("$18", "$25"),
        },
        { key: requestId(), role: "manager", path: "/manager/rules" },
      );
      const page = await store.rules(id),
        fresh = { ...original, id: "checked-new-page", rulesText: page.text, rulesHash: sourceHash(page.text) };
      await store.db.query("INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4)", [
        fresh.id,
        id,
        fresh.rulesHash,
        JSON.stringify(fresh),
      ]);
      await store.db.query("UPDATE current_quizzes SET quiz_id=$2 WHERE building_id=$1", [id, fresh.id]);
      await saveRules(
        store,
        { buildingId: id, version: saved.version, action: "undo" },
        { key: requestId(), role: "manager", path: "/manager/rules" },
      );
      assert.equal((await store.currentQuiz(id)).id, scenario === "trip-changed" ? fresh.id : expected);
      if (scenario === "withdrawn")
        assert(!(await store.currentQuiz(id)).questions.some((q) => q.id === original.questions[0].id));
      assert.equal((await store.db.query("SELECT id FROM generation_runs")).rows.length, 0);
    } finally {
      await store.close();
    }
  }
});
