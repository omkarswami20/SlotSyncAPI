-- Consultants a customer saved. The pair is the key, so saving twice changes nothing.
CREATE TABLE favourites (
  customer_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consultant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (customer_id, consultant_id),
  CHECK (customer_id != consultant_id)
) STRICT;
