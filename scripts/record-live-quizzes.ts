import { writeFileSync } from "node:fs";
import { openDatabase } from "../src/open-database.ts";
import { Store } from "../src/store.ts";
import { config } from "../src/config.ts";
import { sourceHash, readRules } from "../src/rules.ts";
import { validateQuiz } from "../src/quizzes.ts";

const { db } = await openDatabase();
const store = new Store(db);
try {
  const quizzes = [];
  for (const building of config.buildings) {
    const quiz = await store.currentQuiz(building.id);
    if (
      !quiz.generation ||
      quiz.generation.selected < config.minQuestions ||
      quiz.rulesHash !== sourceHash(readRules(building.id))
    )
      throw new Error("Each configured house needs a checked live quiz matching its bundled rules first.");
    validateQuiz(quiz);
    quizzes.push(quiz);
  }
  writeFileSync("fixtures/checked-live.json", JSON.stringify(quizzes, null, 2) + "\n", { flag: "wx" });
  console.log(
    `Recorded ${quizzes.length} complete checked live versions, including provenance and rejected candidates. Existing fixture files were not overwritten.`,
  );
} finally {
  await store.close();
}
