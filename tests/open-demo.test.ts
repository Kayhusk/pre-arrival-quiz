import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { protectedHandler } from "../src/hosted.ts";
import { config } from "../src/config.ts";
import { editorState } from "../src/managed-rules.ts";
import { editorBlocks } from "../src/rules-editing.ts";
import { requestId } from "../src/idempotency.ts";

test("the open demo needs no code but every staff write needs its exact origin; one setting restores the door", async () => {
  assert.equal(config.staffPagesNeedCode, false);
  const store = new Store();
  await store.init();
  const origin = "https://demo.example",
    codes = { desk: "test-desk-code-for-the-closed-mode", manager: "test-manager-code-for-the-closed-mode" };
  const app = createServer(protectedHandler(async () => store, origin, codes));
  const closed = createServer(protectedHandler(async () => store, origin, codes, { staffPagesNeedCode: true }));
  app.listen(0, "127.0.0.1");
  closed.listen(0, "127.0.0.1");
  await Promise.all([once(app, "listening"), once(closed, "listening")]);
  const address = app.address(),
    other = closed.address();
  assert(address && typeof address !== "string" && other && typeof other !== "string");
  const base = "http://127.0.0.1:" + address.port,
    locked = "http://127.0.0.1:" + other.port;
  try {
    for (const path of ["/desk", "/manager", "/manager/rules"]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      const page = await response.text();
      assert.match(page, /Demo staff pages are open/);
      assert(!page.includes('name="code"'));
      assert.equal((await fetch(locked + path)).status, 401);
    }
    assert.match(await (await fetch(base + "/")).text(), /open on purpose/);
    const state = await editorState(store, "harbor-lofts"),
      rule = editorBlocks(state.text).find((b) => b.text.includes("$18"))!;
    const body = new URLSearchParams({
      buildingId: "harbor-lofts",
      requestId: requestId(),
      version: state.version,
      action: "change",
      line: String(rule.line),
      text: rule.text.replace("$18", "$25"),
    });
    for (const from of [undefined, "null", "https://another.example"]) {
      const response = await fetch(base + "/manager/rules", {
        method: "POST",
        body,
        headers: from ? { origin: from } : {},
        redirect: "manual",
      });
      assert.equal(response.status, 403);
      assert.equal((await store.rules("harbor-lofts")).text, state.text);
    }
    const accepted = await fetch(base + "/manager/rules", {
      method: "POST",
      body,
      headers: { origin },
      redirect: "manual",
    });
    assert.equal(accepted.status, 303);
    assert.match((await store.rules("harbor-lofts")).text, /\$25/);
  } finally {
    for (const server of [app, closed]) {
      server.closeAllConnections();
      server.close();
    }
    await store.close();
  }
});
