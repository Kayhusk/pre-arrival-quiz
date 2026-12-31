import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { requestId } from "../src/idempotency.ts";
import { editorBlocks } from "../src/rules-editing.ts";
import { editorState } from "../src/managed-rules.ts";

test("the real rule forms save, retain invalid drafts, reject stale tabs and serve the same public rules", async () => {
  const store = new Store();
  await store.init();
  const app = createServer(handler(store, "http://127.0.0.1:0"));
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const address = app.address();
  assert(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port,
    id = "harbor-lofts";
  const post = (fields: Record<string, string>) =>
    fetch(base + "/manager/rules", { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
  try {
    const page = await (await fetch(base + "/manager/rules?building=" + id)).text();
    assert.match(page, /staff-rules.css/);
    assert.match(page, /House rules/);
    const state = await editorState(store, id),
      rule = editorBlocks(state.text).find((b) => b.text.includes("$18"))!;
    const fields = {
      buildingId: id,
      requestId: requestId(),
      version: state.version,
      action: "change",
      line: String(rule.line),
      text: rule.text.replace("$18", "$25"),
    };
    const saved = await post(fields);
    assert.equal(saved.status, 303);
    const location = saved.headers.get("location")!;
    assert.match(location, /saved=.+#saved$/);
    assert.match(await (await fetch(base + location)).text(), /<del>.*18/);
    assert.match(await (await fetch(base + "/raw-rules/" + id)).text(), /\$25/);
    assert.match(await (await fetch(base + "/rules/" + id)).text(), /\$25/);
    const stale = await post({ ...fields, requestId: requestId(), text: "Typed in an old tab" });
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /Typed in an old tab/);
    const current = await editorState(store, id);
    for (const text of ["", "# A new heading", "<script>alert(1)</script>", "\0"]) {
      const response = await post({ ...fields, version: current.version, requestId: requestId(), text });
      assert.equal(response.status, 400);
      assert.match((await store.rules(id)).text, /\$25/);
      assert(!(await response.text()).includes("<script>alert(1)</script>"));
    }
    const undone = await post({ buildingId: id, requestId: requestId(), version: current.version, action: "undo" });
    assert.equal(undone.status, 303);
    assert(!(await (await fetch(base + location)).text()).includes('id="saved"'));
  } finally {
    app.closeAllConnections();
    app.close();
    await store.close();
  }
});

test("an edited source database failure is visible instead of reverting to the bundled file", async () => {
  const store = new Store();
  await store.init();
  try {
    const query = store.db.query.bind(store.db);
    store.db.query = async (sql, values) => {
      if (sql.includes("FROM rule_edits")) throw new Error("Source database unavailable");
      return query(sql, values);
    };
    await assert.rejects(store.rules("harbor-lofts"), /Source database unavailable/);
  } finally {
    await store.close();
  }
});
