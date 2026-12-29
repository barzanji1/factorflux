-- Removes the guard. No rows are touched; duplicate alerts will start again.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS invoice_aging_alert_once ON invoice_aging_alerts;
DROP FUNCTION IF EXISTS skip_duplicate_invoice_aging_alert();
COMMIT;
