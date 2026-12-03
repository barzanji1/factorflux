// Explicit, operator-run external-database maintenance only. Never imported by the app.
import type pg from "pg";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

export const primaryKeyRepairs = [
  { table: "activities", extra: 79, migration: "0068" },
  { table: "ai_chat_logs", extra: 1, migration: "0069" },
  { table: "broker_authority_alerts", extra: 1248, migration: "0070" },
  { table: "broker_authority_checks", extra: 32827, migration: "0071" },
  { table: "broker_branches", extra: 4, migration: "0072" },
  { table: "broker_confirmation_settings", extra: 1, migration: "0073" },
  { table: "broker_credit_scores", extra: 99678, migration: "0074" },
  { table: "broker_follow_up_reminders", extra: 8, migration: "0075" },
  { table: "broker_follow_up_templates", extra: 4, migration: "0076" },
  { table: "broker_follow_ups", extra: 1, migration: "0077" },
  { table: "chat_channels", extra: 3, migration: "0078" },
  { table: "chat_messages", extra: 7, migration: "0079" },
  { table: "client_email_logs", extra: 5, migration: "0080" },
  { table: "client_vault", extra: 1, migration: "0081" },
  { table: "compliance_integration_runs", extra: 68, migration: "0082" },
  { table: "doc_extraction_jobs", extra: 62, migration: "0083" },
] as const;
export type RepairSpec = typeof primaryKeyRepairs[number];
type Connection = Pick<pg.Client, "query">;
const quote = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Unsafe metadata identifier");
  return `"${name}"`;
};
export const migrationPath = (spec: RepairSpec) => `migrations/${spec.migration}_${spec.table}_primary_key.sql`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export class RepairGuardError extends Error {
  constructor(public readonly reason: string) { super(reason); }
}
function requireGuard(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new RepairGuardError(reason);
}

export function validateRepairMigration(spec: RepairSpec, text: string) {
  const expected = `DO $$ BEGIN
    IF current_setting('factorflux.pk_repair_target',true) IS DISTINCT FROM '${spec.table}'
      OR current_setting('factorflux.pk_repair_authorized',true) IS DISTINCT FROM 'identical-copies-only'
      OR to_regclass('pg_temp.ff_pk_before') IS NULL THEN
      RAISE EXCEPTION 'Guarded per-table primary-key repair context required';
    END IF;
  END $$;
  WITH ranked AS (
    SELECT ctid,row_number() OVER(PARTITION BY id ORDER BY ctid) AS ordinal FROM public.${spec.table}
  ), removed AS (
    DELETE FROM public.${spec.table} t USING ranked r WHERE t.ctid=r.ctid AND r.ordinal>1 RETURNING 1
  ) SELECT count(*)::int AS redundant_copies FROM removed;
  ALTER TABLE public.${spec.table} ADD CONSTRAINT ${spec.table}_pkey PRIMARY KEY(id);`;
  const normalize = (s: string) => s.replace(/--[^\n]*/g,"").replace(/\s+/g," ").trim();
  requireGuard(normalize(text) === normalize(expected), "migration_sql_differs_from_reviewed_template");
}

async function metadata(client: Connection, table: string) {
  const relation = `public.${quote(table)}`;
  const info = (await client.query(`SELECT c.relkind,c.relispartition,c.relrowsecurity,c.relforcerowsecurity,
      EXISTS(SELECT 1 FROM pg_inherits WHERE inhrelid=c.oid OR inhparent=c.oid) AS inheritance,
      EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal) AS custom_triggers,
      EXISTS(SELECT 1 FROM pg_rewrite WHERE ev_class=c.oid) AS rules,
      EXISTS(SELECT 1 FROM pg_constraint WHERE confrelid=c.oid) AS incoming_references,
      EXISTS(SELECT 1 FROM pg_event_trigger WHERE evtenabled<>'D') AS ddl_triggers
    FROM pg_class c WHERE c.oid=to_regclass($1)`, [relation])).rows[0];
  const columns = (await client.query(`SELECT a.attname::text AS name,format_type(a.atttypid,a.atttypmod) AS type,
    a.attnotnull,a.attidentity,pg_get_expr(d.adbin,d.adrelid) AS default_expression
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=to_regclass($1) AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`, [relation])).rows;
  const constraints = (await client.query(`SELECT c.conname,c.contype,c.convalidated,c.condeferrable,
    pg_get_constraintdef(c.oid) AS definition,
    ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.pos) AS columns
    FROM pg_constraint c WHERE c.conrelid=to_regclass($1) ORDER BY c.conname`, [relation])).rows;
  const indexes = (await client.query(`SELECT i.relname AS name,x.indisvalid,x.indisready,
    x.indisunique,x.indisprimary,pg_get_indexdef(i.oid) AS definition
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
    WHERE x.indrelid=to_regclass($1) ORDER BY i.relname`, [relation])).rows;
  return { info, columns, constraints, indexes };
}
async function sequenceState(client: Connection, table: string) {
  const name = (await client.query("SELECT pg_get_serial_sequence($1,'id') AS name", [`public.${table}`])).rows[0].name;
  if (table === "broker_confirmation_settings") {
    const singleton = (await client.query(`SELECT pg_get_expr(d.adbin,d.adrelid) AS expression,a.attidentity
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid='public.broker_confirmation_settings'::regclass AND a.attname='id'`)).rows[0];
    requireGuard(!name && singleton?.expression === "1" && singleton.attidentity === "",
      "unexpected_singleton_id_default");
    return {kind:"constant_singleton",defaultExpression:"1"};
  }
  requireGuard(name, "missing_owned_id_sequence");
  const config = (await client.query(`SELECT n.nspname AS schema,c.relname AS name,
    s.seqincrement::text,s.seqcache::text,s.seqcycle
    FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE s.seqrelid=$1::regclass`, [name])).rows[0];
  requireGuard(config && config.seqincrement === "1" && config.seqcache === "1" && !config.seqcycle,
    "unexpected_sequence_configuration");
  const state = (await client.query(`SELECT last_value::text,is_called FROM ${quote(config.schema)}.${quote(config.name)}`)).rows[0];
  const maximum = (await client.query(`SELECT max(id)::text AS id FROM public.${quote(table)}`)).rows[0].id;
  requireGuard(maximum === null || BigInt(state.last_value) + (state.is_called ? 1n : 0n) > BigInt(maximum),
    "sequence_behind_requires_separate_review");
  return { name, config, state };
}

export async function repairPrimaryKey(client: Connection, spec: RepairSpec) {
  requireGuard(primaryKeyRepairs.some(s => same(s, spec)), "unreviewed_target_or_delete_allowance");
  const started = performance.now();
  const text = await readFile(migrationPath(spec), "utf8");
  validateRepairMigration(spec,text);
  const receipt = { table: spec.table, migration: migrationPath(spec),
    sha256: createHash("sha256").update(text).digest("hex") };
  await client.query("BEGIN");
  try {
    await client.query(`SET LOCAL search_path=pg_catalog,pg_temp;
      SET LOCAL lock_timeout='1s'; SET LOCAL statement_timeout='15s';
      SET LOCAL idle_in_transaction_session_timeout='20s'; SET LOCAL work_mem='8MB'`);
    await client.query(`LOCK TABLE public.${quote(spec.table)} IN ACCESS EXCLUSIVE MODE NOWAIT`);
    const before = await metadata(client, spec.table);
    requireGuard(before.info?.relkind === "r" && !before.info.relispartition
      && !before.info.relrowsecurity && !before.info.relforcerowsecurity && !before.info.inheritance
      && !before.info.custom_triggers && !before.info.rules && !before.info.incoming_references
      && !before.info.ddl_triggers, "unexpected_relation_or_side_effects");
    const idColumn = before.columns.find(c => c.name === "id");
    requireGuard(idColumn?.attnotnull && idColumn.type === "integer", "unexpected_id_definition");
    const existing = before.constraints.filter(c => c.contype === "p");
    if (existing.length) {
      requireGuard(existing.length === 1 && existing[0].convalidated && !existing[0].condeferrable
        && same(existing[0].columns, ["id"])
        && before.indexes.some(i => i.indisprimary && i.indisunique && i.indisvalid && i.indisready),
      "different_existing_primary_key");
      await client.query("ROLLBACK");
      return { ...receipt, skipped: true, reason: "already_valid_primary_key", deleted: 0 };
    }
    requireGuard(!(await client.query("SELECT to_regclass($1) AS name",
      [`public.${spec.table}_pkey`])).rows[0].name, "primary_key_index_name_occupied");
    const sequence = await sequenceState(client, spec.table);
    await client.query(`CREATE TEMP TABLE ff_pk_before ON COMMIT DROP AS
      SELECT DISTINCT id AS repair_id,to_jsonb(t) AS payload FROM public.${quote(spec.table)} t`);
    const counts = (await client.query(`SELECT count(*)::int AS total,count(DISTINCT id)::int AS identities,
      count(*) FILTER(WHERE id IS NULL)::int AS nulls FROM public.${quote(spec.table)}`)).rows[0];
    const canonical = (await client.query("SELECT count(*)::int AS rows FROM pg_temp.ff_pk_before")).rows[0].rows;
    requireGuard(counts.nulls === 0 && counts.identities === canonical, "conflicting_or_null_identity");
    requireGuard(counts.total - canonical === spec.extra, "duplicate_allowance_changed_reaudit_required");
    await client.query("SELECT set_config('factorflux.pk_repair_target',$1,true)", [spec.table]);
    await client.query("SELECT set_config('factorflux.pk_repair_authorized','identical-copies-only',true)");
    const executed = await client.query(text);
    const results = Array.isArray(executed) ? executed : [executed];
    const deleted = Number(results.find(r => r.fields?.some((f: { name: string }) => f.name === "redundant_copies"))?.rows[0]?.redundant_copies);
    requireGuard(deleted === spec.extra, "unexpected_delete_count");
    const diff = (await client.query(`SELECT count(*)::int AS rows FROM (
      (SELECT payload FROM pg_temp.ff_pk_before EXCEPT ALL SELECT to_jsonb(t) FROM public.${quote(spec.table)} t)
      UNION ALL
      (SELECT to_jsonb(t) FROM public.${quote(spec.table)} t EXCEPT ALL SELECT payload FROM pg_temp.ff_pk_before)
    ) differences`)).rows[0].rows;
    requireGuard(diff === 0, "canonical_values_changed");
    const after = await metadata(client, spec.table);
    const keyName = `${spec.table}_pkey`;
    const primary = after.constraints.find(c => c.conname === keyName);
    requireGuard(primary?.contype === "p" && primary.convalidated && !primary.condeferrable
      && same(primary.columns, ["id"]), "primary_key_not_verified");
    requireGuard(after.indexes.some(i => i.name === keyName && i.indisprimary
      && i.indisunique && i.indisvalid && i.indisready), "primary_key_index_not_verified");
    requireGuard(same(before, { ...after,
      constraints: after.constraints.filter(c => c.conname !== keyName),
      indexes: after.indexes.filter(i => i.name !== keyName) }), "unrelated_schema_changed");
    requireGuard(same(sequence, await sequenceState(client, spec.table)), "sequence_changed");
    requireGuard(performance.now() - started < 15000, "transaction_budget_exceeded");
    await client.query("COMMIT");
    return { ...receipt, skipped: false, before: counts.total, after: canonical, deleted,
      canonicalPreserved: true, unrelatedSchemaPreserved: true, sequenceUnchanged: true,
      committedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started) };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
