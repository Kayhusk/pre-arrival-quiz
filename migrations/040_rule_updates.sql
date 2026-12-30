-- Keep source pages once, and the rules version behind each recorded send.
CREATE TABLE rule_pages (
  building_id text NOT NULL, hash text NOT NULL, body text NOT NULL,
  seen_at timestamptz NOT NULL, decisions jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY(building_id, hash)
);
CREATE TABLE desk_journal (
  id text PRIMARY KEY, arrival_id text NOT NULL REFERENCES arrivals(id),
  building_id text NOT NULL, page_hash text,
  kind text NOT NULL CHECK(kind IN ('message','invite','arranged','not_about','settled')),
  context text NOT NULL,
  prior_outcome text NOT NULL DEFAULT '',
  left_out jsonb NOT NULL DEFAULT '[]',
  sequence bigserial NOT NULL,
  recorded_at timestamptz NOT NULL, recorded_by text NOT NULL DEFAULT '', undone_at timestamptz,
  FOREIGN KEY(building_id,page_hash) REFERENCES rule_pages(building_id,hash)
);
CREATE INDEX booking_messages ON desk_journal(arrival_id,recorded_at,sequence);
-- Immutable coverage of a shown copy; opening it records no delivery.
CREATE TABLE desk_drafts (
  id text PRIMARY KEY, arrival_id text NOT NULL REFERENCES arrivals(id),
  building_id text NOT NULL, copy jsonb NOT NULL
);
CREATE TABLE page_checks (
  id text PRIMARY KEY, building_id text NOT NULL, places jsonb NOT NULL,
  checked_at timestamptz
);
-- The time of an older send is real; its text and source version are unknown.
INSERT INTO desk_journal(id,arrival_id,building_id,page_hash,kind,context,recorded_at,recorded_by)
SELECT 'legacy:'||d.arrival_id||':'||d.context,d.arrival_id,a.building_id,NULL,
  CASE WHEN d.context='no-quiz' THEN 'invite' ELSE 'message' END,d.context,d.message_sent_at,d.sent_by
FROM desk_actions d JOIN arrivals a ON a.id=d.arrival_id WHERE d.message_sent_at IS NOT NULL;
INSERT INTO desk_journal(id,arrival_id,building_id,page_hash,kind,context,recorded_at,recorded_by)
SELECT 'legacy-closed:'||d.arrival_id||':'||d.context,d.arrival_id,a.building_id,NULL,
  CASE WHEN d.outcome IN ('arranged','not_about') THEN d.outcome ELSE 'settled' END,
  d.context,d.settled_at,d.settled_by
FROM desk_actions d JOIN arrivals a ON a.id=d.arrival_id WHERE d.settled_at IS NOT NULL;
