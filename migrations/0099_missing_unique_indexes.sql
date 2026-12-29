-- Unique indexes declared in shared/schema.ts that the live database lacks.
-- Run with: psql -X -v ON_ERROR_STOP=1 -f <this file>
-- Never inside a transaction (no --single-transaction): the indexes are built
-- CONCURRENTLY so reads and writes continue. Safe to rerun.
SET lock_timeout = '5s';

-- An interrupted or failed concurrent build leaves an unusable index behind
-- that IF NOT EXISTS would silently accept. Remove only those.
DO $$
DECLARE leftover regclass;
BEGIN
  FOR leftover IN SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid AND indexrelid IN (
    to_regclass('bulk_invoice_items_business_key_unique'), to_regclass('carrier_portal_users_email_unique'),
    to_regclass('chat_channels_direct_key_unique'), to_regclass('client_email_logs_request_id_unique'))
  LOOP EXECUTE format('DROP INDEX %s', leftover); END LOOP;
END $$;

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS bulk_invoice_items_business_key_unique ON bulk_invoice_items (business_key);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS carrier_portal_users_email_unique ON carrier_portal_users (email);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS chat_channels_direct_key_unique ON chat_channels (direct_key);
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS client_email_logs_request_id_unique ON client_email_logs (request_id);

-- Fail loudly unless all four exist, are valid and cover the intended column.
DO $$
DECLARE good int;
BEGIN
  SELECT count(*) INTO good FROM (VALUES
    ('bulk_invoice_items_business_key_unique','bulk_invoice_items','business_key'),
    ('carrier_portal_users_email_unique','carrier_portal_users','email'),
    ('chat_channels_direct_key_unique','chat_channels','direct_key'),
    ('client_email_logs_request_id_unique','client_email_logs','request_id')) AS want(idx,tbl,col)
  JOIN pg_index i ON i.indexrelid = to_regclass(want.idx) AND i.indrelid = to_regclass(want.tbl)
    AND i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indnkeyatts = 1
  JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0] AND a.attname = want.col;
  IF good <> 4 THEN RAISE EXCEPTION 'Expected 4 valid unique indexes, found %', good; END IF;
END $$;
