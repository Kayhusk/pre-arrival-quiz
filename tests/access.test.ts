import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { signedIn, sessionCookie } from "../src/access.ts";
import { checkedSettings, config } from "../src/config.ts";
import { protectedHandler } from "../src/hosted.ts";
import { Store } from "./store-fixture.ts";

const origin = "https://demo.example";
const sample = randomUUID();
const basic = (password: string) => ({ authorization: "Basic " + Buffer.from("demo:" + password).toString("base64") });
const post = (values: Record<string, string>, from = origin) => ({
  method: "POST",
  body: new URLSearchParams(values),
  headers: { origin: from },
  redirect: "manual" as const,
});

const manager = randomUUID();
async function serve(store: Store, code: string = sample, other = manager) {
  let loads = 0;
  const server = createServer(
    protectedHandler(
      async () => {
        loads++;
        return store;
      },
      origin,
      { desk: code, manager: other },
      { staffPagesNeedCode: true },
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  return {
    get: (path: string, init?: RequestInit) => fetch("http://127.0.0.1:" + addr.port + path, init),
    loads: () => loads,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("signed access expires on the server and is bound to the origin and current code", () => {
  const now = 1000,
    ttl = config.demoAccess.sessionDays * 86400;
  const header = sessionCookie(sample, origin, now);
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=" + ttl])
    assert(header.split("; ").includes(flag));
  assert(!header.includes(sample) && !/domain=/i.test(header));
  const value = header.split(";")[0];
  assert(value.startsWith("__Host-"));
  assert(signedIn("other=x; " + value, sample, origin, now + ttl - 1));
  assert(!signedIn(value, sample, origin, now + ttl));
  assert(!signedIn(value, randomUUID(), origin, now));
  assert(!signedIn(value, sample, "https://other.example", now));
  assert(!signedIn(value + "; " + value, sample, origin, now));
  assert(!signedIn(value.slice(0, -1) + (value.endsWith("A") ? "B" : "A"), sample, origin, now));
  assert(!signedIn(value.replace(String(now + ttl), String(now + ttl - 1)), sample, origin, now));
  for (const key of Object.keys(config.demoAccess)) {
    assert.throws(() => checkedSettings({ ...config, demoAccess: { ...config.demoAccess, [key]: 0 } }), /demo access/);
  }
});

test("hosted deep links use an empty one-field door, then resume by GET, with no browser challenge", async () => {
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
  await store.init();
  const { token } = await store.createArrival({
    buildingId: "pine-court",
    guestName: "Sample guest",
    arrivalDate: "2026-12-30",
  });
  const guest = "/guest/" + token,
    path = "/desk?building=pine-court";
  const app = await serve(store);
  try {
    for (const url of [path, "/manager", "/buildings/pine-court"]) {
      const page = await app.get(url);
      assert.equal(page.status, 401);
      assert(!page.headers.has("www-authenticate") && !page.headers.has("set-cookie"));
      const html = await page.text();
      assert(
        html.includes('name="code"') &&
          !html.includes(token) &&
          !html.includes(sample) &&
          !html.includes("Sample guest"),
      );
    }
    for (const url of ["/door.css", "/fonts/dm-sans.woff2", "/fonts/source-serif-4-normal.woff2"]) {
      assert.equal((await app.get(url)).status, 200);
    }
    assert.equal(app.loads(), 0);
    const wrong = await app.get(path, post({ code: "not-the-code" }));
    assert.equal(wrong.status, 303);
    assert.equal(wrong.headers.get("location"), path + "&access=wrong");
    assert(!wrong.headers.has("set-cookie"));
    const retry = await app.get(wrong.headers.get("location")!);
    assert.match(await retry.text(), /That isn&#39;t the code for the front desk/);
    const pass = await app.get(path + "&access=wrong", post({ code: "  " + sample + "  " }));
    assert.equal(pass.status, 303);
    assert.equal(pass.headers.get("location"), path);
    assert.equal(app.loads(), 0);
    const cookie = pass.headers.get("set-cookie")!.split(";")[0];
    assert(!cookie.includes(sample));
    for (const url of [path, guest, "/api/health", "/app.js"]) {
      const page = await app.get(url, { headers: { cookie } });
      assert.equal(page.status, 200);
      if (url === guest) assert((await page.text()).includes("Sample guest"));
    }
    assert.equal(app.loads(), 4);
    assert.equal((await app.get("/api/manager", { headers: { cookie } })).status, 401);
    assert.match(await (await app.get("/manager", { headers: { cookie } })).text(), /signs you out as front desk/);
    const second = await app.get("/manager", post({ code: manager }));
    const switched = second.headers.get("set-cookie")!.split(";")[0];
    assert.equal(switched.split("=")[0], cookie.split("=")[0]);
    assert.equal((await app.get("/api/desk", { headers: { cookie: switched } })).status, 401);
    assert.equal((await app.get("/manager", { headers: { cookie: switched } })).status, 200);
    assert.equal((await app.get("/api/manager", { headers: basic(sample) })).status, 401);
    assert.equal((await app.get("/api/desk", { headers: basic(manager) })).status, 401);
    assert.equal((await app.get("/api/desk?buildingId=harbor-lofts", { headers: basic(sample) })).status, 200);
    assert.equal((await app.get("/sign-out", post({}, "https://outside.example"))).status, 403);
    const out = await app.get("/sign-out", post({}));
    assert.equal(out.status, 303);
    assert.match(out.headers.get("set-cookie")!, /Max-Age=0/);
    for (const path of ["/api/arrivals", "/api/buildings/pine-court/quizzes", "/manager/remove", "/desk/actions"]) {
      assert.equal((await app.get(path, { method: "POST", headers: { origin }, body: "{}" })).status, 401);
    }
    const api = await app.get("/api/manager?buildingId=harbor-lofts", { headers: basic(manager) });
    assert.equal(api.status, 200);
    assert(!api.headers.has("set-cookie"));
    assert.equal((await app.get(guest)).status, 200);
  } finally {
    app.close();
    await store.close();
  }
});

test("a missing or short code or a foreign form never loads the quiz", async () => {
  const store = new Store();
  const closed = await serve(store, ""),
    app = await serve(store);
  const short = await serve(store, "   " + sample.slice(0, config.demoAccess.minimumLength - 1) + "\n");
  try {
    for (const url of ["/desk", "/api/desk", "/arrivals"]) {
      assert.equal((await closed.get(url, { headers: basic(sample) })).status, 401);
    }
    assert.equal((await closed.get("/desk", post({ code: sample }))).status, 401);
    assert.equal(closed.loads(), 0);
    const response = await short.get("/desk", post({ code: sample.slice(0, config.demoAccess.minimumLength - 1) }));
    assert.equal(response.status, 401);
    assert(!response.headers.has("set-cookie"));
    assert.equal(short.loads(), 0);
    assert.equal((await app.get("/desk", post({ code: sample }, "https://outside.example"))).status, 403);
    assert.equal((await app.get("/desk", post({ code: "a".repeat(config.bodyLimitBytes) }))).status, 413);
    for (const path of ["//outside.example", "/sub/..//outside.example", "/%2foutside.example"]) {
      const response = await app.get(path, post({ code: sample }));
      assert.equal(response.status, 400);
      assert(!response.headers.has("location"));
    }
    const expired = await app.get("/desk/actions", post({ index: "1" }));
    assert.equal(expired.status, 303);
    assert.equal(expired.headers.get("location"), "/desk?access=expired");
    assert.match(await (await app.get("/desk?access=expired")).text(), /your last click wasn&#39;t saved/);
    assert.equal(app.loads(), 0);
  } finally {
    short.close();
    app.close();
    closed.close();
    await store.close();
  }
});

test("wrong entries wait independently and stale browser Basic credentials cannot hide or override the form", async () => {
  const store = new Store();
  await store.init();
  const exact = sample.slice(0, config.demoAccess.minimumLength);
  const app = await serve(store, " " + exact + "\n");
  const stale = basic("old-browser-password");
  try {
    const stalePage = await app.get("/desk", { headers: stale });
    assert.equal(stalePage.status, 401);
    assert(!stalePage.headers.has("www-authenticate"));
    assert.match(await stalePage.text(), /name="code"/);
    const start = performance.now();
    let completed = 0;
    const wrong = Promise.all(
      Array.from({ length: 6 }, async () => {
        const response = await app.get("/desk", post({ code: "wrong" }));
        completed++;
        assert(performance.now() - start >= config.demoAccess.failureDelayMs - 1);
        assert.equal(response.headers.get("location"), "/desk?access=wrong");
        assert(!response.headers.has("set-cookie"));
      }),
    );
    const login = post({ code: exact });
    const pass = await app.get("/desk", { ...login, headers: { ...login.headers, ...stale } });
    assert.equal(pass.status, 303);
    assert.equal(pass.headers.get("location"), "/desk");
    assert.equal(completed, 0);
    const cookie = pass.headers.get("set-cookie")!.split(";")[0];
    await wrong;
    assert.equal(app.loads(), 0);
    assert.equal((await app.get("/api/health", { headers: { cookie, ...stale } })).status, 200);
    assert.equal((await app.get("/raw-rules/pine-court", { headers: basic(exact) })).status, 200);
    const wrongForm = post({ code: "wrong" });
    const refused = await app.get("/desk", { ...wrongForm, headers: { ...wrongForm.headers, ...basic(exact) } });
    assert.equal(refused.headers.get("location"), "/desk?access=wrong");
    assert(!refused.headers.has("set-cookie"));
  } finally {
    app.close();
    await store.close();
  }
});

test("equal codes close both roles, independent of request host", async () => {
  const store = new Store(),
    service = await serve(store, sample, sample);
  try {
    for (const path of ["/desk", "/manager", "/api/manager", "/api/desk"]) {
      const result = await service.get(path, { headers: basic(sample) });
      assert.equal(result.status, 401);
      assert.doesNotMatch(await result.text(), /<form/);
    }
    assert.equal(service.loads(), 0);
  } finally {
    service.close();
    await store.close();
  }
});
