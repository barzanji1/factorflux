-- Manual stabilization operation; not application startup code.
-- Authorized scope: pause collections only. No repair or email resumption.
-- Both observed deployed worker revisions honor this shared flag/advisory key.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='5s';
SET LOCAL idle_in_transaction_session_timeout='10s';
DO $pause$
DECLARE
  before_fields jsonb;
  after_fields jsonb;
  changed integer;
BEGIN
  IF current_setting('factorflux.stabilization_pause_approved',true)
      IS DISTINCT FROM 'phase1-user-authorized' THEN
    RAISE EXCEPTION 'Collections pause requires explicit stabilization authorization';
  END IF;
  IF NOT pg_try_advisory_xact_lock(82651074) THEN
    RAISE EXCEPTION 'Collections send transaction is still active; pause not applied';
  END IF;
  LOCK TABLE public.broker_collection_settings IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  IF NOT EXISTS (SELECT 1 FROM pg_class
    WHERE oid='public.broker_collection_settings'::regclass AND relkind='r'
      AND NOT relispartition AND NOT relrowsecurity AND NOT relforcerowsecurity)
    OR EXISTS (SELECT 1 FROM pg_trigger
      WHERE tgrelid='public.broker_collection_settings'::regclass AND NOT tgisinternal)
    OR EXISTS (SELECT 1 FROM pg_rewrite WHERE ev_class='public.broker_collection_settings'::regclass)
    OR EXISTS (SELECT 1 FROM pg_inherits
      WHERE inhrelid='public.broker_collection_settings'::regclass
        OR inhparent='public.broker_collection_settings'::regclass) THEN
    RAISE EXCEPTION 'Unexpected collections settings relation/side effects';
  END IF;
  IF (SELECT count(*) FROM public.broker_collection_settings)<>2
    OR (SELECT count(DISTINCT to_jsonb(s)) FROM public.broker_collection_settings s)<>1
    OR EXISTS (SELECT 1 FROM public.broker_collection_settings
      WHERE id IS DISTINCT FROM 1 OR enabled IS DISTINCT FROM true) THEN
    RAISE EXCEPTION 'Settings no longer match the reviewed enabled duplicate pair';
  END IF;
  SELECT jsonb_agg(to_jsonb(s)-'enabled' ORDER BY (to_jsonb(s)-'enabled')::text)
    INTO before_fields FROM public.broker_collection_settings s;
  UPDATE public.broker_collection_settings SET enabled=false WHERE id=1;
  GET DIAGNOSTICS changed=ROW_COUNT;
  SELECT jsonb_agg(to_jsonb(s)-'enabled' ORDER BY (to_jsonb(s)-'enabled')::text)
    INTO after_fields FROM public.broker_collection_settings s;
  IF changed<>2 OR before_fields IS DISTINCT FROM after_fields
    OR EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE enabled IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Pause validation failed; all flag changes must roll back';
  END IF;
END
$pause$;
COMMIT;
