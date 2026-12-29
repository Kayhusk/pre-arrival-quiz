import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const sourcePath = process.argv[2];
if (!sourcePath) throw new Error("Pass the original challenge Markdown path.");
const source = readFileSync(sourcePath, "utf8");
for (const name of ["harbor-lofts", "pine-court"]) {
  const file = `house-rules-${name}.md`;
  const heading = new RegExp(`^## Annex [AB]: ${file.replaceAll(".", "\\.")}[^\\n]*\\n`, "m").exec(source);
  assert(heading, `Annex heading missing for ${file}`);
  const tail = source.slice(heading.index + heading[0].length);
  const annex = tail.split("\n## Annex ")[0].trimEnd();
  const local = readFileSync(new URL(`../rules/${file}`, import.meta.url), "utf8").trimEnd();
  assert.equal(local, annex, `${file} differs from the supplied annex`);
  console.log(`${file}: matches the supplied annex exactly (excluding trailing blank lines)`);
}
