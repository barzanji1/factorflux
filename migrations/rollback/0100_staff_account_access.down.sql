-- Redeploy the previous code FIRST. Dropping the expiry column removes every expiration,
-- so suspend time-limited accounts before running this.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS staff_invitations;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_type_check;
ALTER TABLE users DROP COLUMN IF EXISTS account_type;
ALTER TABLE users DROP COLUMN IF EXISTS access_expires_at;
COMMIT;
