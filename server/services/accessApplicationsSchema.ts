/** Same DDL as migrations/0096_access_applications.sql (a test enforces it). */
export const ACCESS_APPLICATIONS_DDL = `-- Additive only: self-service carrier/broker access applications.
CREATE TABLE IF NOT EXISTS access_applications (
  id serial PRIMARY KEY,
  role varchar(10) NOT NULL CHECK (role IN ('carrier','broker')),
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  reference_hash varchar(64) NOT NULL UNIQUE,
  company_name varchar(200) NOT NULL,
  contact_name varchar(150) NOT NULL,
  email varchar(254) NOT NULL,
  phone varchar(40) NOT NULL,
  mc_number varchar(20) NOT NULL DEFAULT '',
  dot_number varchar(20) NOT NULL DEFAULT '',
  address varchar(200) NOT NULL,
  city varchar(100) NOT NULL,
  state varchar(2) NOT NULL,
  zip_code varchar(10) NOT NULL,
  fleet_size integer,
  website varchar(200),
  comments varchar(1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by varchar REFERENCES users(id) ON DELETE SET NULL,
  review_note varchar(1000),
  carrier_id integer REFERENCES clients(id) ON DELETE SET NULL,
  broker_id integer REFERENCES brokers(id) ON DELETE SET NULL,
  invitation_id integer REFERENCES external_access_invitations(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS access_applications_pending_email_idx
  ON access_applications(role, email) WHERE status='pending';
CREATE INDEX IF NOT EXISTS access_applications_queue_idx ON access_applications(status, role, id);
`;

export async function ensureAccessApplications(db: { query(text: string): Promise<unknown> }) {
  await db.query(ACCESS_APPLICATIONS_DDL);
}
