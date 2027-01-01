-- Customers who wait for a full day. When a time becomes free, the first in line gets an offer: the
-- time is held for them for some minutes. The hold is a fact of the database: while it lasts nobody
-- else can book that time, and it ends at its moment, also when no program is running.
BEGIN;

CREATE TABLE waitlist_entries (
  seq              INTEGER PRIMARY KEY AUTOINCREMENT, -- the order of the line
  id               TEXT NOT NULL UNIQUE,
  customer_id      TEXT NOT NULL REFERENCES users(id),
  consultant_id    TEXT NOT NULL REFERENCES users(id),
  service_id       TEXT NOT NULL REFERENCES services(id),
  date             TEXT NOT NULL CHECK (length(date) = 10), -- YYYY-MM-DD in `timezone`
  timezone         TEXT NOT NULL, -- the consultant's, when the customer joined
  from_at          INTEGER NOT NULL, -- that day in UTC ms
  to_at            INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'waiting'
                   CHECK (status IN ('waiting', 'offered', 'booked', 'expired', 'left', 'closed')),
  offer_start_at   INTEGER,
  offer_end_at     INTEGER,
  offer_expires_at INTEGER,
  created_at       INTEGER NOT NULL,
  CHECK (to_at > from_at),
  CHECK (customer_id != consultant_id),
  CHECK (status != 'offered' OR (offer_start_at IS NOT NULL AND offer_end_at IS NOT NULL
         AND offer_expires_at IS NOT NULL AND offer_end_at > offer_start_at))
) STRICT;

CREATE UNIQUE INDEX uq_waitlist_once ON waitlist_entries(customer_id, service_id, date)
  WHERE status IN ('waiting', 'offered');
CREATE INDEX idx_waitlist_consultant ON waitlist_entries(consultant_id, status);
CREATE INDEX idx_waitlist_customer ON waitlist_entries(customer_id, status);
CREATE INDEX idx_waitlist_status ON waitlist_entries(status, offer_expires_at);

-- The one definition of a hold. It compares with the clock of the database at every use.
CREATE VIEW held_slots AS
SELECT id AS entry_id, consultant_id, customer_id, offer_start_at AS start_at, offer_end_at AS end_at
FROM waitlist_entries
WHERE status = 'offered'
  AND offer_expires_at > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER);

-- Nobody else can book a held time, or move a session there, and the consultant cannot fill it by
-- attending a session somewhere else. The buffer counts, or the offer could not be booked.
CREATE TRIGGER bookings_held
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM held_slots h LEFT JOIN consultant_profiles p ON p.user_id = h.consultant_id
  WHERE h.consultant_id IN (NEW.consultant_id, NEW.customer_id) AND h.customer_id != NEW.customer_id
    AND h.start_at < NEW.end_at + COALESCE(p.buffer_minutes, 0) * 60000
    AND h.end_at > NEW.start_at - COALESCE(p.buffer_minutes, 0) * 60000
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

CREATE TRIGGER bookings_move_held
BEFORE UPDATE OF start_at, end_at ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM held_slots h LEFT JOIN consultant_profiles p ON p.user_id = h.consultant_id
  WHERE h.consultant_id IN (NEW.consultant_id, NEW.customer_id) AND h.customer_id != NEW.customer_id
    AND h.start_at < NEW.end_at + COALESCE(p.buffer_minutes, 0) * 60000
    AND h.end_at > NEW.start_at - COALESCE(p.buffer_minutes, 0) * 60000
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

-- The other direction: only a time that is really free can be offered, and only once.
CREATE TRIGGER waitlist_offer_slot_free
BEFORE UPDATE OF status, offer_start_at, offer_end_at ON waitlist_entries
WHEN NEW.status = 'offered' AND EXISTS (
  SELECT 1 FROM (
    SELECT start_at, end_at FROM bookings
    WHERE status = 'confirmed'
      AND (consultant_id = NEW.consultant_id OR customer_id = NEW.consultant_id)
    UNION ALL
    SELECT start_at, end_at FROM held_slots
    WHERE consultant_id = NEW.consultant_id AND entry_id != NEW.id
  ) busy
  LEFT JOIN consultant_profiles p ON p.user_id = NEW.consultant_id
  WHERE busy.start_at < NEW.offer_end_at + COALESCE(p.buffer_minutes, 0) * 60000
    AND busy.end_at > NEW.offer_start_at - COALESCE(p.buffer_minutes, 0) * 60000
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

CREATE TRIGGER waitlist_offer_customer_free
BEFORE UPDATE OF status, offer_start_at, offer_end_at ON waitlist_entries
WHEN NEW.status = 'offered' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE status = 'confirmed' AND (customer_id = NEW.customer_id OR consultant_id = NEW.customer_id)
    AND start_at < NEW.offer_end_at AND end_at > NEW.offer_start_at
)
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_BUSY');
END;

-- An entry starts at the end of the line, and a finished one stays finished.
CREATE TRIGGER waitlist_starts_waiting
BEFORE INSERT ON waitlist_entries
WHEN NEW.status != 'waiting'
BEGIN
  SELECT RAISE(ABORT, 'WAITLIST_STATUS');
END;

CREATE TRIGGER waitlist_no_revive
BEFORE UPDATE OF status ON waitlist_entries
WHEN OLD.status NOT IN ('waiting', 'offered') AND NEW.status != OLD.status
BEGIN
  SELECT RAISE(ABORT, 'WAITLIST_STATUS');
END;

-- Whoever has a session of that service on that day is done waiting. This also releases the hold.
CREATE TRIGGER bookings_end_waiting
AFTER INSERT ON bookings
WHEN NEW.status = 'confirmed'
BEGIN
  UPDATE waitlist_entries SET status = 'booked'
  WHERE customer_id = NEW.customer_id AND service_id = NEW.service_id
    AND status IN ('waiting', 'offered') AND from_at <= NEW.start_at AND to_at > NEW.start_at;
END;

CREATE TRIGGER bookings_move_end_waiting
AFTER UPDATE OF start_at ON bookings
WHEN NEW.status = 'confirmed'
BEGIN
  UPDATE waitlist_entries SET status = 'booked'
  WHERE customer_id = NEW.customer_id AND service_id = NEW.service_id
    AND status IN ('waiting', 'offered') AND from_at <= NEW.start_at AND to_at > NEW.start_at;
END;

-- Nothing to wait for any more.
CREATE TRIGGER waitlist_account_suspended
AFTER UPDATE OF status ON users
WHEN NEW.status = 'suspended'
BEGIN
  UPDATE waitlist_entries SET status = 'closed'
  WHERE (customer_id = NEW.id OR consultant_id = NEW.id) AND status IN ('waiting', 'offered');
END;

CREATE TRIGGER waitlist_service_deactivated
AFTER UPDATE OF active ON services
WHEN NEW.active = 0
BEGIN
  UPDATE waitlist_entries SET status = 'closed'
  WHERE service_id = NEW.id AND status IN ('waiting', 'offered');
END;

COMMIT;
