-- Money is stored in paise (integers), never as fractions of a rupee.
ALTER TABLE services ADD COLUMN price_paise INTEGER NOT NULL DEFAULT 0 CHECK (price_paise >= 0);
-- Copied onto the booking, so a later price or rate change does not rewrite history.
ALTER TABLE bookings ADD COLUMN price_paise INTEGER NOT NULL DEFAULT 0 CHECK (price_paise >= 0);
ALTER TABLE bookings ADD COLUMN commission_paise INTEGER NOT NULL DEFAULT 0 CHECK (commission_paise >= 0);
