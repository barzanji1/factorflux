-- Staff account type, optional access expiration and staff invitation links.
-- Additive and safe to rerun. Apply BEFORE releasing the code that reads these columns:
--   psql -X -v ON_ERROR_STOP=1 -f <this file>
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type varchar NOT NULL DEFAULT 'staff';
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at timestamptz;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_type_check;
ALTER TABLE users ADD CONSTRAINT users_account_type_check CHECK (account_type IN ('staff','demo'));

CREATE TABLE IF NOT EXISTS staff_invitations (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash varchar(64) NOT NULL UNIQUE,
  created_by varchar NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  delivery_status varchar(20) NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS staff_invitations_user_idx ON staff_invitations (user_id, id);
COMMIT;
