import { quiz, currentQuiz, rules, availableQuiz } from "./store-quizzes.ts";
import { manager } from "./store-manager.ts";
import { desk, deskWithReviews, mark } from "./store-desk.ts";
import { latest, attempt, start, save, submit, saveStay, replies, reply } from "./store-attempts.ts";
import { arrival, createArrival } from "./store-bookings.ts";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "./database.ts";
import { migrate } from "./migrate.ts";
import { recogniseFixtureSet } from "./demo.ts";
import { config } from "./config.ts";
import { recordedProvider, validateQuiz } from "./quizzes.ts";
import type { QuizProvider } from "./quizzes.ts";
import { readRules } from "./rules.ts";
import type { RulesState } from "./rule-source.ts";
import type { QuizGeneration } from "./generation.ts";
import { sampleReaders } from "./rule-readers.ts";
import { setAudience } from "./store-updates.ts";

export class Store {
  db: Database;
  source: typeof readRules;
  now: () => Date;
  rulesReader?: (buildingId: string) => Promise<RulesState>;
  generation?: QuizGeneration;
  /** The rules page as last read, for the time it can't be read. */
  lastRead = new Map<string, { text: string; readAt: string; failedSince: string | null }>();
  constructor(database: string | Database = "memory://", source = readRules, now = () => new Date()) {
    this.db = typeof database === "string" ? new PGlite(database) : database;
    this.source = source;
    this.now = now;
  }
  async init(provider: QuizProvider = recordedProvider, options = { migrations: true }) {
    if (options.migrations) await migrate(this.db);
    // A manager can request a new quiz before anyone opens the sample installer.
    await recogniseFixtureSet(this);
    for (const quiz of await provider.loadCheckedQuizzes()) {
      validateQuiz(quiz);
      await this.db.transaction(async (tx) => {
        await sampleReaders(tx, quiz);
        await tx.query(
          "INSERT INTO quiz_versions(id,building_id,rules_hash,definition) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [quiz.id, quiz.buildingId, quiz.rulesHash, JSON.stringify(quiz)],
        );
        await tx.query("INSERT INTO current_quizzes(building_id,quiz_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [
          quiz.buildingId,
          quiz.id,
        ]);
        await tx.query(
          `UPDATE current_quizzes c SET quiz_id=$1 FROM quiz_versions old WHERE c.building_id=$2 AND old.id=c.quiz_id AND old.id LIKE $3 AND (COALESCE((old.definition->>'recordedRevision')::int,1)<$4 OR $5)`,
          [
            quiz.id,
            quiz.buildingId,
            `${quiz.buildingId}-recorded-%`,
            quiz.recordedRevision ?? config.recordedRevision,
            Boolean(quiz.generation),
          ],
        );
      });
    }
  }
  async close() {
    await this.db.close();
  }
  get databaseKind() {
    return this.db instanceof PGlite ? "pglite" : "postgresql";
  }
  quiz = quiz;
  currentQuiz = currentQuiz;
  rules = rules;
  /** `known`: the rules page if the caller has just read it, so that an address that doesn't answer is waited for once. */
  availableQuiz = availableQuiz;
  arrival = arrival;
  createArrival = createArrival;
  latest = latest;
  attempt = attempt;
  start = start;
  save = save;
  submit = submit;
  saveStay = saveStay;
  replies = replies;
  reply = reply;
  desk = desk;
  deskWithReviews = deskWithReviews;
  mark = mark;
  setAudience = setAudience;
  manager = manager;
}
