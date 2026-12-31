CREATE TABLE rule_edits (
  sequence bigserial PRIMARY KEY,
  building_id text NOT NULL,
  version text NOT NULL UNIQUE,
  body text NOT NULL,
  hash text NOT NULL,
  saved_at timestamptz NOT NULL,
  previous_version text REFERENCES rule_edits(version),
  original boolean NOT NULL DEFAULT false
);
CREATE INDEX rule_edits_building_history ON rule_edits(building_id, sequence DESC);
CREATE TABLE rule_documents (
  building_id text PRIMARY KEY,
  current_version text REFERENCES rule_edits(version)
);
