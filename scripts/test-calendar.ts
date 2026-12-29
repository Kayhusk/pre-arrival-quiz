import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { config } from "../src/config.ts";

// Runs all tests with the clock moved ahead, one process per date, side by side.
const files = readdirSync("tests")
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => `tests/${f}`);
const today = new Date();
today.setUTCHours(17, 0, 0, 0);

const daysAhead = (offset: number) => {
  const date = new Date(today);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString();
};

// The same day some months later, or the last day of a shorter month.
const monthsAhead = (offset: number) => {
  const month = today.getUTCMonth() + offset;
  const last = new Date(Date.UTC(today.getUTCFullYear(), month + 1, 0)).getUTCDate();
  const date = new Date(today);
  date.setUTCDate(1);
  date.setUTCMonth(month);
  date.setUTCDate(Math.min(today.getUTCDate(), last));
  return date.toISOString();
};

function run(day: string) {
  return new Promise<{ day: string; ok: boolean; output: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "./tests/fixed-clock.ts", "--test", "--test-concurrency=1", ...files],
      { env: { ...process.env, TEST_NOW: day } },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => resolve({ day, ok: false, output: output + error.message }));
    child.on("close", (code) => resolve({ day, ok: code === 0, output }));
  });
}

const days = [...config.testCalendar.days.map(daysAhead), ...config.testCalendar.months.map(monthsAhead)];
for (const { day, ok, output } of await Promise.all(days.map(run))) {
  const passed = /^\D*pass (\d+)$/m.exec(output)?.[1] ?? "0";
  console.log(`${day}: ${ok ? `all ${passed} tests passed` : "FAILED"}`);
  if (!ok) {
    console.log(output);
    process.exitCode = 1;
  }
}
