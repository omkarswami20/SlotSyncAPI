-- One review per session. The booking is the key, so a second review of it cannot exist, and the
-- consultant and the customer are looked up there instead of being stored twice.
BEGIN;

CREATE TABLE reviews (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    TEXT CHECK (length(comment) <= 1000),
  created_at INTEGER NOT NULL
) STRICT;

-- The view of 011, now with the rating.
DROP VIEW listed_consultants;
CREATE VIEW listed_consultants AS
SELECT u.id, u.full_name,
       COALESCE(p.headline, a.headline) AS headline,
       COALESCE(p.bio, a.bio) AS bio,
       (SELECT ROUND(AVG(r.rating), 1) FROM bookings b JOIN reviews r ON r.booking_id = b.id
        WHERE b.consultant_id = u.id) AS rating_average,
       (SELECT COUNT(*) FROM bookings b JOIN reviews r ON r.booking_id = b.id
        WHERE b.consultant_id = u.id) AS rating_count
FROM users u
JOIN user_roles r ON r.user_id = u.id AND r.role = 'consultant'
LEFT JOIN consultant_profiles p ON p.user_id = u.id
LEFT JOIN consultant_applications a ON a.id = (
  SELECT id FROM consultant_applications
  WHERE user_id = u.id AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1)
WHERE u.status = 'active'
  AND EXISTS (SELECT 1 FROM services s WHERE s.consultant_id = u.id AND s.active = 1);

COMMIT;
