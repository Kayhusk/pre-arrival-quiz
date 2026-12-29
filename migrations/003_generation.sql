CREATE TABLE generation_runs (
  id text PRIMARY KEY, building_id text NOT NULL, started_at timestamptz NOT NULL,
  finished_at timestamptz, status text NOT NULL CHECK (status IN ('running','active','failed','expired')),
  rules_hash text, quiz_id text REFERENCES quiz_versions(id), report jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX generation_runs_building ON generation_runs(building_id, started_at DESC);
CREATE TABLE generation_locks (
  building_id text PRIMARY KEY, run_id text NOT NULL REFERENCES generation_runs(id),
  started_at timestamptz NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE generation_budgets (
  building_id text NOT NULL, day text NOT NULL, used integer NOT NULL CHECK (used > 0),
  PRIMARY KEY (building_id,day)
);
CREATE TABLE rule_sources (
  building_id text PRIMARY KEY, source_url text NOT NULL, rules_text text, rules_hash text,
  checked_at timestamptz, failed_since timestamptz, last_error text
);
