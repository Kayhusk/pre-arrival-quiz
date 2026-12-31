import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "./store-fixture.ts";
import { editorState, saveRules } from "../src/managed-rules.ts";
import { editorBlocks } from "../src/rules-editing.ts";
import { requestId } from "../src/idempotency.ts";
import { RuleSource } from "../src/rule-source.ts";
import { sourceHash } from "../src/rules.ts";
import { GenerationStore } from "../src/generation-store.ts";

test("saved rules keep every revision, reject old tabs and reach all source readers", async () => {
  const store = new Store();
  await store.init();
  try {
    const id = "harbor-lofts",
      original = await store.rules(id);
    const first = await editorState(store, id);
    assert.equal(sourceHash(first.text), original.hash);
    const rule = editorBlocks(first.text).find((b) => b.kind === "rule" && b.text.includes("$18"))!;
    assert(rule);
    const save = (
      version: string,
      action: string,
      line = rule.line,
      text = rule.text,
      restoreVersion = "",
      key = requestId(),
    ) =>
      saveRules(
        store,
        { buildingId: id, version, action, line: String(line), text, restoreVersion },
        { key, role: "manager", path: "/manager/rules" },
      );
    const noChange = await save(first.version, "change");
    assert.equal(noChange.version, first.version);
    assert.equal((await editorState(store, id)).history?.length, 0);
    const key = requestId(),
      data = rule.text.replace("$18", "$25");
    const changed = await save(first.version, "change", rule.line, data, "", key);
    assert.deepEqual(await save(first.version, "change", rule.line, data, "", key), changed);
    assert.match((await store.rules(id)).text, /\$25/);
    const live = new RuleSource(store.db, "https://demo.example");
    assert.equal((await live.recent(id)).hash, (await store.rules(id)).hash);
    assert.equal((await live.refresh(id)).hash, (await store.rules(id)).hash);
    await assert.rejects(save(first.version, "change"), { code: "stale_rules" });
    const undo = await save(changed.version, "undo");
    assert.equal((await store.rules(id)).text, first.text);
    assert.notEqual(undo.version, first.version);
    await assert.rejects(save(changed.version, "remove"), { code: "stale_rules" });
    const history = await editorState(store, id);
    assert.equal(history.history?.length, 3);
    assert(history.history?.some((v) => v.original && v.text === first.text));
    const restore = await save(undo.version, "restore", 0, "", changed.version);
    assert.notEqual(restore.version, changed.version);
    assert.match((await store.rules(id)).text, /\$25/);
    assert.equal((await store.db.query("SELECT hash FROM rule_pages WHERE building_id=$1", [id])).rows.length, 2);
    await assert.rejects(save(restore.version, "restore", 0, "", "missing"), { code: "version_missing" });
  } finally {
    await store.close();
  }
});

test("two first saves cannot overwrite each other and every older version remains restorable", async () => {
  const store = new Store();
  await store.init();
  try {
    const id = "harbor-lofts",
      first = await editorState(store, id),
      rule = editorBlocks(first.text).find((b) => b.text.includes("$18"))!;
    const change = (version: string, text: string) =>
      saveRules(
        store,
        { buildingId: id, version, action: "change", line: String(rule.line), text },
        { key: requestId(), role: "manager", path: "/manager/rules" },
      );
    const results = await Promise.allSettled([
      change(first.version, rule.text.replace("18", "25")),
      change(first.version, rule.text.replace("18", "30")),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected" && r.reason.code === "stale_rules").length, 1);
    let current = await editorState(store, id);
    for (let price = 40; price < 65; price++) {
      await change(current.version, rule.text.replace("18", String(price)));
      current = await editorState(store, id);
    }
    const versions = [];
    assert(
      current.history?.some((v) => v.original),
      "The original stays on the first page after many saves.",
    );
    let page = current;
    for (;;) {
      versions.push(...(page.history ?? []));
      if (!page.historyBefore) break;
      page = await editorState(store, id, page.historyBefore);
    }
    assert.equal(versions.length, 27);
    assert.equal(new Set(versions.map((v) => v.version)).size, 27);
    const original = versions.find((v) => v.original)!;
    assert.equal(original.text, first.text);
    await saveRules(
      store,
      { buildingId: id, version: current.version, action: "restore", restoreVersion: original.version },
      { key: requestId(), role: "manager", path: "/manager/rules" },
    );
    assert.equal((await store.rules(id)).text, first.text);
  } finally {
    await store.close();
  }
});

test("a quiz cannot be published for an older saved version even if the source cache still matches", async () => {
  const store = new Store();
  await store.init();
  try {
    const id = "harbor-lofts",
      quiz = await store.currentQuiz(id),
      first = await editorState(store, id);
    const jobs = new GenerationStore(store.db, store.now),
      run = await jobs.reserve(id);
    await store.db.query(
      "INSERT INTO rule_sources(building_id,source_url,rules_text,rules_hash) VALUES ($1,$2,$3,$4)",
      [id, "https://demo.example/rules", quiz.rulesText, quiz.rulesHash],
    );
    const rule = editorBlocks(first.text).find((b) => b.text.includes("$18"))!;
    await saveRules(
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
    await assert.rejects(jobs.finish(run, {}, { ...quiz, id: "new-checked-quiz" }), { code: "rules_changed" });
    assert.equal((await store.currentQuiz(id)).id, quiz.id);
  } finally {
    await store.close();
  }
});
