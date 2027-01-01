-- Messages about bookings that still have to reach the notification service. A row is written in
-- the same transaction as the booking change, so a change and its messages cannot be separated.
CREATE TABLE outbox (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT, -- the order of delivery within a booking
  booking_id      TEXT NOT NULL REFERENCES bookings(id),
  kind            TEXT NOT NULL CHECK (kind IN ('send', 'cancel_reminders')),
  payload         TEXT NOT NULL, -- the JSON request body, fixed here so that every retry is the same
  idempotency_key TEXT NOT NULL UNIQUE,
  correlation_id  TEXT NOT NULL, -- id of the HTTP request that caused the change
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  expires_at      INTEGER, -- a reminder is useless once the session has started
  last_error      TEXT,
  created_at      INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_outbox_pending ON outbox(booking_id, seq) WHERE status = 'pending';
