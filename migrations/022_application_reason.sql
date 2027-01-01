-- An applicant learns why the answer was no.
ALTER TABLE consultant_applications ADD COLUMN rejection_reason TEXT
  CHECK (rejection_reason IS NULL OR (status = 'rejected' AND length(rejection_reason) BETWEEN 1 AND 500));

-- A service can be edited now. An offer holds a time of the old length, so the person goes back to
-- their place in the line and gets a new offer that fits.
CREATE TRIGGER waitlist_service_length
AFTER UPDATE OF duration_minutes ON services
WHEN NEW.duration_minutes != OLD.duration_minutes
BEGIN
  UPDATE waitlist_entries SET status = 'waiting' WHERE service_id = NEW.id AND status = 'offered';
END;
