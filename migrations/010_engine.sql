CREATE TABLE request_results (
  key text PRIMARY KEY,
  role text NOT NULL,
  path text NOT NULL,
  body_hash text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE building_rules (
  building_id text NOT NULL,
  id text NOT NULL,
  meaning text NOT NULL,
  section text NOT NULL,
  topics jsonb NOT NULL,
  evidence jsonb NOT NULL,
  applicability jsonb NOT NULL,
  retired boolean NOT NULL DEFAULT false,
  PRIMARY KEY (building_id,id)
);

ALTER TABLE generation_runs DROP CONSTRAINT IF EXISTS generation_runs_status_check;
ALTER TABLE generation_runs ADD CONSTRAINT generation_runs_status_check CHECK (status IN ('running','active','failed','expired','pending'));
ALTER TABLE generation_runs ADD COLUMN draft jsonb;
