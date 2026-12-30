-- Closes the last ways to be in two sessions at once, and lets the platform cancel a booking.
BEGIN;

-- Why a booking was cancelled, when it was not simply one of the two people.
ALTER TABLE bookings ADD COLUMN cancel_reason TEXT;

-- A person can be a consultant in one booking and the customer in another. 002 and 003 compare
-- consultants with consultants and customers with customers; these two compare across the roles.
CREATE TRIGGER bookings_consultant_busy_as_customer
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE customer_id = NEW.consultant_id AND status = 'confirmed'
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN');
END;

CREATE TRIGGER bookings_customer_busy_as_consultant
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE consultant_id = NEW.customer_id AND status = 'confirmed'
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_BUSY');
END;

-- A booking that races with a suspension must not slip in after the bookings were cancelled.
CREATE TRIGGER bookings_consultant_active
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM users WHERE id = NEW.consultant_id AND status != 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'CONSULTANT_INACTIVE');
END;

-- The catalog shows each consultant's approved headline.
CREATE INDEX idx_applications_user ON consultant_applications(user_id, status);

COMMIT;
