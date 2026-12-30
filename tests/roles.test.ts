import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { localOpen, requiredRole, roleCode } from "../src/roles.ts";
import { demoArrival } from "../src/demo-date.ts";

test("only local loopback with neither variable defined is open", () => {
  const local = "http://127.0.0.1:8813";
  assert(localOpen(local, {}));
  assert(!localOpen(local, { desk: "" }));
  assert(!localOpen("https://demo.example", {}));
  assert(!localOpen("http://0.0.0.0:8813", {}));
  const desk = randomUUID(),
    manager = randomUUID();
  assert.equal(roleCode({ desk, manager }, "desk"), desk);
  assert.equal(roleCode({ desk, manager: desk + " " }, "manager"), "");
  assert.equal(roleCode({ desk, manager: desk + " " }, "desk"), "");
  assert.equal(roleCode({ desk }, "manager"), "");
});
test("booking, staff and generation have a role on both HTML and API paths", () => {
  for (const path of [
    "/api/desk",
    "/api/desk/id/actions",
    "/desk/actions",
    "/desk/audience",
    "/desk/page-checks",
    "/arrivals",
    "/api/arrivals",
    "/buildings/pine-court",
  ])
    assert.equal(requiredRole(path), "desk");
  for (const path of [
    "/api/manager",
    "/manager",
    "/manager/quizzes",
    "/manager/remove",
    "/api/buildings/pine-court/quizzes",
  ])
    assert.equal(requiredRole(path), "manager");
  for (const path of ["/", "/api/guest/own", "/guest/own", "/raw-rules/pine-court", "/rules/pine-court", "/try"])
    assert.equal(requiredRole(path), "public");
  assert.equal(requiredRole("/api/something-new"), "unknown");
});
test("sample dates follow local midnight while real arrival dates and tokens stay put", () => {
  const arrival = {
    id: "sample",
    token: "sample",
    buildingId: "harbor-lofts",
    guestName: "Guest",
    arrivalDate: "2026-12-31",
  };
  const now = new Date("2027-01-10T16:00:00Z");
  assert.equal(demoArrival(arrival, now), arrival);
  assert.equal(demoArrival({ ...arrival, demoDays: 1 }, now).arrivalDate, "2027-01-11");
  assert.equal(demoArrival({ ...arrival, demoDays: 0 }, now).arrivalDate, "2027-01-10");
});
