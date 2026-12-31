-- Quiz evidence and the desk's reader decisions have independent lifetimes.
ALTER TABLE building_rules ADD COLUMN reader_history jsonb NOT NULL DEFAULT '[]';
-- Carry an unanswered comparison forward even when no guest has a message yet.
ALTER TABLE rule_pages ADD COLUMN waiting jsonb NOT NULL DEFAULT '[]';
ALTER TABLE rule_pages ADD COLUMN reading_order bigserial;
