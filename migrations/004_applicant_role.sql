-- "applicant": registered to be a consultant, waiting for an admin's approval.
-- SQLite cannot change a CHECK constraint, so the table is rebuilt.
BEGIN;
CREATE TABLE user_roles_new (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role    TEXT NOT NULL CHECK (role IN ('customer', 'applicant', 'consultant', 'admin')),
  PRIMARY KEY (user_id, role)
) STRICT;
INSERT INTO user_roles_new (user_id, role) SELECT user_id, role FROM user_roles;
DROP TABLE user_roles;
ALTER TABLE user_roles_new RENAME TO user_roles;
COMMIT;
