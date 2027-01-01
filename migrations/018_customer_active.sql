-- Suspending a customer cancels the sessions they booked. A booking that races with the suspension
-- must not slip in afterwards (006 does the same for a suspended consultant).
CREATE TRIGGER bookings_customer_active
BEFORE INSERT ON bookings
WHEN NEW.status = 'confirmed' AND EXISTS (
  SELECT 1 FROM users WHERE id = NEW.customer_id AND status != 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'CUSTOMER_INACTIVE');
END;
