import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "../src/config.ts";
import type { Arrival, DeskRow } from "../src/model.ts";
import { dayInZone } from "../src/dates.ts";

test("npm start serves every desk action with address-backed rules, with and without request keys", async () => {
  mkdirSync(".test-data", { recursive: true });
  const folder = mkdtempSync(resolve(".test-data/real-server-"));
  for (const path of ["src", "public", "fixtures", "rules", "migrations", "package.json"])
    cpSync(path, resolve(folder, path), { recursive: true });
  symlinkSync(resolve("node_modules"), resolve(folder, "node_modules"), "dir");
  const settings = structuredClone(config);
  let page = readFileSync(`rules/${config.buildings[0].rulesFile}`, "utf8");
  const rules = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/markdown" });
    res.end(page);
  });
  rules.listen(0, "127.0.0.1");
  await once(rules, "listening");
  const rulesAddress = rules.address();
  assert(rulesAddress && typeof rulesAddress !== "string");
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((done) => reservation.close(() => done()));
  settings.buildings[0].rulesUrl = `http://127.0.0.1:${rulesAddress.port}/rules.md`;
  settings.rulesMemorySeconds = 1;
  writeFileSync(resolve(folder, "config.json"), JSON.stringify(settings));
  const child = spawn("npm", ["start"], {
    cwd: folder,
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      HOST: "127.0.0.1",
      PORT: String(address.port),
      DATA_DIR: resolve(folder, "data"),
      npm_config_cache: process.env.npm_config_cache,
      TEST_NOW: process.env.TEST_NOW,
      TEST_CLOCK_TICKS: "1",
      NODE_OPTIONS: process.env.TEST_NOW ? `--import=${resolve("tests/fixed-clock.ts")}` : undefined,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (part) => (output += part));
  child.stderr.on("data", (part) => (output += part));
  const exited = once(child, "exit");
  const request = (path: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, signal: AbortSignal.timeout(3000) });
  try {
    const ready = new Promise<void>((done) => {
      child.stdout.on("data", () => {
        if (output.includes("Pre-arrival quiz:")) done();
      });
    });
    let startupTimer: ReturnType<typeof setTimeout>;
    await Promise.race([
      ready,
      exited.then(() => {
        throw new Error(output);
      }),
      new Promise((_, reject) => {
        startupTimer = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 15000);
      }),
    ]).finally(() => clearTimeout(startupTimer));
    const booked = await request("/api/arrivals", {
      method: "POST",
      headers: { origin: base, "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        buildingId: config.buildings[0].id,
        guestName: "Local start",
        arrivalDate: dayInZone(config.buildings[0].timeZone, new Date()),
      }),
    });
    assert.equal(booked.status, 201, await booked.clone().text());
    const arrival: Arrival = await booked.json();
    const html = await (await request(`/desk?building=${config.buildings[0].id}`)).text();
    const form = [...html.matchAll(/<form\b[^>]*action="\/desk\/actions"[^>]*>([\s\S]*?)<\/form>/g)].find((match) =>
      match[1].includes('value="sent"'),
    );
    assert(form, html);
    const body = new URLSearchParams();
    for (const input of form[1].matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g))
      body.set(input[1], input[2]);
    body.set("state", "sent");
    const sent = await request("/desk/actions", {
      method: "POST",
      redirect: "manual",
      headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    assert.equal(sent.status, 303, await sent.text());
    const desk = await request(`/api/desk?buildingId=${config.buildings[0].id}`);
    assert.equal(desk.status, 200);
    const { arrivals } = await desk.json();
    assert(arrivals[0].actions.messageSentAt);
    const json = async (path: string, method: string, body?: unknown, keyed = false) => {
      const response = await request(path, {
        method,
        headers: {
          origin: base,
          "content-type": "application/json",
          ...(keyed ? { "idempotency-key": randomUUID() } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      assert(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
      return response.json();
    };
    const row = async (): Promise<DeskRow> =>
      (await json(`/api/desk?buildingId=${config.buildings[0].id}`, "GET")).arrivals[0];
    const deskForm = async (action: string) => {
      const page = await (await request(`/desk?building=${config.buildings[0].id}`)).text();
      const shown = [...page.matchAll(/<form\b[^>]*action="\/desk\/actions"[^>]*>([\s\S]*?)<\/form>/g)].find((match) =>
        match[1].includes(`value="${action}"`),
      );
      assert(shown, `Missing actual ${action} form`);
      const body = new URLSearchParams();
      for (const input of shown[1].matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g))
        body.set(input[1], input[2]);
      assert(body.get("requestId"));
      body.set("state", action);
      const response = await request("/desk/actions", {
        method: "POST",
        redirect: "manual",
        headers: { origin: base, "content-type": "application/x-www-form-urlencoded" },
        body,
      });
      assert.equal(response.status, 303, await response.text());
      assert.notEqual(new URL(response.headers.get("location")!, base).searchParams.get("did"), "changed");
    };
    const mark = async (action: string, keyed: boolean) => {
      const current = await row();
      await json(
        `/api/desk/${arrival.id}/actions`,
        "POST",
        {
          action,
          attemptId: current.attempt?.submittedAt ? current.attempt.id : null,
          revision: current.actions.revision,
          ...current.updates!.copy,
          messageKind: current.updates!.copy.kind,
        },
        keyed,
      );
      assert.equal((await request("/api/health")).status, 200);
    };
    for (const keyed of [false, true]) {
      await mark("sent", keyed);
      await mark("undo", keyed);
    }
    const started = await json(`/api/guest/${arrival.token}/attempts`, "POST", {});
    await json(`/api/guest/${arrival.token}/attempts/${started.attempt.id}/submit`, "POST", {
      revision: started.attempt.revision,
      confirmUnanswered: true,
    });
    await json(`/api/guest/${arrival.token}/attempts/${started.attempt.id}/replies`, "POST", {
      topic: "",
      reply: "help",
    });
    for (const action of ["sent", "arranged", "undo", "not_about", "undo"]) await deskForm(action);
    for (const keyed of [false, true]) {
      for (const action of ["sent", "arranged", "not_about", "undo"]) await mark(action, keyed);
      await json(
        `/api/guest/${arrival.token}/attempts/${started.attempt.id}/replies`,
        "POST",
        { topic: "", reply: "help" },
        keyed,
      );
      await mark("sent", keyed);
      await json(
        `/api/guest/${arrival.token}/attempts/${started.attempt.id}/replies`,
        "POST",
        { topic: "", reply: null },
        keyed,
      );
      page = page.replace(keyed ? "$25" : "$18", keyed ? "$30" : "$25");
      await new Promise((done) => setTimeout(done, 1100));
      const changed = await row();
      assert(changed.updates!.changes.some((change) => !change.suppressed));
      const change = changed.updates!.changes.find((change) => change.before && change.after)!;
      assert(change);
      for (const state of ["unchanged", "undo-unchanged", "everybody", "undo-everybody"]) {
        const html = await (await request(`/desk?building=${config.buildings[0].id}`)).text();
        const shown = [...html.matchAll(/<form\b[^>]*action="\/desk\/audience"[^>]*>([\s\S]*?)<\/form>/g)].find(
          (form) => form[1].includes(`value="${state}"`),
        );
        assert(shown, `Missing actual ${state} form`);
        const body = new URLSearchParams();
        for (const input of shown[1].matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g))
          body.set(input[1], input[2]);
        assert(body.get("requestId"));
        body.set("state", state);
        const response = await request("/desk/audience", {
          method: "POST",
          redirect: "manual",
          headers: {
            origin: base,
            "content-type": "application/x-www-form-urlencoded",
            ...(keyed ? { "idempotency-key": randomUUID() } : {}),
          },
          body,
        });
        assert.equal(response.status, 303, await response.text());
      }
      assert((await row()).updates!.changes.some((change) => !change.suppressed));
      await deskForm("sent");
      await mark("undo", keyed);
      await mark("sent", keyed);
      assert(!(await row()).updates!.changes.some((change) => !change.suppressed));
    }
  } finally {
    // Only this test's own process group, including npm's server child.
    if (child.pid && child.exitCode === null) process.kill(-child.pid, "SIGKILL");
    await exited;
    rules.closeAllConnections();
    await new Promise<void>((done) => rules.close(() => done()));
    mkdirSync(".trash", { recursive: true });
    renameSync(folder, resolve(".trash", folder.split("/").at(-1)!));
  }
});
