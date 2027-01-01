-- Who did what as an admin. Rows can be added and read, and nothing else: the triggers stop every
-- statement that would change one, also SQL that somebody types by hand.
BEGIN;

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  actor_id   TEXT NOT NULL REFERENCES users(id),
  action     TEXT NOT NULL,
  target_id  TEXT NOT NULL,            -- the application, account or notification
  user_id    TEXT REFERENCES users(id), -- the person it was about, if it is known
  request_id TEXT NOT NULL              -- finds the same request in the server log
) STRICT;

CREATE INDEX audit_log_by_time ON audit_log (created_at);
CREATE INDEX audit_log_by_action ON audit_log (action, created_at);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_READ_ONLY');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_READ_ONLY');
END;

-- INSERT OR REPLACE deletes the old row without running the delete trigger.
CREATE TRIGGER audit_log_no_replace BEFORE INSERT ON audit_log
WHEN EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_READ_ONLY');
END;

COMMIT;
