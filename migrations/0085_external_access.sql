-- Additive only. Apply to an explicitly approved database, never at startup.
BEGIN;
ALTER TABLE carrier_portal_users ADD COLUMN IF NOT EXISTS access_invited_at timestamptz;
ALTER TABLE carrier_portal_users ADD COLUMN IF NOT EXISTS auth_version integer NOT NULL DEFAULT 0;
ALTER TABLE broker_portal_users ADD COLUMN IF NOT EXISTS access_invited_at timestamptz;
ALTER TABLE broker_portal_users ADD COLUMN IF NOT EXISTS auth_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS external_access_invitations (
  id serial PRIMARY KEY,
  role varchar(10) NOT NULL CHECK (role IN ('carrier','broker')),
  carrier_id integer REFERENCES clients(id),
  broker_id integer REFERENCES brokers(id),
  email varchar(254) NOT NULL CHECK (email=lower(btrim(email))),
  token_hash varchar(64) NOT NULL UNIQUE,
  created_by varchar NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  generation integer NOT NULL DEFAULT 1,
  carrier_user_id integer REFERENCES carrier_portal_users(id),
  broker_user_id integer REFERENCES broker_portal_users(id),
  delivery_status varchar(20) NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','sent','failed','disabled')),
  CHECK ((role='carrier' AND carrier_id IS NOT NULL AND broker_id IS NULL AND broker_user_id IS NULL)
      OR (role='broker' AND broker_id IS NOT NULL AND carrier_id IS NULL AND carrier_user_id IS NULL)),
  CHECK (expires_at>created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS external_access_open_email_idx ON external_access_invitations(email)
  WHERE redeemed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS external_access_company_idx ON external_access_invitations(role,carrier_id,broker_id,id);
CREATE TABLE IF NOT EXISTS external_password_resets (
  token_hash varchar(64) PRIMARY KEY,
  role varchar(10) NOT NULL CHECK (role IN ('carrier','broker')),
  account_id integer NOT NULL,
  credential_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS external_password_resets_account_idx ON external_password_resets(role,account_id);
CREATE TABLE IF NOT EXISTS client_revoked_tokens (
  token_hash varchar(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS external_access_audit (
  id bigserial PRIMARY KEY,
  event varchar(60) NOT NULL,
  staff_id varchar REFERENCES users(id) ON DELETE SET NULL,
  role varchar(10) NOT NULL CHECK (role IN ('carrier','broker')),
  company_id integer NOT NULL,
  account_id integer,
  invitation_id integer REFERENCES external_access_invitations(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_access_audit_company_idx ON external_access_audit(role,company_id,created_at);
COMMIT;
