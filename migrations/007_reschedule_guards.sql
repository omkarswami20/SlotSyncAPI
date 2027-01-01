-- Moving a booking is an UPDATE, and the guards in 002, 003 and 006 only run on INSERT.
-- These two do the same check for a move, for both people and on either side of a booking.
-- `id != NEW.id`: a booking does not collide with the time it is moving away from.
BEGIN;

CREATE TRIGGER bookings_move_consultant_busy
BEFORE UPDATE OF start_at, end_at ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE id != NEW.id AND status = 'confirmed'
    AND (consultant_id = NEW.consultant_id OR customer_id = NEW.consultant_id)
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

CREATE TRIGGER bookings_move_customer_busy
BEFORE UPDATE OF start_at, end_at ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE id != NEW.id AND status = 'confirmed'
    AND (customer_id = NEW.customer_id OR consultant_id = NEW.customer_id)
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_BUSY');
END;

COMMIT;
