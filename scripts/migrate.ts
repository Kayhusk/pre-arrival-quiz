import { openDatabase } from "../src/open-database.ts";
import { migrate } from "../src/migrate.ts";
const { db } = await openDatabase("migration");
try {
  await migrate(db);
  console.log("Numbered migrations applied.");
} catch (error) {
  console.error("Migration FAILED.", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
} finally {
  await db.close();
}
