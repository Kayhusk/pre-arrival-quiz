ALTER TABLE generation_runs ADD COLUMN base_quiz_id text;
ALTER TABLE generation_runs ADD COLUMN sequence bigint GENERATED ALWAYS AS IDENTITY;
