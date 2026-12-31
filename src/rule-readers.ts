import { readFileSync } from "node:fs";
import type { Queries } from "./database.ts";
import type { Quiz } from "./model.ts";
import { pageRules, placeOf, readerId, readers, ruleKey, type Reader, type RuleDecision } from "./rule-changes.ts";
import { rulesFromQuizzes } from "./rule-registry.ts";

// Zero-based sentence numbers are valid only for this exact immutable recording.
const samples: Record<string, Partial<Record<Reader, number[]>>> = JSON.parse(
  readFileSync("fixtures/sample-readers.json", "utf8"),
);
export async function sampleReaders(db: Queries, quiz: Quiz) {
  const choices = samples[quiz.rulesHash];
  if (!choices) return;
  const known = rulesFromQuizzes([quiz]);
  const rows = pageRules(quiz.rulesText).map((sentence, index) => {
    const selected = readers.filter((id) => choices[id]?.includes(index));
    if (selected.length !== 1) throw new Error("Expected one sample reader choice per sentence.");
    const audience = selected[0],
      place = placeOf(sentence),
      after = sentence.key;
    const matches = known.filter((r) => r.evidence.some((e) => ruleKey(e.sentence) === after));
    const rule =
      matches.length === 1 && matches[0].evidence.every((e) => ruleKey(e.sentence) === after) ? matches[0] : undefined;
    const id = rule?.id ?? readerId(place, after);
    const choice: RuleDecision = {
      id,
      ruleId: id,
      edit: "",
      place,
      before: "",
      after,
      at: quiz.recordedAt,
      by: "sample",
      audience,
      readers: audience,
    };
    return {
      id,
      meaning: rule?.meaning ?? sentence.text,
      section: rule?.section ?? sentence.heading,
      topics: rule?.topics ?? [],
      evidence: rule?.evidence ?? [],
      applicability: rule?.applicability ?? { kind: "unknown", evidence: [] },
      history: [choice],
    };
  });
  await db.query(
    `INSERT INTO building_rules(building_id,id,meaning,section,topics,evidence,applicability,reader_history)
    SELECT $1,id,meaning,section,topics,evidence,applicability,history FROM jsonb_to_recordset($2::jsonb)
      AS seeded(id text,meaning text,section text,topics jsonb,evidence jsonb,applicability jsonb,history jsonb)
    ON CONFLICT(building_id,id) DO UPDATE SET reader_history=EXCLUDED.reader_history WHERE building_rules.reader_history='[]'`,
    [quiz.buildingId, JSON.stringify(rows)],
  );
}

export async function audienceDecisions(db: Queries, buildingId: string) {
  const result = await db.query<{ decisions: RuleDecision[] }>(
    `
    SELECT reader_history AS decisions FROM building_rules WHERE building_id=$1 AND reader_history<>'[]'
    UNION ALL SELECT decisions FROM rule_pages WHERE building_id=$1 AND decisions<>'[]'`,
    [buildingId],
  );
  return result.rows.flatMap((r) => r.decisions);
}

export async function saveDecision(db: Queries, buildingId: string, choice: RuleDecision, heading: string) {
  await db.query(
    `INSERT INTO building_rules(building_id,id,meaning,section,topics,evidence,applicability,reader_history)
    VALUES($1,$2,$3,$4,'[]','[]','{"kind":"unknown","evidence":[]}', $5)
    ON CONFLICT(building_id,id) DO UPDATE SET reader_history=EXCLUDED.reader_history || building_rules.reader_history`,
    [buildingId, choice.ruleId, choice.after || choice.before, heading, JSON.stringify([choice])],
  );
}
