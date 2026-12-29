-- When the rules address was last asked, whatever came back. Page views share the answer for a short time.
ALTER TABLE rule_sources ADD COLUMN tried_at timestamptz;
