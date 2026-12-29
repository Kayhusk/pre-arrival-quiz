import { test } from "node:test";
import assert from "node:assert/strict";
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
