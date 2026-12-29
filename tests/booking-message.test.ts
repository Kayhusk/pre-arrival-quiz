import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { h } from "../src/view-common.ts";

test("booking copies exactly the desk invitation, with the quiz link also for whoever arrives today", async () => {
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
  await store.init();
  const origin = "http://127.0.0.1:0";
  const app = createServer(handler(store, origin));
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  try {
    const addr = app.address();
    assert(addr && typeof addr !== "string");
    const buildingId = "pine-court";
    for (const arrivalDate of ["2026-12-29", "2026-12-30"]) {
      const guest = await store.createArrival({ buildingId, guestName: "Dana Reed", arrivalDate });
      const response: Response = await fetch("http://127.0.0.1:" + addr.port + "/desk/links/" + guest.token);
      assert.equal(response.status, 200);
      const html = await response.text();
      const field = html.match(/<textarea[^>]+>([\s\S]*?)<\/textarea>/)?.[1];
      const row = (await store.desk(buildingId)).find((r) => r.arrival.id === guest.id)!;
      const path = "/guest/" + guest.token;
      assert(row.message.includes(path));
      assert.equal(field, h(row.message.replace(path, origin + path)));
      assert(!html.includes("on today") && !html.includes("on tomorrow"));
    }
  } finally {
    app.closeAllConnections();
    app.close();
    await store.close();
  }
});
