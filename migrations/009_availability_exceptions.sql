-- One calendar date on which a consultant does not follow the weekly hours.
-- No rows in availability_exception_hours for it: the whole day is blocked.
BEGIN;

CREATE TABLE availability_exceptions (
  id            TEXT PRIMARY KEY,
  consultant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date          TEXT NOT NULL CHECK (length(date) = 10), -- YYYY-MM-DD in the consultant's time zone
  created_at    INTEGER NOT NULL,
  UNIQUE (consultant_id, date)
) STRICT;

CREATE TABLE availability_exception_hours (
  exception_id TEXT NOT NULL REFERENCES availability_exceptions(id) ON DELETE CASCADE,
  start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute   INTEGER NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  PRIMARY KEY (exception_id, start_minute),
  CHECK (end_minute > start_minute)
) STRICT;

COMMIT;
