-- Additive extension of the existing registry/inbox/delivery worker.
-- Do not enable delivery or infer environments for historical devices.
ALTER TABLE client_push_tokens ALTER COLUMN portal_user_id DROP NOT NULL;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS staff_user_id varchar REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS broker_user_id integer REFERENCES broker_portal_users(id) ON DELETE CASCADE;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS environment varchar NOT NULL DEFAULT 'legacy';
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS firebase_project varchar;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS session_binding varchar;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS installation_id uuid;
ALTER TABLE client_push_tokens ADD COLUMN IF NOT EXISTS auth_version integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='client_push_single_owner' AND conrelid='client_push_tokens'::regclass) THEN
    ALTER TABLE client_push_tokens ADD CONSTRAINT client_push_single_owner CHECK
      (num_nonnulls(portal_user_id,staff_user_id,broker_user_id)=1);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS client_push_staff_idx ON client_push_tokens(staff_user_id,environment,active);
CREATE INDEX IF NOT EXISTS client_push_broker_idx ON client_push_tokens(broker_user_id,environment,active);
CREATE INDEX IF NOT EXISTS client_push_installation_idx ON client_push_tokens(environment,installation_id) WHERE active;

ALTER TABLE client_notifications ALTER COLUMN portal_user_id DROP NOT NULL;
ALTER TABLE client_notifications ALTER COLUMN carrier_id DROP NOT NULL;
ALTER TABLE client_notifications ALTER COLUMN submission_id DROP NOT NULL;
ALTER TABLE client_notifications ADD COLUMN IF NOT EXISTS broker_user_id integer REFERENCES broker_portal_users(id) ON DELETE CASCADE;
ALTER TABLE client_notifications ADD COLUMN IF NOT EXISTS broker_id integer REFERENCES brokers(id) ON DELETE CASCADE;
ALTER TABLE client_notifications ADD COLUMN IF NOT EXISTS destination varchar;
ALTER TABLE client_notifications ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS client_notification_broker_event_key ON client_notifications(broker_user_id,event_key);
CREATE INDEX IF NOT EXISTS client_notification_broker_inbox ON client_notifications(broker_user_id,id DESC);

ALTER TABLE client_push_deliveries ALTER COLUMN portal_user_id DROP NOT NULL;
ALTER TABLE client_push_deliveries ALTER COLUMN submission_id DROP NOT NULL;
ALTER TABLE client_push_deliveries ADD COLUMN IF NOT EXISTS unified boolean NOT NULL DEFAULT false;
ALTER TABLE client_push_deliveries ADD COLUMN IF NOT EXISTS environment varchar;
ALTER TABLE client_push_deliveries ADD COLUMN IF NOT EXISTS source_key varchar;
ALTER TABLE client_push_deliveries ADD COLUMN IF NOT EXISTS destination varchar;
ALTER TABLE client_push_deliveries ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
CREATE INDEX IF NOT EXISTS unified_push_ready ON client_push_deliveries(environment,state,next_attempt_at) WHERE unified;

CREATE TABLE IF NOT EXISTS notification_projection_receipts (
  source_key varchar PRIMARY KEY,
  projected_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notification_channel_preferences (
  principal varchar PRIMARY KEY,
  push_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notification_revoked_bindings (
  binding varchar PRIMARY KEY,
  revoked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notification_delivery_attempts (
  id serial PRIMARY KEY,
  delivery_id integer NOT NULL REFERENCES client_push_deliveries(id) ON DELETE CASCADE,
  lease_token uuid NOT NULL UNIQUE,
  outcome varchar NOT NULL,
  error_code varchar,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_attempt_history_idx ON notification_delivery_attempts(delivery_id,id);
CREATE INDEX IF NOT EXISTS notification_session_binding_idx ON sessions((encode(sha256(sid::bytea),'hex')));
-- Existing history is retained, not broadcast on activation. Future late commits
-- remain visible to the anti-join projector regardless of their numeric ID.
INSERT INTO notification_projection_receipts(source_key)
  SELECT 'staff/'||id FROM notifications ON CONFLICT DO NOTHING;
INSERT INTO notification_projection_receipts(source_key)
  SELECT 'customer/'||id FROM client_notifications ON CONFLICT DO NOTHING;
INSERT INTO notification_projection_receipts(source_key)
  SELECT 'business/ledger/'||id FROM event_ledger
  UNION ALL SELECT 'business/funding/'||id FROM client_funding_events
  UNION ALL SELECT 'business/client-note/'||id FROM client_submission_notes
  UNION ALL SELECT 'business/submission/'||id FROM carrier_submissions
  UNION ALL SELECT 'business/submission-document/'||id FROM carrier_submission_documents
  UNION ALL SELECT 'business/broker-note/'||id FROM broker_portal_notes
  UNION ALL SELECT 'business/ticket/'||id FROM service_ticket_status_history
  UNION ALL SELECT 'business/document-review/'||id FROM doc_reviews
  UNION ALL SELECT 'business/cash-application/'||id FROM payment_application_lines
  ON CONFLICT DO NOTHING;
