-- Manual controlled stabilization repair, authorized by the stabilization brief.
-- Derived from docs/reviews/collections-repair.review.sql; original stays rollback-only.
-- Requires the accepted recovery point verified currently available, migration
-- 0065's shared pause/drain, and reviewed uncertain sends. Do not resume mail here.
-- Adds a locked-table disabled check; otherwise retains the reviewed SQL body.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
SET LOCAL idle_in_transaction_session_timeout = '10s';

DO $guard$
BEGIN
  IF current_setting('factorflux.reviewed_collections_repair', true)
      IS DISTINCT FROM 'approved-after-backup-and-worker-drain' THEN
    RAISE EXCEPTION 'REVIEW ONLY: separate execution approval, recovery verification and worker drain required';
  END IF;
  -- Current application worker uses this same transaction-scoped advisory key.
  -- Older releases/manual writers still require the external pause/drain.
  IF NOT pg_try_advisory_xact_lock(82651074) THEN
    RAISE EXCEPTION 'Collections worker transaction is still active; do not proceed';
  END IF;
END
$guard$;

-- Do not use these locks as a substitute for stopping external email sends.
-- NOWAIT aborts rather than queuing an exclusive lock behind live traffic.
LOCK TABLE public.broker_collection_settings,
           public.broker_collection_states,
           public.broker_collection_events IN ACCESS EXCLUSIVE MODE NOWAIT;

DO $schema$
DECLARE
  target record;
  actual_columns text[];
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('broker_collection_settings', ARRAY['id','enabled','mode','next_send_at','updated_by','updated_at']),
    ('broker_collection_states', ARRAY['invoice_id','generation','phase','mode','paused','funded_at',
      'vp_confirmed_at','paid_at','vp_attempts','rps_attempts','last_sent_at','next_action_at',
      'escalated_phase','last_error','updated_at']),
    ('broker_collection_events', ARRAY['id','invoice_id','generation','step','phase','mode','outcome',
      'scheduled_at','occurred_at','recipient','provider_message_id','error','details'])
  ) AS targets(name, expected_columns) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=target.name AND c.relkind='r'
        AND NOT c.relispartition AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity) THEN
      RAISE EXCEPTION 'Unexpected relation kind or row-security policy: %', target.name;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid=format('public.%I',target.name)::regclass
        OR inhparent=format('public.%I',target.name)::regclass)
      OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=format('public.%I',target.name)::regclass AND NOT tgisinternal)
      OR EXISTS (SELECT 1 FROM pg_rewrite WHERE ev_class=format('public.%I',target.name)::regclass)
      OR EXISTS (SELECT 1 FROM pg_constraint WHERE confrelid=format('public.%I',target.name)::regclass)
    THEN
      RAISE EXCEPTION 'Unexpected inheritance, trigger, rule or incoming reference: %', target.name;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid=format('public.%I',target.name)::regclass AND contype='p') THEN
      RAISE EXCEPTION 'Primary key already present; obtain a fresh review: %', target.name;
    END IF;
    IF to_regclass(format('public.%I',target.name || '_pkey')) IS NOT NULL THEN
      RAISE EXCEPTION 'Primary-key index name is already occupied: %', target.name;
    END IF;
    SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO actual_columns
      FROM pg_attribute a WHERE a.attrelid=format('public.%I',target.name)::regclass
        AND a.attnum>0 AND NOT a.attisdropped;
    IF actual_columns IS DISTINCT FROM target.expected_columns THEN
      RAISE EXCEPTION 'Column shape changed; obtain a fresh review: %', target.name;
    END IF;
  END LOOP;
  IF to_regclass('public.broker_collection_event_step_unique') IS NOT NULL THEN
    RAISE EXCEPTION 'Event-step index name already exists; do not silently skip or replace it';
  END IF;
  -- Preserve the existing three validated FK boundaries, without changing them.
  IF (SELECT count(*) FROM pg_constraint WHERE contype='f' AND conrelid IN (
    'public.broker_collection_settings'::regclass,'public.broker_collection_states'::regclass,
    'public.broker_collection_events'::regclass)) <> 3 THEN
    RAISE EXCEPTION 'Unexpected foreign-key inventory';
  END IF;
  FOR target IN SELECT * FROM (VALUES
    ('broker_collection_settings','updated_by','users','id','n'),
    ('broker_collection_states','invoice_id','invoices','id','c'),
    ('broker_collection_events','invoice_id','invoices','id','c')
  ) AS expected(child, child_column, parent, parent_column, delete_action) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint f
      JOIN pg_attribute a ON a.attrelid=f.conrelid AND f.conkey=ARRAY[a.attnum]
      JOIN pg_attribute b ON b.attrelid=f.confrelid AND f.confkey=ARRAY[b.attnum]
      WHERE f.contype='f' AND f.convalidated AND NOT f.condeferrable
        AND f.conrelid=format('public.%I',target.child)::regclass
        AND f.confrelid=format('public.%I',target.parent)::regclass
        AND a.attname=target.child_column AND b.attname=target.parent_column
        AND f.confdeltype::text=target.delete_action AND f.confupdtype='a'
        AND f.confmatchtype='s') THEN
      RAISE EXCEPTION 'Required validated foreign key changed: %', target.child;
    END IF;
  END LOOP;
END
$schema$;

-- Private, transaction-local canonical snapshots. No row payloads are printed.
CREATE TEMP TABLE ff_collections_before_settings ON COMMIT DROP AS
  SELECT DISTINCT to_jsonb(t) AS payload FROM public.broker_collection_settings t;
CREATE TEMP TABLE ff_collections_before_states ON COMMIT DROP AS
  SELECT DISTINCT to_jsonb(t) AS payload FROM public.broker_collection_states t;
CREATE TEMP TABLE ff_collections_before_events ON COMMIT DROP AS
  SELECT DISTINCT to_jsonb(t) AS payload FROM public.broker_collection_events t;

DO $eligibility$
DECLARE
  owned_sequence text;
  sequence_last bigint;
  sequence_called boolean;
  sequence_config record;
BEGIN
  -- These are the reviewed snapshot counts, not an open-ended delete allowance.
  IF (SELECT count(*) FROM public.broker_collection_settings) <> 2
    OR (SELECT count(*) FROM public.broker_collection_states) <> 12
    OR (SELECT count(*) FROM public.broker_collection_events) <> 70 THEN
    RAISE EXCEPTION 'Snapshot row counts changed; re-audit and obtain a fresh review';
  END IF;
  IF EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE enabled IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Collections must remain globally paused throughout the repair';
  END IF;
  IF EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE id IS NULL OR id<>1)
    OR EXISTS (SELECT 1 FROM public.broker_collection_states WHERE invoice_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.broker_collection_events
      WHERE id IS NULL OR invoice_id IS NULL OR generation IS NULL OR step IS NULL) THEN
    RAISE EXCEPTION 'Invalid/null identity or event-step keys';
  END IF;
  -- One full-row version per identity is mandatory. No timestamp/counter merging.
  IF (SELECT count(*) FROM ff_collections_before_settings) <> 1
    OR (SELECT count(DISTINCT invoice_id) FROM public.broker_collection_states) <> 6
    OR (SELECT count(*) FROM ff_collections_before_states) <> 6
    OR (SELECT count(DISTINCT id) FROM public.broker_collection_events) <> 35
    OR (SELECT count(*) FROM ff_collections_before_events) <> 35
    OR (SELECT count(DISTINCT (invoice_id,generation,step)) FROM public.broker_collection_events) <> 35 THEN
    RAISE EXCEPTION 'Conflicting full-row versions, IDs or event-step identities; do not merge';
  END IF;
  IF EXISTS (SELECT 1 FROM public.broker_collection_states s
      WHERE NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id=s.invoice_id))
    OR EXISTS (SELECT 1 FROM public.broker_collection_events e
      WHERE NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id=e.invoice_id))
    OR EXISTS (SELECT 1 FROM public.broker_collection_settings s WHERE s.updated_by IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=s.updated_by)) THEN
    RAISE EXCEPTION 'Orphaned collection reference; stop without modifying parent records';
  END IF;
  -- Do NOT call nextval/setval: sequence changes do not roll back like row DML.
  owned_sequence := pg_get_serial_sequence('public.broker_collection_events','id');
  IF owned_sequence IS NULL THEN
    RAISE EXCEPTION 'Owned event-ID sequence is missing; separate sequence review required';
  END IF;
  SELECT * INTO sequence_config FROM pg_sequence WHERE seqrelid=owned_sequence::regclass;
  IF sequence_config.seqincrement<>1 OR sequence_config.seqcycle OR sequence_config.seqcache<>1 THEN
    RAISE EXCEPTION 'Unexpected event sequence configuration; separate review required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a
    ON a.attrelid=d.adrelid AND a.attnum=d.adnum
    WHERE d.adrelid='public.broker_collection_events'::regclass AND a.attname='id'
      AND pg_get_expr(d.adbin,d.adrelid)=format('nextval(%L::regclass)',owned_sequence::regclass::text)) THEN
    RAISE EXCEPTION 'Event-ID default does not use the owned sequence';
  END IF;
  EXECUTE format('SELECT last_value,is_called FROM %s',owned_sequence::regclass)
    INTO sequence_last,sequence_called;
  IF sequence_last + (CASE WHEN sequence_called THEN 1 ELSE 0 END)
      <= (SELECT max(id) FROM public.broker_collection_events) THEN
    RAISE EXCEPTION 'Event-ID sequence is behind; do not repair it implicitly';
  END IF;
END
$eligibility$;

DO $deduplicate$
DECLARE
  removed integer;
BEGIN
  -- ctid is only a physical tie-breaker for fully equal logical row copies.
  -- It never chooses between different states, timestamps, provider IDs or IDs.
  DELETE FROM public.broker_collection_events d USING public.broker_collection_events k
    WHERE d.id=k.id AND d.ctid>k.ctid AND to_jsonb(d)=to_jsonb(k);
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed<>35 THEN RAISE EXCEPTION 'Unexpected event delete count: %',removed; END IF;
  DELETE FROM public.broker_collection_states d USING public.broker_collection_states k
    WHERE d.invoice_id=k.invoice_id AND d.ctid>k.ctid AND to_jsonb(d)=to_jsonb(k);
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed<>6 THEN RAISE EXCEPTION 'Unexpected state delete count: %',removed; END IF;
  DELETE FROM public.broker_collection_settings d USING public.broker_collection_settings k
    WHERE d.id=k.id AND d.ctid>k.ctid AND to_jsonb(d)=to_jsonb(k);
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed<>1 THEN RAISE EXCEPTION 'Unexpected settings delete count: %',removed; END IF;
END
$deduplicate$;

ALTER TABLE public.broker_collection_settings ADD CONSTRAINT broker_collection_settings_pkey PRIMARY KEY(id);
ALTER TABLE public.broker_collection_states ADD CONSTRAINT broker_collection_states_pkey PRIMARY KEY(invoice_id);
ALTER TABLE public.broker_collection_events ADD CONSTRAINT broker_collection_events_pkey PRIMARY KEY(id);
CREATE UNIQUE INDEX broker_collection_event_step_unique
  ON public.broker_collection_events(invoice_id,generation,step);

DO $verify$
DECLARE
  target record;
  index_oid oid := 'public.broker_collection_event_step_unique'::regclass;
  mismatches bigint;
  row_count bigint;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('broker_collection_settings','ff_collections_before_settings',1,'id'),
    ('broker_collection_states','ff_collections_before_states',6,'invoice_id'),
    ('broker_collection_events','ff_collections_before_events',35,'id')
  ) AS expected(name,snapshot,expected_rows,key_column) LOOP
    EXECUTE format('SELECT count(*) FROM (
      (SELECT payload FROM pg_temp.%1$I EXCEPT ALL SELECT to_jsonb(t) FROM public.%2$I t)
      UNION ALL
      (SELECT to_jsonb(t) FROM public.%2$I t EXCEPT ALL SELECT payload FROM pg_temp.%1$I)
    ) differences',target.snapshot,target.name) INTO mismatches;
    EXECUTE format('SELECT count(*) FROM public.%I',target.name) INTO row_count;
    IF mismatches<>0 OR row_count<>target.expected_rows THEN
      RAISE EXCEPTION 'Full-row or cardinality validation failed: %',target.name;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint p JOIN pg_attribute a
      ON a.attrelid=p.conrelid AND p.conkey=ARRAY[a.attnum]
      WHERE p.conrelid=format('public.%I',target.name)::regclass AND p.contype='p'
        AND p.convalidated AND NOT p.condeferrable AND a.attname=target.key_column) THEN
      RAISE EXCEPTION 'Primary-key validation failed: %',target.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid=index_oid AND i.indisunique
    AND i.indisvalid AND i.indisready AND i.indrelid='public.broker_collection_events'::regclass
    AND i.indpred IS NULL AND i.indexprs IS NULL
    AND (SELECT array_agg(a.attname::text ORDER BY keys.ordinality)
      FROM unnest(i.indkey::smallint[]) WITH ORDINALITY keys(attnum,ordinality)
      JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=keys.attnum)
        =ARRAY['invoice_id','generation','step']) THEN
    RAISE EXCEPTION 'Event-step uniqueness validation failed';
  END IF;
  IF clock_timestamp()-transaction_timestamp()>interval '10 seconds' THEN
    RAISE EXCEPTION 'Maintenance transaction exceeded review budget';
  END IF;
END
$verify$;

-- Count-only receipt; never print invoice IDs, recipients, errors or payloads.
SELECT 'broker_collection_settings' AS table_name,2 AS before_rows,1 AS after_rows,1 AS redundant_copies
UNION ALL SELECT 'broker_collection_states',12,6,6
UNION ALL SELECT 'broker_collection_events',70,35,35;

COMMIT;
