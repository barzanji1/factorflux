-- One aging alert per invoice and stage, even where old duplicates already exist
-- (so the unique index cannot be built). Existing rows are not changed.
-- Apply explicitly; the application never runs this itself. Safe to rerun.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION skip_duplicate_invoice_aging_alert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Serialize concurrent writers of the same invoice and stage until they commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice_aging_alert/' || NEW.invoice_id || '/' || NEW.alert_type, 0));
  IF EXISTS (SELECT 1 FROM invoice_aging_alerts WHERE invoice_id = NEW.invoice_id AND alert_type = NEW.alert_type) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

-- OR REPLACE (PostgreSQL 14+) avoids the exclusive lock DROP TRIGGER would take.
CREATE OR REPLACE TRIGGER invoice_aging_alert_once BEFORE INSERT ON invoice_aging_alerts
  FOR EACH ROW EXECUTE FUNCTION skip_duplicate_invoice_aging_alert();

COMMIT;
