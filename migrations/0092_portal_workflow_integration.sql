-- Additive migration for Carrier & Broker Portal Workflow Integration
-- Adds dynamic billing fields, quarter-hour dump truck support, broker approval workflow,
-- optimistic concurrency, funded-record locks, and persistent field-level revision history.

ALTER TABLE brokers
  ADD COLUMN IF NOT EXISTS require_portal_ticket_approval boolean NOT NULL DEFAULT false;

ALTER TABLE carrier_submissions
  ADD COLUMN IF NOT EXISTS billing_method varchar(32) NOT NULL DEFAULT 'flat_rate',
  ADD COLUMN IF NOT EXISTS hours_worked numeric(8, 2),
  ADD COLUMN IF NOT EXISTS hourly_rate numeric(12, 2),
  ADD COLUMN IF NOT EXISTS quantity numeric(12, 2),
  ADD COLUMN IF NOT EXISTS unit_rate numeric(12, 2),
  ADD COLUMN IF NOT EXISTS gross_amount numeric(12, 2),
  ADD COLUMN IF NOT EXISTS broker_fee_percent numeric(6, 3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS broker_fee_fixed numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS broker_fee_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fuel_surcharge_percent numeric(6, 3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fuel_surcharge_fixed numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fuel_surcharge_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_amount numeric(12, 2),
  ADD COLUMN IF NOT EXISTS original_snapshot_json jsonb,
  ADD COLUMN IF NOT EXISTS revision_number integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS broker_approval_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS broker_approval_status varchar(32) NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS broker_reviewed_by integer REFERENCES broker_portal_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS broker_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS broker_notes text,
  ADD COLUMN IF NOT EXISTS last_modified_by_role varchar(32),
  ADD COLUMN IF NOT EXISTS last_modified_by_id varchar(120),
  ADD COLUMN IF NOT EXISTS last_modified_by_name varchar(200),
  ADD COLUMN IF NOT EXISTS last_modified_at timestamptz,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key varchar(120);

-- Backfill gross_amount and net_amount for existing submissions safely
UPDATE carrier_submissions
SET
  gross_amount = COALESCE(gross_amount, amount),
  net_amount = COALESCE(net_amount, amount),
  locked_at = CASE
    WHEN (status = 'funded' OR funding_status = 'funded') AND locked_at IS NULL
    THEN COALESCE(step_3_funded_at, submitted_at, now())
    ELSE locked_at
  END
WHERE gross_amount IS NULL OR net_amount IS NULL OR ((status = 'funded' OR funding_status = 'funded') AND locked_at IS NULL);

CREATE INDEX IF NOT EXISTS carrier_submissions_broker_approval_idx
  ON carrier_submissions (broker_id, broker_approval_status, id DESC);

CREATE UNIQUE INDEX IF NOT EXISTS carrier_submissions_carrier_idempotency_uidx
  ON carrier_submissions (carrier_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS submission_revisions (
  id serial PRIMARY KEY,
  submission_id integer NOT NULL REFERENCES carrier_submissions(id) ON DELETE CASCADE,
  revision_number integer NOT NULL,
  action varchar(64) NOT NULL,
  actor_role varchar(32) NOT NULL,
  actor_id varchar(120),
  actor_name varchar(200) NOT NULL,
  company_name varchar(255),
  reason text,
  outcome varchar(64),
  changed_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  previous_totals jsonb,
  revised_totals jsonb,
  snapshot_after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS submission_revisions_sub_rev_idx
  ON submission_revisions (submission_id, revision_number DESC, id DESC);
