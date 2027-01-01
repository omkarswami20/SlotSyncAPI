-- Everybody's own time zone, for the times in their messages. Empty until the browser tells it.
-- consultant_profiles.timezone stays what it is: the zone of a consultant's working hours.
ALTER TABLE users ADD COLUMN timezone TEXT;
