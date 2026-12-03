-- User closed Phase 1 and assigned the two uncertain outcomes to manual review.
-- Explicitly authorized resumption; do not send/retry email from this migration.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='5s';
SET LOCAL idle_in_transaction_session_timeout='10s';
DO $resume$
DECLARE
  target record;
  before_fields jsonb;
  changed integer;
BEGIN
  IF current_setting('factorflux.collections_resume_approved',true)
    IS DISTINCT FROM 'phase1-closed-manual-provider-review' THEN
    RAISE EXCEPTION 'Explicit authorization to resume collections is required';
  END IF;
  IF NOT pg_try_advisory_xact_lock(82651074) THEN
    RAISE EXCEPTION 'Collections worker transaction is active; resume not applied';
  END IF;
  LOCK TABLE public.broker_collection_settings IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  FOR target IN SELECT * FROM (VALUES
    ('broker_collection_settings','id'),('broker_collection_states','invoice_id'),
    ('broker_collection_events','id')
  ) AS expected(name,key_column) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint p JOIN pg_attribute a
      ON a.attrelid=p.conrelid AND p.conkey=ARRAY[a.attnum]
      WHERE p.conrelid=format('public.%I',target.name)::regclass AND p.contype='p'
        AND p.convalidated AND NOT p.condeferrable AND a.attname=target.key_column) THEN
      RAISE EXCEPTION 'Required collections primary key not restored: %',target.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_index i
    WHERE i.indexrelid=to_regclass('public.broker_collection_event_step_unique')
      AND i.indrelid='public.broker_collection_events'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready
      AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=3
      AND (SELECT array_agg(a.attname::text ORDER BY k.pos)
        FROM unnest(i.indkey::smallint[]) WITH ORDINALITY k(num,pos)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num)
          =ARRAY['invoice_id','generation','step']) THEN
    RAISE EXCEPTION 'Required collections event-step index not restored';
  END IF;
  IF (SELECT count(*) FROM public.broker_collection_settings)<>1
    OR EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE id<>1 OR enabled IS DISTINCT FROM false)
    OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.broker_collection_settings'::regclass AND NOT tgisinternal)
    OR EXISTS (SELECT 1 FROM pg_rewrite WHERE ev_class='public.broker_collection_settings'::regclass) THEN
    RAISE EXCEPTION 'Unexpected settings state or update side effects';
  END IF;
  SELECT to_jsonb(s)-'enabled' INTO before_fields FROM public.broker_collection_settings s;
  UPDATE public.broker_collection_settings SET enabled=true WHERE id=1;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 OR before_fields IS DISTINCT FROM
    (SELECT to_jsonb(s)-'enabled' FROM public.broker_collection_settings s)
    OR NOT (SELECT enabled FROM public.broker_collection_settings WHERE id=1) THEN
    RAISE EXCEPTION 'Resume validation failed; rollback required';
  END IF;
END
$resume$;
COMMIT;
