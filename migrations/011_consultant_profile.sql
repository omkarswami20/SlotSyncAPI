-- What a consultant tells customers about themselves. Empty until edited: then the text of the
-- approved application is used.
BEGIN;

ALTER TABLE consultant_profiles ADD COLUMN headline TEXT;
ALTER TABLE consultant_profiles ADD COLUMN bio TEXT;

-- Everybody who may appear to customers, with the text to show. One place for this rule, because the
-- catalog, the profile page and the search all need it.
CREATE VIEW listed_consultants AS
SELECT u.id, u.full_name,
       COALESCE(p.headline, a.headline) AS headline,
       COALESCE(p.bio, a.bio) AS bio
FROM users u
JOIN user_roles r ON r.user_id = u.id AND r.role = 'consultant'
LEFT JOIN consultant_profiles p ON p.user_id = u.id
LEFT JOIN consultant_applications a ON a.id = (
  SELECT id FROM consultant_applications
  WHERE user_id = u.id AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1)
WHERE u.status = 'active'
  AND EXISTS (SELECT 1 FROM services s WHERE s.consultant_id = u.id AND s.active = 1);

COMMIT;
