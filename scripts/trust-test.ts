import { readFileSync, writeFileSync } from "node:fs";
import { sdkClients } from "../src/ai-clients.ts";
import { config } from "../src/config.ts";
import { readRules } from "../src/rules.ts";
import { labelledSet, questionCheckRows, trustRow } from "../src/trust.ts";
import type { TrustAnswer } from "../src/trust.ts";
import { bounded } from "../src/deadline.ts";

try {
  const live = process.argv.includes("--live");
  const outputIndex = process.argv.indexOf("--out"),
    output = outputIndex >= 0 ? process.argv[outputIndex + 1] : undefined;
  if (outputIndex >= 0 && !output) throw new Error("Use --out with a new output filename.");
  let answers: TrustAnswer[];
  const houses = ["harbor-lofts", "pine-court"];
  if (live) {
    if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL)
      throw new Error("Live trust checking needs the gateway credential in the environment.");
    answers = [];
    const clients = sdkClients();
    for (const house of houses)
      for (const label of labelledSet(house)) {
        const start = performance.now();
        try {
          const reply = await bounded(
            (signal) => clients.relation(readRules(house), label.question, label.option, signal),
            config.generation.judgeTimeoutMs,
          );
          answers.push({
            ...label,
            house,
            mode: "page",
            choice: reply.choice,
            probabilities: reply.probabilities,
            ms: performance.now() - start,
            ...(reply.usage.costUsd !== null ? { cost: reply.usage.costUsd } : {}),
          });
        } catch {
          answers.push({
            ...label,
            house,
            mode: "page",
            choice: "error",
            probabilities: {},
            ms: performance.now() - start,
          });
        }
      }
    console.log(`Live check using ${config.generation.judgeModel}; threshold ${config.generation.relationThreshold}.`);
  } else {
    answers = JSON.parse(readFileSync("fixtures/trust/recorded-jev.json", "utf8")) as TrustAnswer[];
    console.log(`Recorded trial, 29 Dec 2026, ${config.generation.judgeModel}. No model call was made.`);
  }
  const modes = live ? ["page"] : ["page", "section"];
  const rows = houses.flatMap((house) =>
    modes.map((mode) => {
      const labels = labelledSet(house);
      // The original section trial measured a subset; never present missing cases as successes.
      const measured =
        mode === "page"
          ? labels
          : labels.filter((label) => answers.some((a) => a.house === house && a.mode === mode && a.id === label.id));
      return { ...trustRow(house, measured, answers, mode), measured: measured.length, labelled: labels.length };
    }),
  );
  console.table(rows);
  const checks = questionCheckRows(JSON.parse(readFileSync("fixtures/trust/question-checks.json", "utf8")));
  if (!live) {
    console.log("Saved checks of headings, questions and quotes, 87 questions from nine rules pages:");
    console.table(checks);
  }
  if (output) writeFileSync(output, JSON.stringify(answers, null, 2) + "\n", { flag: "wx" });
  if (rows.some((r) => r.context === "page" && (r.goodLost || r.plantedCaught !== r.planted || r.errors)))
    process.exitCode = 1;
  if (!live && (checks[0].wrong || checks.at(-1)!.wrong)) process.exitCode = 1;
} catch (error) {
  console.error("Trust check FAILED.", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
}
