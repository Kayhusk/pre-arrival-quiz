import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";
import { protectedHandler } from "../src/hosted.ts";
import { AppError } from "../src/config.ts";
import { logTo } from "../src/run-log.ts";
import { cameFrom, routeOf } from "../src/request-log.ts";

const origin = "http://127.0.0.1:0";
async function asked(
  serve: (store: Store) => RequestListener,
  ask: (base: string, store: Store) => Promise<Response>,
  change: (store: Store) => void = () => {},
) {
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
  await store.init();
  change(store);
  const server = createServer(serve(store)),
    lines: string[] = [],
    back = logTo((line) => lines.push(line));
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const response = await ask(`http://127.0.0.1:${address.port}`, store);
    await response.text();
    return { status: response.status, lines: lines.map((line) => JSON.parse(line)), raw: lines.join("\n") };
  } finally {
    back();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
}
const app = (store: Store) => handler(store, origin);
const locked = (store: Store) =>
  protectedHandler(async () => store, origin, { desk: "d".repeat(24) }, { staffPagesNeedCode: true });
const form = (fields: Record<string, string>) => ({
  method: "POST",
  redirect: "manual" as const,
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
});

test("a page that breaks says in the log which one, what the visitor got, why and where, and nothing about the guest", async () => {
  const { status, lines, raw } = await asked(
    app,
    (base) => fetch(`${base}/guest/tok3nOfZebulon?q=2`),
    (store) => {
      store.arrival = async () => {
        throw Object.assign(new TypeError("Zebulon's row at postgres://user:secret@db, src/zebulon.ts:12"), {
          code: "53300",
        });
      };
    },
  );
  assert.equal(status, 500);
  assert.equal(lines.length, 1);
  const [{ step, route, answered, ok, code, cause, ms, at }] = lines;
  assert.deepEqual(
    [step, route, answered, ok, code, cause],
    ["request", "GET /guest/:id", 500, false, "53300", "TypeError"],
  );
  assert.equal(typeof ms, "number");
  assert.match(at, /^src\/http-guest\.ts:\d+$/);
  assert(!/Zebulon|zebulon|tok3n|secret|postgres:/.test(raw), raw);
});

test("the app's own refusals are logged with their code, also where a page explains them", async () => {
  const broken = await asked(
    app,
    (base) => fetch(`${base}/api/desk?buildingId=harbor-lofts`),
    (store) => {
      store.desk = async () => {
        throw new AppError(503, "rules_unavailable", "Not now.");
      };
    },
  );
  assert.deepEqual(
    broken.lines.map(({ route, answered, code }) => [route, answered, code]),
    [["GET /api/desk", 503, "rules_unavailable"]],
  );
  const pulled = await asked(app, (base) =>
    fetch(
      `${base}/manager/remove`,
      form({ buildingId: "harbor-lofts", quizId: "old", questionId: "x", requestId: randomUUID() }),
    ),
  );
  assert(pulled.status >= 400);
  assert.equal(pulled.lines.length, 1);
  assert.deepEqual([pulled.lines[0].route, pulled.lines[0].answered], ["POST /manager/remove", pulled.status]);
  assert.equal(typeof pulled.lines[0].code, "string");
});

test("a form refused at the door writes one line, although nobody gets as far as the app", async () => {
  const { status, lines } = await asked(locked, (base) =>
    fetch(`${base}/desk/actions`, { method: "POST", headers: { origin: "https://elsewhere.example" } }),
  );
  assert.equal(status, 403);
  assert.deepEqual(
    lines.map(({ route, answered }) => [route, answered]),
    [["POST /desk/actions", 403]],
  );
});

test("a guest link that no longer opens is a line; scanners and people who still have to sign in are not", async () => {
  const dead = await asked(app, (base) => fetch(`${base}/guest/gone`));
  assert.deepEqual(
    dead.lines.map(({ route, answered, code }) => [route, answered, code]),
    [["GET /guest/:id", 404, "link_not_found"]],
  );
  assert.deepEqual((await asked(app, (base) => fetch(`${base}/wp-login.php`))).lines, []);
  assert.deepEqual((await asked(locked, (base) => fetch(`${base}/desk`))).lines, []);
  assert.deepEqual((await asked(locked, (base) => fetch(`${base}/`))).lines, []);
});

test("a guest who can't start because the questions are paused gets a friendly page, and the log still says why", async () => {
  const { status, lines, raw } = await asked(app, async (base, store) => {
    const { token } = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Zebulon",
      arrivalDate: "2026-12-30",
    });
    const page = store.source;
    store.source = (id) => page(id) + "\n\nNo candles in any unit.\n";
    return fetch(`${base}/guest/${token}`);
  });
  assert.equal(status, 200);
  assert.deepEqual(
    lines.map(({ route, answered, code }) => [route, answered, code]),
    [["GET /guest/:id", 200, "rules_changed"]],
  );
  assert(!raw.includes("Zebulon"));
});

test("only words of our own addresses and files reach the log", () => {
  assert.equal(routeOf("POST", "/api/guest/abc/attempts/def/submit"), "POST /api/guest/:id/attempts/:id/submit");
  assert.equal(routeOf("GET", "/"), "GET /");
  assert.equal(routeOf("GET", "/desk?building=pine-court"), "GET /desk");
  assert.equal(routeOf("GET", "//guest/abc?code=1234"), "GET //guest/:id");
  assert.equal(routeOf("DELETE everything", "/desk"), "? /desk");
  assert.equal(cameFrom(new Error("see src/maria.gonzalez.ts:305")), undefined);
  assert.equal(cameFrom("thrown text"), undefined);
});
