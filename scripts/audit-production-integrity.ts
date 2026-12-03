// Explicit diagnostic only: SELECTs inside one read-only snapshot, never DDL/DML.
import pg from "pg";
import { is, getTableName, SQL, sql } from "drizzle-orm";
import { PgTable, getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { databaseConfig } from "../server/databaseConfig";
import { mkdir, writeFile } from "node:fs/promises";

const config = databaseConfig();
if (process.env.NODE_ENV !== "production" || config.source !== "RAILWAY_DATABASE_URL")
  throw new Error("This audit requires the explicit Railway production source.");
const output = process.argv[2] ?? "generated-artifacts/backend-incident/phase2";
if (!/^generated-artifacts\/[A-Za-z0-9_/-]+$/.test(output))
  throw new Error("Audit output must remain within generated-artifacts.");
await mkdir(output, { recursive: true });
const quote = (s: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)) throw new Error("Unsupported metadata identifier");
  return `"${s}"`;
};
const tableSql = (name: string) => `public.${quote(name)}`;
const tables = Object.values(schema).filter(v => is(v, PgTable)).map(t => getTableConfig(t as PgTable));
const uniqueIndexQueries = tables.flatMap(t => t.indexes.filter(i => i.config.unique).map(i => {
  const expressions = i.config.columns.map(c => is(c, SQL) ? c : sql.identifier(c.name));
  return { table: t.name, index: i.config.name, query: sql`SELECT count(*)::int AS groups,
    coalesce(sum(n-1),0)::bigint AS extra_rows FROM(
      SELECT count(*) AS n FROM ${sql.raw(tableSql(t.name))}
      WHERE (${i.config.where ?? sql`true`}) AND ${sql.join(expressions.map(e => sql`(${e}) IS NOT NULL`), sql` AND `)}
      GROUP BY ${sql.join(expressions, sql`, `)} HAVING count(*)>1) d` };
}));
const expected = tables.map(t => ({
  name: t.name,
  columns: t.columns.map(c => ({ name: c.name, type: c.getSQLType(), notNull: c.notNull,
    databaseDefault: c.default !== undefined || !!c.generatedIdentity })),
  primary: [...t.columns.filter(c => c.primary).map(c => c.name),
    ...t.primaryKeys.flatMap(k => k.columns.map(c => c.name))],
  unique: [...t.columns.filter(c => c.isUnique).map(c => ({ columns: [c.name], nullsNotDistinct: c.uniqueType === "not distinct" })),
    ...t.uniqueConstraints.map(k => ({ columns: k.columns.map(c => c.name), nullsNotDistinct: k.nullsNotDistinct }))],
  foreign: t.foreignKeys.map(k => {
    const r = k.reference();
    return { columns: r.columns.map(c => c.name), target: getTableName(r.foreignTable),
      targetColumns: r.foreignColumns.map(c => c.name) };
  }),
  indexes: t.indexes.map(i => ({ name: i.config.name, unique: !!i.config.unique })),
}));
const pool = new pg.Pool({ connectionString: config.connectionString, max: 1, connectionTimeoutMillis: 10000 });
const client = await pool.connect();
const report: any = { capturedAt: new Date().toISOString(), source: config.source, readOnly: true,
  expected, failures: [], duplicates: [], duplicateVersions: [], uniqueIndexChecks: [],
  orphans: [], nullKeys: [], drift: [], missingForeignKeyIndexes: [] };
let scans = 0;
async function scan(label: string, text: string, values?: any[]) {
  await client.query("SAVEPOINT audit_scan");
  const start = performance.now();
  try {
    const r = await client.query(text, values);
    await client.query("RELEASE SAVEPOINT audit_scan");
    return { rows: r.rows, ms: Math.round(performance.now() - start) };
  } catch (e: any) {
    await client.query("ROLLBACK TO SAVEPOINT audit_scan");
    await client.query("RELEASE SAVEPOINT audit_scan");
    report.failures.push({ label, code: e.code ?? "ERROR", ms: Math.round(performance.now() - start) });
    return null;
  } finally { scans++; }
}
const normalizeType = (s: string) => s.toLowerCase().replace(/\s+/g, "")
  .replace(/^bigserial$/, "bigint").replace(/^smallserial$/, "smallint").replace(/^serial$/, "integer")
  .replace(/^varchar/, "charactervarying").replace(/^timestamptz$/, "timestampwithtimezone")
  .replace(/^timestamp$/, "timestampwithouttimezone").replace(/^int4$/, "integer").replace(/^int8$/, "bigint");
try {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL statement_timeout='5s'");
  await client.query("SET LOCAL lock_timeout='1s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout='30s'");
  const metadata = {
    tables: `SELECT c.relname AS name,c.reltuples::bigint AS estimated_rows,pg_total_relation_size(c.oid)::bigint AS bytes,
      EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='p') AS has_primary_key
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`,
    columns: `SELECT c.table_name,c.column_name,c.udt_name,c.data_type,c.is_nullable,c.column_default IS NOT NULL AS has_default,
      c.is_identity,a.attidentity AS identity_kind,format_type(a.atttypid,a.atttypmod) AS formatted_type
      FROM information_schema.columns c JOIN pg_class t ON t.relname=c.table_name
      JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=c.table_schema
      JOIN pg_attribute a ON a.attrelid=t.oid AND a.attname=c.column_name
      WHERE c.table_schema='public' ORDER BY c.table_name,c.ordinal_position`,
    constraints: `SELECT k.conname AS name,t.relname AS table_name,k.contype AS kind,k.convalidated AS validated,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY u(num,pos) JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=u.num ORDER BY u.pos) AS columns,
      rt.relname AS target_table,ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY u(num,pos) JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=u.num ORDER BY u.pos) AS target_columns,
      pg_get_constraintdef(k.oid) AS definition
      FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      LEFT JOIN pg_class rt ON rt.oid=k.confrelid WHERE n.nspname='public' ORDER BY t.relname,k.conname`,
    indexes: `SELECT t.relname AS table_name,i.relname AS name,x.indisunique AS is_unique,x.indisprimary AS is_primary,
      x.indisvalid AS valid,x.indisready AS ready,x.indnullsnotdistinct AS nulls_not_distinct,
      ARRAY(SELECT a.attname::text FROM unnest(x.indkey) WITH ORDINALITY u(num,pos) JOIN pg_attribute a ON a.attrelid=x.indrelid AND a.attnum=u.num WHERE u.pos<=x.indnkeyatts ORDER BY u.pos) AS columns,
      x.indexprs IS NOT NULL AS expression,x.indpred IS NOT NULL AS partial,pg_get_indexdef(i.oid) AS definition
      FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      JOIN pg_class i ON i.oid=x.indexrelid WHERE n.nspname='public' ORDER BY t.relname,i.relname`,
    triggers: `SELECT t.relname AS table_name,g.tgname AS name,g.tgenabled AS enabled
      FROM pg_trigger g JOIN pg_class t ON t.oid=g.tgrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND NOT g.tgisinternal ORDER BY t.relname,g.tgname`,
    enums: `SELECT t.typname AS name,array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
      FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='public' GROUP BY t.typname`,
    resources: `SELECT (SELECT setting::int FROM pg_settings WHERE name='max_connections') AS max_connections,
      count(*)::int AS connections,count(*) FILTER(WHERE state='active')::int AS active,
      count(*) FILTER(WHERE state='idle in transaction')::int AS idle_transactions,
      count(*) FILTER(WHERE wait_event_type='Lock')::int AS lock_waiters FROM pg_stat_activity`,
    statistics: `SELECT numbackends,xact_commit,xact_rollback,blks_read,blks_hit,deadlocks,temp_files,temp_bytes
      FROM pg_stat_database WHERE datname=current_database()`,
    extensions: "SELECT extname FROM pg_extension ORDER BY extname",
  };
  for (const [key, sql] of Object.entries(metadata)) report[key] = (await scan(key, sql))?.rows ?? [];
  const actualTables = new Set<string>(report.tables.map((t: any) => t.name));
  const actualColumns = (table: string) => report.columns.filter((c: any) => c.table_name === table);
  const hasColumns = (table: string, cols: string[]) => actualTables.has(table)
    && cols.every(col => actualColumns(table).some((c: any) => c.column_name === col));
  const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
  const foreigns = new Map<string, any>();
  const keys = new Map<string, any>();
  const addKey = (table: string, columns: string[], kind: string, nullsNotDistinct = false) => {
    if (columns.length && hasColumns(table, columns)) keys.set(JSON.stringify([table, columns, nullsNotDistinct]),
      { table, columns, kind, nullsNotDistinct });
  };
  const addForeign = (fk: any) => foreigns.set(JSON.stringify([fk.table, fk.columns, fk.target, fk.targetColumns]), fk);
  for (const t of expected) {
    if (!actualTables.has(t.name)) { report.drift.push({ table: t.name, kind: "missing_table" }); continue; }
    const columns = actualColumns(t.name);
    for (const c of t.columns) {
      const actual = columns.find((a: any) => a.column_name === c.name);
      if (!actual) { report.drift.push({ table: t.name, column: c.name, kind: "missing_column" }); continue; }
      if (normalizeType(actual.formatted_type) !== normalizeType(c.type))
        report.drift.push({ table: t.name, column: c.name, kind: "type", expected: c.type, actual: actual.formatted_type });
      if (c.notNull !== (actual.is_nullable === "NO"))
        report.drift.push({ table: t.name, column: c.name, kind: "nullability", expectedNotNull: c.notNull, actualNotNull: actual.is_nullable === "NO" });
      if (c.databaseDefault && !actual.has_default && actual.is_identity !== "YES")
        report.drift.push({ table: t.name, column: c.name, kind: "missing_database_default" });
    }
    for (const c of columns.filter((a: any) => !t.columns.some(c => c.name === a.column_name)))
      report.drift.push({ table: t.name, column: c.column_name, kind: "extra_column" });
    if (t.primary.length && !report.constraints.some((c: any) => c.table_name === t.name && c.kind === "p" && same(c.columns, t.primary)))
      report.drift.push({ table: t.name, kind: "missing_or_different_primary_key", expected: t.primary });
    addKey(t.name, t.primary, "expected_primary", true);
    for (const k of t.unique) {
      if (!report.indexes.some((i: any) => i.table_name === t.name && i.is_unique && !i.partial && !i.expression && same(i.columns, k.columns)))
        report.drift.push({ table: t.name, kind: "missing_unique", columns: k.columns });
      addKey(t.name, k.columns, "expected_unique", k.nullsNotDistinct);
    }
    for (const fk of t.foreign) {
      if (!report.constraints.some((c: any) => c.table_name === t.name && c.kind === "f" && same(c.columns, fk.columns)
        && c.target_table === fk.target && same(c.target_columns, fk.targetColumns)))
        report.drift.push({ table: t.name, kind: "missing_foreign_key", ...fk });
      addForeign({ table: t.name, ...fk, source: "schema" });
    }
    for (const i of t.indexes) if (i.name && !report.indexes.some((a: any) => a.table_name === t.name && a.name === i.name))
      report.drift.push({ table: t.name, kind: "missing_named_index", index: i.name });
  }
  for (const t of report.tables) {
    if (!expected.some(e => e.name === t.name)) report.drift.push({ table: t.name, kind: "extra_table" });
    if (hasColumns(t.name, ["id"])) addKey(t.name, ["id"], "id_column", true);
  }
  for (const c of report.constraints) {
    if (c.kind === "p" || c.kind === "u") addKey(c.table_name, c.columns, c.kind === "p" ? "actual_primary" : "actual_unique", c.kind === "p");
    if (c.kind === "f") addForeign({ table: c.table_name, columns: c.columns, target: c.target_table, targetColumns: c.target_columns, source: "catalog" });
  }
  for (const i of report.indexes) if (i.is_unique && !i.partial && !i.expression) addKey(i.table_name, i.columns, "unique_index", i.nulls_not_distinct);
  for (const k of keys.values()) {
    const cols = k.columns.map(quote).join(",");
    const condition = k.nullsNotDistinct ? "true" : k.columns.map((c: string) => `${quote(c)} IS NOT NULL`).join(" AND ");
    const r = await scan(`duplicates:${k.table}:${k.columns.join(",")}`, `SELECT count(*)::int AS groups,coalesce(sum(n-1),0)::bigint AS extra_rows
      FROM (SELECT count(*) AS n FROM ${tableSql(k.table)} WHERE ${condition} GROUP BY ${cols} HAVING count(*)>1) d`);
    if (r) report.duplicates.push({ ...k, ...r.rows[0], ms: r.ms });
    if (r && Number(r.rows[0].extra_rows) > 0) {
      const versions = await scan(`versions:${k.table}:${k.columns.join(",")}`, `SELECT count(*)::int AS duplicate_groups,
        count(*) FILTER(WHERE versions>1)::int AS conflicting_groups FROM(
          SELECT count(*) AS n,count(DISTINCT to_jsonb(t)) AS versions FROM ${tableSql(k.table)} t
          WHERE ${condition} GROUP BY ${cols} HAVING count(*)>1) d`);
      if (versions) report.duplicateVersions.push({ table: k.table, columns: k.columns, ...versions.rows[0] });
    }
    if (k.kind.includes("primary") || k.kind === "id_column") {
      const n = await scan(`nulls:${k.table}:${k.columns.join(",")}`, `SELECT count(*)::int AS rows FROM ${tableSql(k.table)}
        WHERE ${k.columns.map((c: string) => `${quote(c)} IS NULL`).join(" OR ")}`);
      if (n) report.nullKeys.push({ table: k.table, columns: k.columns, ...n.rows[0] });
    }
  }
  for (const check of uniqueIndexQueries) {
    if (!actualTables.has(check.table)) continue;
    const compiled = new PgDialect().sqlToQuery(check.query);
    const result = await scan(`unique_index:${check.table}:${check.index}`, compiled.sql, compiled.params);
    if (result) report.uniqueIndexChecks.push({ table: check.table, index: check.index, ...result.rows[0], ms: result.ms });
  }
  for (const fk of foreigns.values()) {
    if (!hasColumns(fk.table, fk.columns) || !hasColumns(fk.target, fk.targetColumns)) {
      report.orphans.push({ ...fk, checked: false, reason: "missing_table_or_column" }); continue;
    }
    const r = await scan(`orphans:${fk.table}:${fk.columns.join(",")}`, `SELECT count(*)::int AS rows FROM ${tableSql(fk.table)} s
      WHERE ${fk.columns.map((c: string) => `s.${quote(c)} IS NOT NULL`).join(" AND ")} AND NOT EXISTS(
      SELECT 1 FROM ${tableSql(fk.target)} p WHERE ${fk.columns.map((c: string, i: number) => `s.${quote(c)}=p.${quote(fk.targetColumns[i])}`).join(" AND ")})`);
    if (r) report.orphans.push({ ...fk, checked: true, ...r.rows[0], ms: r.ms });
    if (!report.indexes.some((i: any) => i.table_name === fk.table && i.valid && !i.partial && !i.expression
      && same(i.columns.slice(0, fk.columns.length), fk.columns)))
      report.missingForeignKeyIndexes.push({ table: fk.table, columns: fk.columns, target: fk.target });
  }
  report.membershipRepair = (await scan("membership_repair", `SELECT count(*)::int AS rows,
    count(DISTINCT(channel_id,user_id))::int AS distinct_memberships,
    EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.chat_members'::regclass AND contype='p'
      AND pg_get_constraintdef(oid)='PRIMARY KEY (channel_id, user_id)') AS composite_key FROM public.chat_members`))?.rows[0];
  await client.query("ROLLBACK");
  report.finishedAt = new Date().toISOString();
  report.summary = { tables: report.tables.length, expectedTables: expected.length,
    tablesWithoutPrimaryKey: report.tables.filter((t: any) => !t.has_primary_key).map((t: any) => t.name),
    duplicateKeys: report.duplicates.filter((d: any) => Number(d.extra_rows) > 0),
    orphanedRelationships: report.orphans.filter((o: any) => o.checked && o.rows > 0),
    driftCount: report.drift.length, incompleteScans: report.failures.length, readOnlyScans: scans };
  await writeFile(`${output}/integrity-audit.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report.summary, membershipRepair: report.membershipRepair }, null, 2));
} catch (e: any) {
  await client.query("ROLLBACK").catch(() => {});
  report.auditError = { code: e.code ?? "ERROR", name: e.name,
    localDiagnostic: e instanceof TypeError ? e.message : undefined,
    location: typeof e.stack === "string" ? e.stack.split("\n").find((s: string) => s.includes("audit-production-integrity.ts"))?.trim() : undefined };
  await writeFile(`${output}/integrity-audit-incomplete.json`, JSON.stringify(report, null, 2));
  console.error(JSON.stringify({ failed: true, ...report.auditError }));
  process.exitCode = 1;
} finally { client.release(); await pool.end(); }
