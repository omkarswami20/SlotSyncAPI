-- Scheduling: services, weekly availability and bookings.
-- Rule of thumb: every instant is stored as UTC milliseconds (INTEGER). A consultant's weekly
-- availability is stored as local wall-clock minutes plus one IANA time zone, so "Mon 09:00" stays
-- 09:00 across daylight-saving changes.

CREATE TABLE consultant_profiles (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  timezone   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE services (
  id               TEXT PRIMARY KEY,
  consultant_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 240 AND duration_minutes % 5 = 0),
  active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at       INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_services_consultant ON services(consultant_id);

CREATE TABLE availability_rules (
  id            TEXT PRIMARY KEY,
  consultant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday       INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 = Sunday
  start_minute  INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute    INTEGER NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  CHECK (end_minute > start_minute)
) STRICT;
CREATE INDEX idx_rules_consultant ON availability_rules(consultant_id, weekday);

-- Two rules of one consultant may not overlap on the same weekday.
CREATE TRIGGER availability_rules_no_overlap
BEFORE INSERT ON availability_rules
WHEN EXISTS (
  SELECT 1 FROM availability_rules
  WHERE consultant_id = NEW.consultant_id AND weekday = NEW.weekday
    AND start_minute < NEW.end_minute AND end_minute > NEW.start_minute
)
BEGIN
  SELECT RAISE(ABORT, 'RULE_OVERLAP');
END;

CREATE TABLE bookings (
  id            TEXT PRIMARY KEY,
  consultant_id TEXT NOT NULL REFERENCES users(id),
  customer_id   TEXT NOT NULL REFERENCES users(id),
  service_id    TEXT NOT NULL REFERENCES services(id),
  start_at      INTEGER NOT NULL, -- UTC ms
  end_at        INTEGER NOT NULL, -- UTC ms
  status        TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  cancelled_at  INTEGER,
  cancelled_by  TEXT REFERENCES users(id),
  created_at    INTEGER NOT NULL,
  CHECK (end_at > start_at),
  CHECK (consultant_id != customer_id)
) STRICT;
CREATE INDEX idx_bookings_consultant ON bookings(consultant_id, start_at);
CREATE INDEX idx_bookings_customer ON bookings(customer_id, start_at);

-- THE double-booking guard. The check and the insert happen inside one statement, and SQLite
-- allows a single writer at a time, so two concurrent requests for the same slot cannot both win.
-- Cancelled bookings free the slot.
CREATE TRIGGER bookings_no_overlap
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE consultant_id = NEW.consultant_id AND status = 'confirmed'
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

-- A cancelled booking can never be revived (it could collide with a newer booking).
CREATE TRIGGER bookings_no_revive
BEFORE UPDATE OF status ON bookings
WHEN OLD.status = 'cancelled' AND NEW.status != 'cancelled'
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CANCELLED');
END;
