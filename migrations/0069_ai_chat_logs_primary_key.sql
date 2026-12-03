-- Guarded per-table transaction: scripts/run-primary-key-repairs.ts.
DO $$ BEGIN
  IF current_setting('factorflux.pk_repair_target',true) IS DISTINCT FROM 'ai_chat_logs'
    OR current_setting('factorflux.pk_repair_authorized',true) IS DISTINCT FROM 'identical-copies-only'
    OR to_regclass('pg_temp.ff_pk_before') IS NULL THEN
    RAISE EXCEPTION 'Guarded per-table primary-key repair context required';
  END IF;
END $$;
WITH ranked AS (
  SELECT ctid,row_number() OVER(PARTITION BY id ORDER BY ctid) AS ordinal FROM public.ai_chat_logs
), removed AS (
  DELETE FROM public.ai_chat_logs t USING ranked r WHERE t.ctid=r.ctid AND r.ordinal>1 RETURNING 1
) SELECT count(*)::int AS redundant_copies FROM removed;
ALTER TABLE public.ai_chat_logs ADD CONSTRAINT ai_chat_logs_pkey PRIMARY KEY(id);
