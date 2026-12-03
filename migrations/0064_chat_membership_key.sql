-- MANUAL, EXPLICITLY APPROVED EXTERNAL RAILWAY REPAIR ONLY.
-- Prerequisites: verify a retained/restorable provider backup. The explicitly
-- approved brief database gate below pauses membership work during the repair;
-- browsers may still send polls, but their membership reads/writes must wait.
-- Never invoke at startup/build.
-- Only redundant chat_members rows are consolidated. No other table is written.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
LOCK TABLE public.chat_members IN ACCESS EXCLUSIVE MODE;

DO $repair$
DECLARE
  expected jsonb;
  actual jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY channel_id,user_id),'[]'::jsonb)
  INTO expected FROM (
    SELECT channel_id,user_id,min(joined_at) AS joined_at,max(last_read_at) AS last_read_at
    FROM public.chat_members GROUP BY channel_id,user_id
  ) m;

  WITH ranked AS MATERIALIZED (
    SELECT ctid,channel_id,user_id,
      row_number() OVER (PARTITION BY channel_id,user_id ORDER BY ctid) AS ordinal,
      min(joined_at) OVER (PARTITION BY channel_id,user_id) AS joined_at,
      max(last_read_at) OVER (PARTITION BY channel_id,user_id) AS last_read_at
    FROM public.chat_members
  ), removed AS (
    DELETE FROM public.chat_members m USING ranked r
    WHERE m.ctid=r.ctid AND r.ordinal>1 RETURNING m.channel_id
  )
  UPDATE public.chat_members m SET joined_at=r.joined_at,last_read_at=r.last_read_at
  FROM ranked r WHERE m.ctid=r.ctid AND r.ordinal=1;

  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY channel_id,user_id),'[]'::jsonb)
  INTO actual FROM public.chat_members m;
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Membership identity or join/read acknowledgement validation failed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.chat_members GROUP BY channel_id,user_id HAVING count(*)<>1
  ) THEN RAISE EXCEPTION 'Duplicate memberships remain'; END IF;
END
$repair$;

DO $key$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='public.chat_members'::regclass AND contype='p') THEN
    ALTER TABLE public.chat_members ADD CONSTRAINT chat_members_pkey PRIMARY KEY (channel_id,user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid='public.chat_members'::regclass AND c.contype='p'
      AND c.conkey=ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='channel_id'),
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='user_id')
      ]::smallint[]
  ) THEN RAISE EXCEPTION 'Required composite primary key was not restored'; END IF;
END
$key$;
COMMIT;
