-- The Idempotency-Key of a booking request. It is written in the transaction of the booking, so a
-- repeated click or a request sent again after a lost answer finds the first booking.
CREATE TABLE booking_keys (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  fingerprint TEXT NOT NULL, -- hash of the request body: the same key with another body is refused
  booking_id  TEXT NOT NULL REFERENCES bookings(id),
  expires_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
) STRICT;

CREATE INDEX idx_booking_keys_expires ON booking_keys(expires_at);
