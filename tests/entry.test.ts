import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handler } from "../src/http.ts";
import { Store, readRules } from "./store-fixture.ts";
import { config } from "../src/config.ts";
import { h, home, registration } from "../src/views.ts";

test("a guest gets only a fresh sample, staff have separate doors", () => {
  const page = home();
  assert(!page.includes("guestName") && !page.includes("/buildings/"));
  assert.equal(page.match(/action="\/try"/g)?.length, config.buildings.length);
  for (const b of config.buildings) {
    assert(page.includes(`src="/${h(b.art || "street.svg")}"`));
    assert(page.includes(`name="buildingId" value="${b.id}"`));
  }
  for (const role of ["desk", "manager"]) assert(page.includes(`href="/${role}"`));
  assert(!page.includes("without a code"));
  assert(home(true).includes("without a code"));
  assert(home(false, true).includes('role="alert"'));
});
for (const b of config.buildings) {
  test(`${b.id} booking stays with the desk`, () => {
    const page = registration(b.id);
    assert(page.includes('href="/"') && page.includes("/desk?building="));
    assert(!page.includes("/manager"));
    assert(page.includes(`name="buildingId" value="${b.id}"`));
    assert.match(page, /name="guestName"[^>]* required/);
    assert.match(page, /name="arrivalDate"[^>]* required/);
    assert.match(page, /name="requestId"/);
    assert.match(registration(b.id, new Date(), "date"), /aria-invalid="true"/);
  });
}

test("the home page offers the rules instead of a paused quiz for that building only", async () => {
  const store = new Store();
  await store.init();
  const server = createServer(handler(store, "http://127.0.0.1:0"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const at = server.address();
    assert(at && typeof at !== "string");
    const get = async () => (await fetch(`http://127.0.0.1:${at.port}/`)).text();
    const section = (html: string, id: string) => html.split(`<h2 id="name-${id}">`)[1].split("</section>")[0];
    const building = "harbor-lofts";
    assert.match(section(await get(), building), /Try it as a guest/);
    store.source = (id) => (id === building ? readRules(id).replace("$18 per night", "$25 per night") : readRules(id));
    const page = await get(),
      harbor = section(page, building);
    assert.doesNotMatch(harbor, /Try it as a guest|action="\/try"/);
    assert.match(harbor, /The house rules changed, and there are no new questions yet\./);
    assert.match(harbor, /href="\/rules\/harbor-lofts"[^>]*>Read the house rules/);
    assert.match(section(page, "pine-court"), /Try it as a guest/);
    store.source = readRules;
    assert.match(section(await get(), building), /Try it as a guest/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});
