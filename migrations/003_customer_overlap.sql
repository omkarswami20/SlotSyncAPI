-- A customer cannot be in two sessions at once, even with different consultants.
-- Same technique as bookings_no_overlap: the check and the insert are one statement.
CREATE TRIGGER bookings_customer_no_overlap
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM bookings
  WHERE customer_id = NEW.customer_id AND status = 'confirmed'
    AND start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_BUSY');
END;
