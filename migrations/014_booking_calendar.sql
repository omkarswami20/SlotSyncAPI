-- A calendar program replaces an event it knows when the same event comes back with a higher number.
-- A trigger counts, so that every way to change a booking is counted, also the ones added later.
BEGIN;

ALTER TABLE bookings ADD COLUMN calendar_sequence INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER bookings_calendar_changed
AFTER UPDATE OF start_at, end_at, status ON bookings
WHEN NEW.start_at != OLD.start_at OR NEW.end_at != OLD.end_at OR NEW.status != OLD.status
BEGIN
  UPDATE bookings SET calendar_sequence = calendar_sequence + 1 WHERE id = NEW.id;
END;

COMMIT;
