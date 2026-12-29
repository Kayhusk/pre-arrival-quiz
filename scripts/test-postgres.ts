import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { PostgresDatabase } from "../src/postgres.ts";
import { Store } from "../src/store.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString)
  throw new Error(
    "Set DATABASE_URL for an approved disposable test database. Run npm run migrate first with DATABASE_URL_UNPOOLED. This test writes synthetic bookings and retains them.",
  );
const database = new PostgresDatabase(connectionString);
const store = new Store(database);
try {
  await store.init(undefined, { migrations: false });
  for (const buildingId of ["harbor-lofts", "pine-court"]) {
    const arrival = await store.createArrival({
      buildingId,
      guestName: `Database check ${randomUUID().slice(0, 8)}`,
      arrivalDate: new Date().toISOString().slice(0, 10),
    });
    const [one, two] = await Promise.all([store.start(arrival.token), store.start(arrival.token)]);
    assert.equal(one.id, two.id);
    const quiz = await store.quiz(one.quizId);
    const answers = Object.fromEntries(
      quiz.questions.map((q) => [q.id, { optionIds: q.correctOptionIds, unsure: false }]),
    );
    const saved = await store.save(arrival.token, one.id, 0, answers);
    const [sent, again] = await Promise.all([
      store.submit(arrival.token, one.id, saved.revision),
      store.submit(arrival.token, one.id, saved.revision),
    ]);
    assert.equal(sent.result!.finalScore, 4);
    assert.equal(sent.submittedAt, again.submittedAt);
    await assert.rejects(() => store.start(arrival.token, true), /one locked try/);
    await store.mark(arrival.id, one.id, "sent", "", 0);
    const row = (await store.desk(buildingId)).find((r) => r.arrival.id === arrival.id)!;
    assert(row.actions.messageSentAt);
    assert.equal(row.actions.settledAt, null);
  }
  console.log(
    "Normal PostgreSQL passed: both buildings, concurrent start, locked submission, repeated send and desk state. Synthetic bookings retained.",
  );
} catch (error) {
  // Driver messages may include connection details; do not print them.
  console.error("Normal PostgreSQL check FAILED.", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
} finally {
  await store.close();
}
