BEGIN;
CREATE TABLE IF NOT EXISTS client_notifications (
  id serial PRIMARY KEY,
  event_key varchar NOT NULL,
  portal_user_id integer NOT NULL REFERENCES carrier_portal_users(id) ON DELETE CASCADE,
  carrier_id integer NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  submission_id integer NOT NULL REFERENCES carrier_submissions(id) ON DELETE CASCADE,
  title varchar NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (portal_user_id, event_key)
);
CREATE INDEX IF NOT EXISTS client_notifications_inbox_idx
  ON client_notifications (portal_user_id, carrier_id, id DESC);
-- Preserve previous events where delivery jobs exist; one inbox item per event,
-- not per registered device. Never infer ownership from a reassigned account.
INSERT INTO client_notifications(event_key,portal_user_id,carrier_id,submission_id,title,body,created_at)
SELECT DISTINCT ON (d.portal_user_id,regexp_replace(d.dedupe_key,'/[0-9]+$',''))
  regexp_replace(d.dedupe_key,'/[0-9]+$',''),d.portal_user_id,s.carrier_id,d.submission_id,d.title,d.body,d.created_at
FROM client_push_deliveries d
JOIN carrier_submissions s ON s.id=d.submission_id AND s.portal_user_id=d.portal_user_id
JOIN carrier_portal_users u ON u.id=d.portal_user_id AND u.carrier_id=s.carrier_id
ORDER BY d.portal_user_id,regexp_replace(d.dedupe_key,'/[0-9]+$',''),d.id
ON CONFLICT (portal_user_id,event_key) DO NOTHING;
COMMIT;
