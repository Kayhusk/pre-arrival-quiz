ALTER TABLE arrivals ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE arrivals ADD COLUMN demo_days integer;
CREATE UNIQUE INDEX fixture_guest ON arrivals(building_id,guest_name) WHERE demo_days IS NOT NULL;

CREATE TABLE trial_days (
  day text PRIMARY KEY, used integer NOT NULL DEFAULT 0
);
CREATE TABLE pulled_questions (
  building_id text NOT NULL, fingerprint text NOT NULL,
  source_quiz text NOT NULL REFERENCES quiz_versions(id),
  question_id text NOT NULL, reason text NOT NULL,
  replacement text NOT NULL REFERENCES quiz_versions(id),
  pulled_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (building_id,fingerprint),
  UNIQUE (source_quiz,question_id)
);
