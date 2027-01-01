-- A consultant's own booking rules: minutes kept free around a session, and minimum notice.
BEGIN;

-- SQLite cannot drop a NOT NULL, so the table is rebuilt. Rules (and later the profile text) can be
-- saved before the time zone is known.
CREATE TABLE consultant_profiles_new (
  user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  timezone           TEXT,
  buffer_minutes     INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 120),
  min_notice_minutes INTEGER NOT NULL DEFAULT 0 CHECK (min_notice_minutes BETWEEN 0 AND 20160),
  updated_at         INTEGER NOT NULL
) STRICT;
INSERT INTO consultant_profiles_new (user_id, timezone, updated_at)
  SELECT user_id, timezone, updated_at FROM consultant_profiles;
DROP TABLE consultant_profiles;
ALTER TABLE consultant_profiles_new RENAME TO consultant_profiles;

-- The overlap guards (002, 003, 006, 007) let sessions touch. These two also keep the consultant's
-- buffer free, for a new and for a moved booking. They read the buffer at the moment of writing, so
-- neither two bookings nor a booking and a changed buffer can slip past each other.
CREATE TRIGGER bookings_buffer
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM consultant_profiles p
  JOIN bookings b ON b.consultant_id = p.user_id OR b.customer_id = p.user_id
  WHERE p.user_id = NEW.consultant_id AND p.buffer_minutes > 0 AND b.status = 'confirmed'
    AND b.start_at < NEW.end_at + p.buffer_minutes * 60000
    AND b.end_at > NEW.start_at - p.buffer_minutes * 60000
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

CREATE TRIGGER bookings_move_buffer
BEFORE UPDATE OF start_at, end_at ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM consultant_profiles p
  JOIN bookings b ON b.consultant_id = p.user_id OR b.customer_id = p.user_id
  WHERE p.user_id = NEW.consultant_id AND p.buffer_minutes > 0 AND b.status = 'confirmed'
    AND b.id != NEW.id
    AND b.start_at < NEW.end_at + p.buffer_minutes * 60000
    AND b.end_at > NEW.start_at - p.buffer_minutes * 60000
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

COMMIT;
