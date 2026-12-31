import { recordedQuizzes } from "./store-fixture.ts";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { Store } from "./store-fixture.ts";
import { handler } from "../src/http.ts";

import { protectedHandler } from "../src/hosted.ts";
import { seedDemo } from "../src/demo.ts";
import { config, checkedSettings } from "../src/config.ts";
import { dayInZone } from "../src/dates.ts";

async function app(accessCode?: string, now = "2026-12-29T17:00:00Z") {
  const store = new Store("memory://", undefined, () => new Date(now));
  await store.init();
  const server = createServer((req, res) => {
    // Vercel documents request.body as a lazy getter; native streams must work without accessing it.
    Object.defineProperty(req, "body", {
      get() {
        throw new Error("The optional helper was accessed.");
      },
    });
    const origin = "http://127.0.0.1:" + req.socket.localPort;
    const serve =
      accessCode === undefined
        ? handler(store, origin)
        : protectedHandler(async () => store, origin, { desk: accessCode }, { staffPagesNeedCode: true });
    return serve(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return {
    store,
    base: `http://127.0.0.1:${address.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
    },
  };
}
const json = (value: unknown, method = "POST") => ({
  method,
  headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
  body: JSON.stringify(value),
});
const form = (data: URLSearchParams) => ({
  method: "POST",
  redirect: "manual" as const,
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: data,
});

test("an unauthenticated staff request never initializes the database", async () => {
  let loads = 0;
  const server = createServer(
    protectedHandler(
      async () => {
        loads++;
        throw new Error("Database must stay asleep.");
      },
      "https://demo.example",
      { desk: "unit-test-code-for-demo-only" },
      { staffPagesNeedCode: true },
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  try {
    for (const path of ["/desk", "/manager", "/api/desk", "/desk/audience", "/desk/page-checks"])
      assert.equal((await fetch(`http://127.0.0.1:${address.port}${path}`)).status, 401);
    assert.equal(loads, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("public pages, files and API retain origin checks and noindex", async () => {
  assert.throws(() => checkedSettings({ ...config, hostedDailyQuizLimit: undefined }), /daily quiz limit/);
  assert.throws(() => checkedSettings({ ...config, hostedDailyQuizLimit: 0 }), /daily quiz limit/);
  const store = new Store("memory://", undefined, () => new Date("2026-12-29T17:00:00Z"));
  await store.init();
  let loads = 0;
  const server = createServer(
    protectedHandler(
      async () => {
        loads++;
        return store;
      },
      "http://127.0.0.1:0",
      {},
      { staffPagesNeedCode: true },
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const path of ["/", "/style.css", "/api/health", "/robots.txt"]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
      assert(!response.headers.has("www-authenticate"));
    }
    assert.equal(loads, 4);
    assert((await (await fetch(base + "/robots.txt")).text()).includes("Disallow: /"));
    const foreign = await fetch(base + "/api/arrivals", {
      ...json({ buildingId: "pine-court", guestName: "Wrong origin", arrivalDate: "2026-12-30" }),
      headers: { "content-type": "application/json", origin: "https://outside.example" },
    });
    assert.equal(foreign.status, 403);
    assert.equal((await store.manager("pine-court")).totalArrivals, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test("a raw backslash path answers 400 and leaves the app serving", async () => {
  const instance = await app();
  try {
    const address = new URL(instance.base);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request({ hostname: address.hostname, port: address.port, path: "/\\" }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 400);
    assert.equal((await fetch(instance.base + "/api/health")).status, 200);
  } finally {
    await instance.close();
  }
});

test("one demo command fills both desks and repeats without duplicate guests or changed actions", async () => {
  const instance = await app();
  try {
    const clock = new Date("2026-12-29T17:00:00Z");
    assert.deepEqual(await seedDemo(instance.base, "", clock), { created: 9, skipped: 0 });
    const before = await instance.store.desk("pine-court");
    assert(before.some((r) => r.state === "none"));
    assert(before.some((r) => r.actions.settledAt));
    const desk = await (await fetch(instance.base + "/desk?building=pine-court")).text();
    assert(desk.includes("Lena Moss"));
    assert.deepEqual(await seedDemo(instance.base, "", clock), { created: 0, skipped: 9 });
    assert.deepEqual(await instance.store.desk("pine-court"), before);
  } finally {
    await instance.close();
  }
});

test("desk code protects bookings and the desk, while guest and rules pages stay open", async () => {
  const instance = await app("test-code-local-only");
  try {
    for (const path of ["/", "/style.css", "/api/health", "/rules/pine-court"])
      assert.equal((await fetch(instance.base + path)).status, 200);
    for (const path of ["/desk", "/api/desk?buildingId=harbor-lofts", "/buildings/pine-court"]) {
      const refused = await fetch(instance.base + path);
      assert.equal(refused.status, 401);
      assert(!refused.headers.has("www-authenticate"));
      const allowed = await fetch(instance.base + path, {
        headers: { authorization: "Basic " + Buffer.from("demo:test-code-local-only").toString("base64") },
      });
      assert.equal(allowed.status, 200, path);
    }
    assert.equal(
      (
        await fetch(
          instance.base + "/api/arrivals",
          json({ buildingId: "pine-court", guestName: "Unauthenticated", arrivalDate: "2026-12-30" }),
        )
      ).status,
      401,
    );
    assert.equal((await instance.store.manager("pine-court")).totalArrivals, 0);
  } finally {
    await instance.close();
  }
  const closed = await app("");
  try {
    assert.equal((await fetch(closed.base + "/desk")).status, 401);
  } finally {
    await closed.close();
  }
});

test("malformed paths cannot kill the server; stale forms stay linked to their own saved attempt", async () => {
  const instance = await app();
  try {
    assert.equal((await fetch(instance.base + "//")).status, 400);
    const health = await fetch(instance.base + "/api/health");
    assert.equal(health.status, 200);
    assert.equal(((await health.json()) as { database: string }).database, "pglite");
    const arrival = await instance.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Back button",
      arrivalDate: "2026-12-30",
    });
    const attempt = await instance.store.start(arrival.token),
      path = `/guest/${arrival.token}/attempts/${attempt.id}`;
    const data = new URLSearchParams({ questionId: "gym", index: "0", revision: "0", go: "next" });
    assert.equal((await fetch(instance.base + path + "/answer", form(data))).status, 303);
    const same = await fetch(instance.base + path + "/answer", form(data));
    assert.equal(same.status, 303);
    const changed = new URLSearchParams(data);
    changed.set("optionIds", "c");
    const stale = await fetch(instance.base + path + "/answer", form(changed));
    assert.equal(stale.status, 303);
    assert.equal(stale.headers.get("location"), path + "?q=0&note=elsewhere");
    const savedQuestion = await (await fetch(instance.base + stale.headers.get("location"))).text();
    assert(savedQuestion.includes("You changed this in another window. What you see here is what&#39;s saved."));
    assert(savedQuestion.includes("Question 1 of 8"));
    const saved = await instance.store.attempt(arrival.token, attempt.id);
    const oldCheck = await fetch(
      instance.base + path + "/submit",
      form(new URLSearchParams({ revision: "0", confirmUnanswered: "1" })),
    );
    assert.equal(oldCheck.status, 303);
    assert.equal(oldCheck.headers.get("location"), path + "/check?note=elsewhere");
    assert.equal((await instance.store.attempt(arrival.token, attempt.id)).submittedAt, null);
    const refreshedCheck = await (await fetch(instance.base + oldCheck.headers.get("location"))).text();
    assert(
      refreshedCheck.includes(
        "You changed your answers in another window, and those are saved. Check them before you send.",
      ),
    );
    assert(refreshedCheck.includes(`name="revision" value="${saved.revision}"`));
    await instance.store.submit(arrival.token, attempt.id, saved.revision, true);
    const locked = await fetch(instance.base + path + "/answer", form(data));
    assert.equal(locked.status, 303);
    assert.equal(locked.headers.get("location"), path + "?note=late");
    const explanation = await (await fetch(instance.base + path + "?note=late")).text();
    assert(
      explanation.includes(
        "Your answers were already sent, so your last change wasn&#39;t saved. This is what the front desk has.",
      ),
    );
    assert(!(await (await fetch(instance.base + path)).text()).includes("already sent"));
    const rules = await (await fetch(instance.base + "/rules/harbor-lofts?guest=" + arrival.token)).text();
    assert(rules.includes("<strong>4:00 PM</strong>"));
    assert(rules.includes(`href="/guest/${arrival.token}"`));
  } finally {
    await instance.close();
  }
});

test("REST journeys for both buildings: hidden key, submission, repeated send, score and staff report", async () => {
  const instance = await app();
  try {
    for (const quiz of recordedQuizzes()) {
      const created = await fetch(
        instance.base + "/api/arrivals",
        json({ buildingId: quiz.buildingId, guestName: "Demo <guest>", arrivalDate: "2026-12-30" }),
      );
      assert.equal(created.status, 201);
      const arrival = (await created.json()) as { token: string; id: string };
      const before = await fetch(instance.base + `/api/guest/${arrival.token}`);
      const beforeText = await before.text();
      assert(!beforeText.includes("correctOptionIds"));
      assert(!beforeText.includes('"quote"'));
      const early = await (await fetch(instance.base + `/api/desk?buildingId=${quiz.buildingId}`)).text();
      for (const word of ["correctOptionIds", '"quiz":', "rulesText", '"answers"', "token"])
        assert(!early.includes(word), word);
      const started = (await (
        await fetch(instance.base + `/api/guest/${arrival.token}/attempts`, json({}))
      ).json()) as { attempt: { id: string; revision: number } };
      const path = `/api/guest/${arrival.token}/attempts/${started.attempt.id}`;
      const answers = Object.fromEntries(
        quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }]),
      );
      const saved = (await (await fetch(instance.base + path, json({ revision: 0, answers }, "PATCH"))).json()) as {
        attempt: { revision: number };
      };
      const sent = await fetch(instance.base + path + "/submit", json({ revision: saved.attempt.revision }));
      assert.equal(sent.status, 200);
      const result = (await sent.json()) as { attempt: { result: { finalScore: number }; submittedAt: string } };
      assert.equal(result.attempt.result.finalScore, 4);
      const duplicate = (await (
        await fetch(instance.base + path + "/submit", json({ revision: saved.attempt.revision }))
      ).json()) as typeof result;
      assert.equal(duplicate.attempt.submittedAt, result.attempt.submittedAt);
      assert.equal(duplicate.attempt.result.finalScore, 4);
      const page = await (await fetch(instance.base + `/guest/${arrival.token}/attempts/${started.attempt.id}`)).text();
      assert(page.includes("Demo &lt;guest&gt;"));
      assert(!page.includes("Demo <guest>"));
      assert.doesNotMatch(page, /Right, you picked this|Your score|You knew [0-9]/);
      assert.match(page, /You knew every rule we asked about/);
      assert.match(page, /Read all the house rules/);
      // Afterwards the right answers go out, and still nothing of how the quiz was made.
      const after = await (await fetch(instance.base + `/api/guest/${arrival.token}`)).text();
      assert(after.includes("correctOptionIds"));
      const staffApi = await (await fetch(instance.base + `/api/desk?buildingId=${quiz.buildingId}`)).text();
      for (const word of ["generation", "rulesText", "settingsSnapshot", "provenanceNote", "weights", "costUsd"])
        assert(!after.includes(word) && !staffApi.includes(word), word);
      const manager = (await (await fetch(instance.base + `/api/manager?buildingId=${quiz.buildingId}`)).json()) as {
        firstAttempts: number;
      };
      assert.equal(manager.firstAttempts, 1);
      const staff = await (await fetch(instance.base + `/desk?building=${quiz.buildingId}`)).text();
      // Everything right, but this guest never said how they arrive.
      assert(/Good to ask them/.test(staff) && !/Nothing to do|score/i.test(staff));
    }
  } finally {
    await instance.close();
  }
});

test("the desk hears about the trip only once the guest has sent", async () => {
  const instance = await app();
  try {
    const { store } = instance,
      arrival = await store.createArrival({
        buildingId: "harbor-lofts",
        guestName: "By car",
        arrivalDate: "2026-12-30",
      });
    const started = await store.start(arrival.token),
      saved = await store.saveStay(arrival.token, started.id, started.revision, { parking: "yes" });
    const row = async () =>
      (
        (await (await fetch(instance.base + "/api/desk?buildingId=harbor-lofts")).json()) as {
          arrivals: { arrival: { id: string }; stay: string[] }[];
        }
      ).arrivals.find((r) => r.arrival.id === arrival.id)!;
    assert.deepEqual((await row()).stay, []);
    await store.submit(arrival.token, started.id, saved.revision, true);
    assert.deepEqual((await row()).stay, ["Coming by car"]);
  } finally {
    await instance.close();
  }
});

test('plain HTML forms work without JavaScript: the stay may stay empty, a pick beats "not sure", open questions are confirmed once', async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "No script",
      arrivalDate: "2026-12-30",
    });
    const response = await fetch(instance.base + `/guest/${arrival.token}/start`, form(new URLSearchParams()));
    assert.equal(response.status, 303);
    const path = new URL(response.headers.get("location")!, instance.base).pathname.replace(/\/stay$/, "");
    let page = await (await fetch(instance.base + path + "/stay")).text();
    assert(page.includes('name="stay-parking" value="more"') && !page.includes('name="stay-smoking"'));
    const stay = await fetch(
      instance.base + path + "/stay",
      form(new URLSearchParams({ revision: "0", "stay-parking": "no" })),
    );
    assert.equal(stay.headers.get("location"), path + "?q=0");
    page = await (await fetch(instance.base + path + "?q=0")).text();
    assert(response.headers.get("location")!.endsWith("/stay"));
    assert(page.includes('name="notSure"'));
    assert(page.includes("Choose all that apply."));
    const id = path.split("/").at(-1)!;
    const saved = await fetch(
      instance.base + path + "/answer",
      form(
        new URLSearchParams({ questionId: "gym", index: "0", revision: "1", optionIds: "a", notSure: "1", go: "next" }),
      ),
    );
    assert.equal(saved.status, 303);
    const attempt = await instance.store.attempt(arrival.token, id);
    assert.equal(attempt.answers.gym.unsure, false);
    assert.deepEqual(attempt.answers.gym.optionIds, ["a"]);
    assert.equal(attempt.stay!.parking.answer, "no");
    const last = await fetch(
      instance.base + path + "/answer",
      form(new URLSearchParams({ questionId: "parking", index: "7", revision: "2", go: "next" })),
    );
    assert.equal(last.status, 303);
    assert.equal(last.headers.get("location"), path + "/check");
    page = await (await fetch(instance.base + path + "/check")).text();
    assert(page.includes("You left 7 questions open"));
    assert(page.includes("Answer them") && page.includes("Send without them"));
    assert(!page.includes("correctOptionIds"));
    const confirmed = await fetch(
      instance.base + path + "/submit",
      form(new URLSearchParams({ revision: "3", confirmUnanswered: "1" })),
    );
    assert.equal(confirmed.status, 303);
    const done = await instance.store.attempt(arrival.token, id);
    assert(done.submittedAt);
    assert.equal(done.answers.parking.leftOpen, true);
    const repeated = await fetch(
      instance.base + path + "/submit",
      form(new URLSearchParams({ revision: "3", confirmUnanswered: "1" })),
    );
    assert.equal(repeated.status, 303);
    assert.equal(repeated.headers.get("location"), path + "?note=late");
    const check = await fetch(instance.base + path + "/check", { redirect: "manual" });
    assert.equal(check.status, 303);
    assert.equal(check.headers.get("location"), path);
    assert.equal((await instance.store.manager("harbor-lofts")).firstAttempts, 1);
  } finally {
    await instance.close();
  }
});

test("going on leads to the first new question, then only to the open ones, then to the page before sending", async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Goes on",
      arrivalDate: "2026-12-30",
    });
    const attempt = await instance.store.start(arrival.token),
      quiz = await instance.store.quiz(attempt.quizId),
      path = `/guest/${arrival.token}/attempts/${attempt.id}`;
    const goOn = async () =>
      (await fetch(instance.base + `/guest/${arrival.token}/start`, form(new URLSearchParams()))).headers.get(
        "location",
      );
    // First the trip, and it can be left empty.
    assert.equal(await goOn(), path + "/stay");
    assert.equal(
      (await fetch(instance.base + path + "/stay", form(new URLSearchParams({ revision: "0" })))).headers.get(
        "location",
      ),
      path + "?q=0",
    );
    let revision = 1;
    const answer = async (index: number, pick: string, extra = {}) => {
      const response = await fetch(
        instance.base + path + "/answer",
        form(
          new URLSearchParams({
            questionId: quiz.questions[index].id,
            index: String(index),
            revision: String(revision),
            ...(pick && { optionIds: pick }),
            go: "next",
            ...extra,
          }),
        ),
      );
      revision = (await instance.store.attempt(arrival.token, attempt.id)).revision;
      return response.headers.get("location");
    };
    // Questions 2 and 5 are passed with Next.
    for (const i of [0, 1, 2]) await answer(i, i === 1 ? "" : "a");
    assert.equal(await goOn(), path + "?q=3");
    for (const i of [3, 4, 5, 6, 7]) await answer(i, i === 4 ? "" : "a");
    assert.equal(await goOn(), path + "?q=1&open=1");
    assert.equal(
      (await fetch(instance.base + path, { redirect: "manual" })).headers.get("location"),
      path + "?q=1&open=1",
    );
    assert((await (await fetch(instance.base + path + "?q=1&open=1")).text()).includes('name="open" value="1"'));
    assert.equal(await answer(1, "a", { open: "1" }), path + "?q=4&open=1");
    assert.equal(await answer(4, "a", { open: "1" }), path + "/check");
    assert.equal(await goOn(), path + "/check");
    const check = await (await fetch(instance.base + path + "/check")).text();
    assert(check.includes("You answered every question") && !check.includes("You left"));
  } finally {
    await instance.close();
  }
});

test("the desk comes back at the guest somebody pressed a button for, and a conflict saves nothing", async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Desk place",
      arrivalDate: dayInZone("America/Bogota", instance.store.now()),
    });
    const copy = (await instance.store.desk("harbor-lofts"))[0].updates!.copy;
    const press = (state: string, revision: string, requestId: string = randomUUID()) =>
      fetch(
        instance.base + "/desk/actions",
        form(
          new URLSearchParams({
            buildingId: "harbor-lofts",
            arrivalId: arrival.id,
            attemptId: "",
            state,
            revision,
            requestId,
            messageKind: copy.kind,
            pageHash: copy.pageHash!,
            draftId: copy.draftId!,
          }),
        ),
      );
    const back = (did: string) =>
      `/desk?building=harbor-lofts&guest=${arrival.id}&did=${did}${did === "sent" ? `&sentDraft=${copy.draftId}` : ""}#arrival-${arrival.id}`;
    const sent = await press("sent", "0");
    assert.equal(sent.status, 303);
    assert.equal(sent.headers.get("location"), back("sent"));
    const saved = (await instance.store.desk("harbor-lofts"))[0].actions;
    assert(saved.messageSentAt);
    const conflict = await press("undo", "0");
    assert.equal(conflict.status, 303);
    assert.equal(conflict.headers.get("location"), back("changed"));
    assert.deepEqual((await instance.store.desk("harbor-lofts"))[0].actions, saved);
    assert.equal((await press("nonsense", "1")).status, 400);
    assert.equal((await press("sent", "1", "")).status, 400);
    // One press that arrives twice, also at the same moment, is one action; the same form can't become another one.
    const key = randomUUID(),
      revision = () => instance.store.desk("harbor-lofts").then((rows) => rows[0].actions.revision);
    const twice = await Promise.all([press("arranged", "1", key), press("arranged", "1", key)]);
    assert.deepEqual(
      twice.map((r) => r.headers.get("location")),
      [back("arranged"), back("arranged")],
    );
    assert.equal(await revision(), 2);
    assert.equal((await press("undo", "2")).headers.get("location"), back("undo"));
    assert.equal((await press("arranged", "1", key)).headers.get("location"), back("arranged"));
    assert.equal(await revision(), 3, "a late repeat changes nothing");
    assert.equal((await press("not_about", "1", key)).headers.get("location"), back("changed"));
    assert.equal(await revision(), 3);
    const call = (body: unknown, key: string) =>
        fetch(`${instance.base}/api/desk/${arrival.id}/actions`, {
          ...json(body),
          headers: { "content-type": "application/json", "idempotency-key": key },
        }),
      sentAgain = {
        attemptId: null,
        revision: 3,
        action: "sent",
        messageKind: "invite",
        pageHash: copy.pageHash,
        draftId: copy.draftId,
      },
      other = randomUUID();
    assert.deepEqual(
      [(await call(sentAgain, other)).status, (await call(sentAgain, other)).status, await revision()],
      [200, 200, 4],
    );
    const reused = await call({ ...sentAgain, action: "arranged", revision: 4 }, other);
    assert.deepEqual(
      [reused.status, ((await reused.json()) as { error: string }).error, await revision()],
      [409, "request_id_reused", 4],
    );
  } finally {
    await instance.close();
  }
});

test("confirming or changing the rest of a stay never clears a request for help", async () => {
  const instance = await app();
  try {
    const { store } = instance;
    const arrival = await store.createArrival({
      buildingId: "harbor-lofts",
      guestName: "Otto",
      arrivalDate: "2026-12-30",
    });
    const { id } = await store.start(arrival.token);
    const stay = await store.saveStay(arrival.token, id, 0, {
      pets: "yes",
      parking: "yes",
      visitors: "no",
      "check-in": "no",
    });
    const sent = await store.submit(arrival.token, id, stay.revision, true);
    const url = instance.base + `/guest/${arrival.token}/attempts/${id}`;
    const fields = new URLSearchParams({ reply: "works", requestId: randomUUID() });
    fields.append("worksFor", "pets");
    fields.append("worksFor", "parking");
    const post = () => fetch(url + "/reply", form(fields));
    const page = async () => (await fetch(url)).text();
    assert.match(await page(), /Does all of this work for you/);
    assert.equal((await post()).status, 303);
    assert.deepEqual(await store.replies(id), { pets: "works", parking: "works" });
    assert.match(await page(), /You said this works for you/);
    fields.set("requestId", randomUUID());
    fields.set("reply", "");
    assert.equal((await post()).status, 303);
    assert.deepEqual(await store.replies(id), {});
    fields.set("requestId", randomUUID());
    fields.set("reply", "works");
    await store.reply(arrival.token, id, "pets", "help");
    assert.match(await page(), /Does the rest work for you/);
    assert.equal((await post()).status, 303);
    assert.deepEqual(await store.replies(id), { pets: "help", parking: "works" });
    fields.set("requestId", randomUUID());
    fields.set("reply", "");
    assert.equal((await post()).status, 303);
    assert.deepEqual(await store.replies(id), { pets: "help" });
    assert.deepEqual((await store.desk("harbor-lofts"))[0].help, ["pets"]);
    assert.deepEqual((await store.attempt(arrival.token, id)).result, sent.result);
    fields.set("requestId", randomUUID());
    fields.append("worksFor", "visitors");
    assert.equal((await post()).status, 400);
  } finally {
    await instance.close();
  }
});

test("asking for help twice is once, and a used form never answers for something else", async () => {
  const instance = await app();
  try {
    const send = async (name: string) => {
      const arrival = await instance.store.createArrival({
          buildingId: "harbor-lofts",
          guestName: name,
          arrivalDate: "2026-12-30",
        }),
        attempt = await instance.store.start(arrival.token);
      await instance.store.submit(arrival.token, attempt.id, 0, true);
      return { path: `/guest/${arrival.token}/attempts/${attempt.id}`, id: attempt.id };
    };
    const one = await send("Asks once"),
      two = await send("Somebody else"),
      key = randomUUID();
    const press = (path: string, reply: string, requestId: string) =>
      fetch(instance.base + path + "/reply", form(new URLSearchParams({ topic: "", reply, requestId })));
    const page = await (await fetch(instance.base + one.path)).text();
    assert(page.includes('name="requestId"'));
    assert.deepEqual(
      (await Promise.all([press(one.path, "help", key), press(one.path, "help", key)])).map((r) => r.status),
      [303, 303],
    );
    const row = async (name: string) =>
      (await instance.store.desk("harbor-lofts")).find((r) => r.arrival.guestName === name)!;
    assert.deepEqual([(await row("Asks once")).help, (await row("Asks once")).actions.revision], [[""], 1]);
    assert.equal((await press(one.path, "", key)).status, 409);
    assert.equal((await press(two.path, "help", key)).status, 409);
    assert.deepEqual((await row("Somebody else")).help, []);
    const api = (path: string, body: unknown, key: string) =>
        fetch(`${instance.base}/api${path}/replies`, {
          ...json(body),
          headers: { "content-type": "application/json", "idempotency-key": key },
        }),
      other = randomUUID();
    assert.equal((await api(two.path, { topic: "", reply: "help" }, other)).status, 200);
    assert.equal((await api(two.path, { topic: "", reply: "help" }, other)).status, 200);
    assert.equal((await api(two.path, { topic: "", reply: null }, other)).status, 409);
    assert.deepEqual([(await row("Somebody else")).help, (await row("Somebody else")).actions.revision], [[""], 1]);
  } finally {
    await instance.close();
  }
});

test("every page reads the same clock, and a wrong booking goes back to the form", async () => {
  const instance = await app(undefined, "2027-03-01T17:00:00Z");
  try {
    const page = async (path: string) => (await fetch(instance.base + path)).text();
    const book = async (guestName: string, arrivalDate: string) =>
      (
        await fetch(
          instance.base + "/arrivals",
          form(new URLSearchParams({ buildingId: "pine-court", guestName, arrivalDate, requestId: randomUUID() })),
        )
      ).headers.get("location")!;
    assert((await page("/buildings/pine-court")).includes('min="2027-03-01" max="2027-03-15"'));
    for (const day of ["2027-02-28", "2027-03-16", ""])
      assert.equal(await book("Ana", day), "/buildings/pine-court?problem=date");
    assert(
      (await page("/buildings/pine-court?problem=date")).includes(
        "That day doesn&#39;t work. Pick one from today to Mon, Mar 15.",
      ),
    );
    assert.equal(await book(" ", "2027-03-02"), "/buildings/pine-court?problem=name");
    assert.equal((await instance.store.manager("pine-court")).totalArrivals, 0);
    const receipt = await book("Ana", "2027-03-02");
    assert.match(receipt, /^\/desk\/links\//);
    const link = receipt.replace("/desk/links/", "/guest/");
    assert((await page(receipt)).includes(link));
    assert((await page(link)).includes("Ana, you arrive tomorrow, Tue, Mar 2."));
    const token = link.split("/").at(-1)!,
      attempt = await instance.store.start(token);
    const desk = await page("/desk?building=pine-court");
    assert(desk.includes("<h2>Tomorrow") && desk.includes("You arrive tomorrow, Tue, Mar 2."));
    assert.equal(
      ((await (await fetch(instance.base + "/api/manager?buildingId=pine-court")).json()) as { firstDay: string })
        .firstDay,
      "2027-03-02",
    );
    await instance.store.submit(token, attempt.id, 0, true);
    assert((await page(`${link}/attempts/${attempt.id}`)).includes("The concierge has your answers."));
    assert.equal(
      (
        await fetch(
          instance.base + "/arrivals",
          form(new URLSearchParams({ buildingId: "nowhere", guestName: "Ana", arrivalDate: "2027-03-02" })),
        )
      ).status,
      404,
    );
  } finally {
    await instance.close();
  }
});

test("somebody with a link but no quiz to start gets a true sentence and a way on", async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({
        buildingId: "pine-court",
        guestName: "Not started",
        arrivalDate: "2026-12-30",
      }),
      link = `/guest/${arrival.token}`;
    const read = instance.store.source;
    instance.store.source = (id) => read(id) + "\nA new line.";
    const pressed = await fetch(instance.base + link + "/start", form(new URLSearchParams()));
    assert.equal(pressed.status, 303);
    assert.equal(pressed.headers.get("location"), link);
    const waiting = await fetch(instance.base + link),
      page = await waiting.text();
    assert.equal(waiting.status, 200);
    assert(
      page.includes("Not started, you arrive tomorrow") &&
        page.includes("There&#39;s nothing to answer right now, so please read the house rules.") &&
        page.includes(`href="/rules/pine-court?guest=${arrival.token}"`),
    );
    assert(!page.includes("That didn&#39;t go through") && !page.includes("<form"));
    instance.store.source = read;
    assert((await (await fetch(instance.base + link)).text()).includes("<form"));
    await instance.store.db.query("DELETE FROM current_quizzes WHERE building_id='pine-court'");
    assert(
      (await (await fetch(instance.base + link)).text()).includes(
        "There&#39;s nothing to answer right now, so please read the house rules.",
      ),
    );
    const desk = await (await fetch(instance.base + "/desk?building=pine-court")).text();
    assert(
      desk.includes("<h3>Not started") &&
        desk.includes("There are no questions for this building yet, so guests get the house rules.") &&
        !desk.includes("/guest/") &&
        !/rules have changed|told them about has changed/.test(desk),
    );
  } finally {
    await instance.close();
  }
});

test("the desk can ask for itself again: same address, same page, until something changed", async () => {
  const instance = await app();
  try {
    const arrival = await instance.store.createArrival({
      buildingId: "pine-court",
      guestName: "Other tab",
      arrivalDate: "2026-12-30",
    });
    const main = async () => {
      const page = await (await fetch(instance.base + "/desk?building=pine-court")).text();
      assert(page.includes('id="fresh" role="status" hidden'));
      return page
        .slice(page.indexOf("<main"), page.indexOf("</main>"))
        .replace(/<input[^>]*name="requestId"[^>]*>/g, "");
    };
    const before = await main();
    assert.equal(await main(), before);
    const attempt = await instance.store.start(arrival.token);
    await instance.store.submit(arrival.token, attempt.id, 0, true);
    assert.notEqual(await main(), before);
    assert(!(await (await fetch(instance.base + "/manager?building=pine-court")).text()).includes('id="fresh"'));
    assert.match((await fetch(instance.base + "/")).headers.get("content-security-policy")!, /connect-src 'self'/);
  } finally {
    await instance.close();
  }
});

test("a broken link never leads back to itself and never speaks of routes; a lost step leads to where the guest is", async () => {
  const instance = await app();
  try {
    const open = async (path: string, status: number) => {
      const response = await fetch(instance.base + path),
        page = await response.text();
      assert.equal(response.status, status);
      assert(!/API|route/i.test(page), path);
      return page;
    };
    const link = await open("/guest/nope", 404);
    assert(link.includes("This link doesn&#39;t work") && !link.includes('href="/guest') && !link.includes("<a "));
    assert((await open("/what/ever", 404)).includes("This page doesn&#39;t exist"));
    const arrival = await instance.store.createArrival({
        buildingId: "pine-court",
        guestName: "Lost",
        arrivalDate: "2026-12-30",
      }),
      home = `/guest/${arrival.token}`;
    for (const path of ["/attempts/other", "/nowhere"])
      assert((await open(home + path, 404)).includes(`href="${home}"`));
    const attempt = await instance.store.start(arrival.token);
    assert((await open(`${home}/attempts/${attempt.id}?q=99`, 400)).includes(`href="${home}"`));
  } finally {
    await instance.close();
  }
});

test("bad inputs stay clear failures and foreign origins cannot post forms", async () => {
  const instance = await app();
  try {
    const home = await fetch(instance.base + "/");
    const head = await fetch(instance.base + "/", { method: "HEAD" });
    assert.equal(head.status, home.status);
    assert.equal(head.headers.get("content-type"), home.headers.get("content-type"));
    assert.equal(await head.text(), "");
    assert.equal(
      home.headers.get("referrer-policy"),
      "same-origin",
      "plain form POSTs need an origin while capability paths stay private outside this app",
    );
    assert.equal(
      (
        await fetch(instance.base + "/api/arrivals", {
          ...json({ buildingId: "harbor-lofts", guestName: "Same origin", arrivalDate: "2026-12-30" }),
          headers: {
            "content-type": "application/json",
            "idempotency-key": randomUUID(),
            origin: instance.base,
          },
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await fetch(
          instance.base + "/api/arrivals",
          json({ buildingId: "harbor-lofts", guestName: "Demo", arrivalDate: "2026-99-99" }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(instance.base + "/api/arrivals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await fetch(instance.base + "/arrivals", {
          ...form(new URLSearchParams()),
          headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://another.example" },
        })
      ).status,
      403,
    );
    assert.equal((await fetch(instance.base + "/api/guest/unknown")).status, 404);
    assert.equal(
      (
        await fetch(
          instance.base + "/api/desk/unknown/actions",
          json({ attemptId: null, revision: 0, action: "sent", draftId: "unknown" }),
        )
      ).status,
      404,
    );
    assert.equal((await fetch(instance.base + "/style.css")).status, 200);
    assert.equal((await fetch(instance.base + "/icon.svg")).status, 200);
  } finally {
    await instance.close();
  }
});
