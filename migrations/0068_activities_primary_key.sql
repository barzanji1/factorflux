-- Execute only through scripts/run-primary-key-repairs.ts, inside its per-table
-- transaction, exclusive lock, metadata/sequence checks and canonical snapshot.
DO $$ BEGIN
  IF current_setting('factorflux.pk_repair_target',true) IS DISTINCT FROM 'activities'
    OR current_setting('factorflux.pk_repair_authorized',true) IS DISTINCT FROM 'identical-copies-only'
    OR to_regclass('pg_temp.ff_pk_before') IS NULL THEN
    RAISE EXCEPTION 'Guarded per-table primary-key repair context required';
  END IF;
END $$;
WITH ranked AS (
  SELECT ctid,row_number() OVER(PARTITION BY id ORDER BY ctid) AS ordinal FROM public.activities
), removed AS (
  DELETE FROM public.activities t USING ranked r WHERE t.ctid=r.ctid AND r.ordinal>1 RETURNING 1
) SELECT count(*)::int AS redundant_copies FROM removed;
ALTER TABLE public.activities ADD CONSTRAINT activities_pkey PRIMARY KEY(id);
-- Runner validates canonical values, preserved schema and sequence before COMMIT.
