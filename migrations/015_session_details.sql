-- What the two people of a booking tell each other before the session.
BEGIN;

ALTER TABLE bookings ADD COLUMN agenda TEXT CHECK (length(agenda) <= 1000);
-- The link is opened by the other person, so the database refuses anything but https as well.
ALTER TABLE bookings ADD COLUMN meeting_link TEXT
  CHECK (meeting_link LIKE 'https://%' AND length(meeting_link) <= 500);

-- Both are part of the calendar file, so a change of them counts too (see 014).
DROP TRIGGER bookings_calendar_changed;
CREATE TRIGGER bookings_calendar_changed
AFTER UPDATE OF start_at, end_at, status, agenda, meeting_link ON bookings
WHEN NEW.start_at != OLD.start_at OR NEW.end_at != OLD.end_at OR NEW.status != OLD.status
  OR NEW.agenda IS NOT OLD.agenda OR NEW.meeting_link IS NOT OLD.meeting_link
BEGIN
  UPDATE bookings SET calendar_sequence = calendar_sequence + 1 WHERE id = NEW.id;
END;

COMMIT;
