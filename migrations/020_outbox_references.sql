-- A message can be about a waitlist entry too, so the outbox no longer points at bookings only.
-- delivered_at: delivered rows hold names, addresses and texts, and are deleted after a while.
-- SQLite cannot drop a foreign key, so the table is rebuilt. The seq numbers stay the same.
BEGIN;

CREATE TABLE outbox_new (
  seq             INTEGER PRIMARY KEY AUTOINCREMENT, -- the order of delivery within a reference
  reference_id    TEXT NOT NULL, -- the booking or the waitlist entry
  kind            TEXT NOT NULL CHECK (kind IN ('send', 'cancel_reminders')),
  payload         TEXT NOT NULL, -- the JSON request body, fixed here so that every retry is the same
  idempotency_key TEXT NOT NULL UNIQUE,
  correlation_id  TEXT NOT NULL, -- id of the HTTP request that caused the change
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'dead')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  expires_at      INTEGER, -- not worth sending after this moment
  last_error      TEXT,
  created_at      INTEGER NOT NULL,
  delivered_at    INTEGER
) STRICT;

-- When an old row was delivered is not known. It was soon after it was written.
INSERT INTO outbox_new (seq, reference_id, kind, payload, idempotency_key, correlation_id, status,
                        attempts, next_attempt_at, expires_at, last_error, created_at, delivered_at)
  SELECT seq, booking_id, kind, payload, idempotency_key, correlation_id, status,
         attempts, next_attempt_at, expires_at, last_error, created_at,
         CASE status WHEN 'delivered' THEN created_at END
  FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_new RENAME TO outbox;

CREATE INDEX idx_outbox_pending ON outbox(reference_id, seq) WHERE status = 'pending';
CREATE INDEX idx_outbox_delivered ON outbox(delivered_at) WHERE status = 'delivered';
CREATE INDEX idx_outbox_dead ON outbox(created_at) WHERE status = 'dead';

COMMIT;
