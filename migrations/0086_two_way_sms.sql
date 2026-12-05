-- Additive SMS-only migration. No financial/authentication tables changed.
-- Apply to the confirmed development database first. Never run on startup.
CREATE TABLE IF NOT EXISTS sms_consents (
 id text PRIMARY KEY, environment text NOT NULL, entity_type text NOT NULL,
 entity_id integer NOT NULL, contact_key text NOT NULL, phone text NOT NULL,
 contact_name text NOT NULL, state text NOT NULL, evidence jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_consent_binding ON sms_consents(environment,entity_type,entity_id,contact_key,phone);
CREATE INDEX IF NOT EXISTS sms_consent_phone ON sms_consents(environment,phone);
CREATE TABLE IF NOT EXISTS sms_suppressions (
 id text PRIMARY KEY, environment text NOT NULL, phone text NOT NULL,
 state text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_suppression_phone ON sms_suppressions(environment,phone);
CREATE TABLE IF NOT EXISTS sms_messages (
 id text PRIMARY KEY, environment text NOT NULL, entity_type text, entity_id integer,
 contact_key text, contact_name text, phone text NOT NULL, sender text NOT NULL,
 direction text NOT NULL, body text NOT NULL, actor_id text, fingerprint text,
 idempotency_key text, provider_sid text, status text NOT NULL, template text, payout_id integer,
 attempts integer NOT NULL DEFAULT 0, lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sms_message_provider ON sms_messages(environment,provider_sid);
CREATE UNIQUE INDEX IF NOT EXISTS sms_message_idempotency ON sms_messages(environment,actor_id,idempotency_key);
CREATE INDEX IF NOT EXISTS sms_message_history ON sms_messages(environment,entity_type,entity_id,created_at);
CREATE INDEX IF NOT EXISTS sms_message_queue ON sms_messages(environment,status,next_attempt_at);
CREATE TABLE IF NOT EXISTS sms_events (
 id text PRIMARY KEY, environment text NOT NULL, message_id text, actor_id text,
 action text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_event_history ON sms_events(environment,message_id,created_at);
