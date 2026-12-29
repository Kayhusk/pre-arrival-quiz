-- What a guest said about the trip before the first question. NULL: never asked.
ALTER TABLE attempts ADD COLUMN stay jsonb;
-- How the desk closed a line. Lines from before this stay '' and read "Settled".
ALTER TABLE desk_actions ADD COLUMN outcome text NOT NULL DEFAULT '' CHECK (outcome IN ('','arranged','not_about','reopened'));
-- What was pressed last, so that the same press on a bad connection finds it done.
ALTER TABLE desk_actions ADD COLUMN last_action text NOT NULL DEFAULT '';
-- "That works for me" and "I need help with this", pressed after sending. The answers stay locked; this can change.
-- topic '' is the guest asking to be written to.
CREATE TABLE guest_replies (
  attempt_id text NOT NULL REFERENCES attempts(id), topic text NOT NULL,
  reply text NOT NULL CHECK (reply IN ('works','help')),
  said_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (attempt_id, topic)
);
