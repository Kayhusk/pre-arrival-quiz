import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { labelledSet, questionCheckRows, trustRow } from "../src/trust.ts";
import type { TrustAnswer } from "../src/trust.ts";
test("recorded trust report compares the original labelled claims, not confidence or answer labels", () => {
  const answers = JSON.parse(readFileSync("fixtures/trust/recorded-jev.json", "utf8")) as TrustAnswer[];
  for (const house of ["harbor-lofts", "pine-court"]) {
    const labels = labelledSet(house),
      row = trustRow(house, labels, answers, "page");
    assert.equal(row.goodLost, 0);
    assert.equal(row.plantedCaught, row.planted);
    assert.equal(row.good + row.planted, 44);
    const corrupt = structuredClone(answers);
    corrupt.find((a) => a.house === house && a.mode === "page")!.option = "A different claim";
    assert.throws(() => trustRow(house, labels, corrupt, "page"), /mismatched/);
  }
});
test("the saved checks of headings and quotes hold with the limits in use", () => {
  const rows = questionCheckRows(JSON.parse(readFileSync("fixtures/trust/question-checks.json", "utf8")));
  assert.deepEqual(
    rows.map((r) => [r.cases, r.wrong]),
    [
      [42, 0],
      [87, 1],
      [87, 2],
      [87, 33],
      [348, 2],
      [87, 0],
    ],
  );
});
