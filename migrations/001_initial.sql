CREATE TABLE IF NOT EXISTS quiz_versions (
  id text PRIMARY KEY, building_id text NOT NULL, rules_hash text NOT NULL,
  definition jsonb NOT NULL, retired_question_ids jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS current_quizzes (building_id text PRIMARY KEY, quiz_id text NOT NULL REFERENCES quiz_versions(id));
CREATE TABLE IF NOT EXISTS arrivals (
  id text PRIMARY KEY, building_id text NOT NULL, guest_name text NOT NULL,
  arrival_date text NOT NULL, token text NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS arrivals_building_date ON arrivals(building_id, arrival_date);
CREATE TABLE IF NOT EXISTS attempts (
  id text PRIMARY KEY, arrival_id text NOT NULL REFERENCES arrivals(id), quiz_id text NOT NULL REFERENCES quiz_versions(id),
  number integer NOT NULL CHECK (number > 0), revision integer NOT NULL DEFAULT 0,
  answers jsonb NOT NULL DEFAULT '{}', result jsonb,
  started_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, submitted_at timestamptz,
  UNIQUE(arrival_id, number), CHECK ((result IS NULL) = (submitted_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS attempts_one_draft ON attempts(arrival_id) WHERE submitted_at IS NULL;
CREATE TABLE IF NOT EXISTS desk_actions (
  arrival_id text NOT NULL REFERENCES arrivals(id), context text NOT NULL,
  message_sent_at timestamptz, settled_at timestamptz,
  sent_by text NOT NULL DEFAULT '', settled_by text NOT NULL DEFAULT '',
  PRIMARY KEY (arrival_id, context)
);
