-- Additive only. Apply to the confirmed development target; no startup DDL.
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS user_id text;
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS user_role text;
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS consented_at timestamptz;
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE sms_consents ADD COLUMN IF NOT EXISTS disclosure_version text;
ALTER TABLE sms_suppressions ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT 'legacy';
-- Preserve documented staff-recorded evidence without inventing customer opt-in.
UPDATE sms_consents SET
 user_id=coalesce(user_id,evidence->>'actorId'),
 user_role=coalesce(user_role,CASE WHEN evidence->>'actorId' IS NOT NULL THEN 'staff' END),
 source=coalesce(source,evidence->>'source'),
 disclosure_version=coalesce(disclosure_version,evidence->>'disclosureVersion'),
 consented_at=coalesce(consented_at,CASE WHEN state='granted' AND evidence->>'actorId' IS NOT NULL THEN updated_at END),
 withdrawn_at=coalesce(withdrawn_at,CASE WHEN state='revoked' THEN updated_at END)
WHERE contact_key NOT LIKE 'portal:%';
