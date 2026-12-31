import { test } from "node:test";
import assert from "node:assert/strict";
import { editorBlocks, editRulesText } from "../src/rules-editing.ts";

const source =
  "# House rules\n\n## Parking\n\n- A spot costs **$18** per night.\n- Book before arrival.\n\n## Animals\n\n- No pets.\n";

test("the editor maps each heading and paragraph to its own source lines", () => {
  const blocks = editorBlocks(source);
  assert.deepEqual(
    blocks.find((b) => b.text.includes("spot costs")),
    {
      line: 4,
      endLine: 5,
      kind: "rule",
      text: "A spot costs $18 per night.",
    },
  );
  assert.equal(blocks.find((b) => b.line === 2)?.level, 2);
});

test("an unchanged visible field preserves every byte including emphasis and line endings", () => {
  for (const page of [source, source.replaceAll("\n", "\r\n")]) {
    assert.equal(editRulesText(page, "change", 4, "A spot costs $18 per night."), page);
  }
});

test("changing one rule preserves its neighbours and a price's bold marks", () => {
  assert.equal(editRulesText(source, "change", 4, "A spot costs $25 per night."), source.replace("$18", "$25"));
});

test("add and remove stay inside the selected section", () => {
  const added = editRulesText(source, "add", 2, "The front door is closed. Use the side door.");
  assert(added.indexOf("- The front door") < added.indexOf("## Animals"));
  assert(added.includes("- No pets."));
  assert.equal(editRulesText(source, "remove", 4), source.replace("- A spot costs **$18** per night.\n", ""));
});

test("malformed input cannot create headings, markup or multiple source lines", () => {
  for (const value of ["", "  ", "## Gone", "<script>alert(1)</script>", "<img src=x onerror=bad()>", "bad\0text"]) {
    assert.throws(() => editRulesText(source, "change", 4, value));
  }
  assert.throws(() => editRulesText(source, "change", 2, "Replace a heading"));
  assert.throws(() => editRulesText(source, "remove", 999));
  assert.throws(() => editRulesText("# House rules\n\n- Only rule.\n", "remove", 2));
});

test("textarea line endings become spaces inside the same rule", () => {
  assert.equal(editRulesText(source, "change", 4, "A spot costs\r\n$25 per night."), source.replace("$18", "$25"));
});
