import pg from "pg";
import { PgDialect } from "drizzle-orm/pg-core";
import { databaseConfig } from "../server/databaseConfig";
import { latestBrokerAuthorityQuery, latestCarrierAuthorityQuery } from "../server/services/authorityLatest";
import { chatChannelReadQuery } from "../server/services/chatChannelReads";
import { pool as compilerPool } from "../server/db";
import { writeFile, mkdir } from "node:fs/promises";

const config = databaseConfig();
if (process.env.NODE_ENV !== "production" || config.source !== "RAILWAY_DATABASE_URL") throw new Error("Wrong target");
const output = process.argv[2] ?? "generated-artifacts/backend-incident/phase2";
if (!/^generated-artifacts\/[A-Za-z0-9_/-]+$/.test(output)) throw new Error("Benchmark output must remain within generated-artifacts");
const pool = new pg.Pool({ connectionString: config.connectionString, max: 1 });
const c = await pool.connect();
const report: any = { at: new Date().toISOString(), readOnly: true, publishedCodeChanged: false, authority: [] };
try {
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await c.query("SET LOCAL statement_timeout='10s'");
  await c.query("SET LOCAL idle_in_transaction_session_timeout='30s'");
  const queries = [
    { kind: "broker", old: "SELECT * FROM broker_authority_checks ORDER BY checked_at DESC",
      next: latestBrokerAuthorityQuery().toSQL(), key: (r: any) => `${r.entity_type}:${r.entity_id}` },
    { kind: "carrier", old: `SELECT a.*,c.name FROM carrier_authority_checks a LEFT JOIN clients c ON c.id=a.carrier_id ORDER BY a.checked_at DESC`,
      next: latestCarrierAuthorityQuery().toSQL(), key: (r: any) => String(r.carrier_id) },
  ];
  for (const query of queries) {
    const start = performance.now();
    const before = await c.query(query.old);
    const oldMs = Math.round(performance.now() - start);
    const expected = new Map<string, any>();
    for (const row of before.rows) if (!expected.has(query.key(row))) expected.set(query.key(row), row);
    const nextStart = performance.now();
    const after = await c.query(query.next.sql, query.next.params);
    const newMs = Math.round(performance.now() - nextStart);
    const equivalent = after.rows.length === expected.size && after.rows.every(row => {
      const old = expected.get(query.key(row));
      return old && +new Date(row.checked_at) === +new Date(old.checked_at) && row.id === old.id;
    });
    if (!equivalent) throw new Error("Latest authority identity/timestamp comparison failed");
    report.authority.push({ kind: query.kind, oldRows: before.rows.length, newRows: after.rows.length,
      oldMs, newMs, oldDecodedBytes: Buffer.byteLength(JSON.stringify(before.rows)),
      newDecodedBytes: Buffer.byteLength(JSON.stringify(after.rows)), sameLatestIdentityAndTimestamp: equivalent });
  }
  const users = await c.query("SELECT id FROM users WHERE lower(trim(email))=lower(trim($1)) LIMIT 2", [process.env.DEV_ADMIN_EMAIL]);
  if (users.rows.length !== 1) throw new Error("Configured staff identity is ambiguous or unavailable");
  const id = users.rows[0].id;
  const old = await c.query(`SELECT c.id FROM chat_channels c LEFT JOIN chat_members m
    ON m.channel_id=c.id AND m.user_id=$1 WHERE c.type='channel' OR m.user_id IS NOT NULL`, [id]);
  const compiled = new PgDialect().sqlToQuery(chatChannelReadQuery(id));
  const start = performance.now();
  const next = await c.query(compiled.sql, compiled.params);
  const channelKeys = new Set(old.rows.map(row => row.id));
  report.chat = { oldJoinedRows: old.rows.length, oldChannelReadStatements: 1 + 2 * old.rows.length,
    newChannelReadStatements: 1, newRows: next.rows.length, newMs: Math.round(performance.now() - start),
    sameAuthorizedChannelIds: channelKeys.size === next.rows.length && next.rows.every(row => channelKeys.has(row.id)) };
  if (!report.chat.sameAuthorizedChannelIds) throw new Error("Authorized channel comparison failed");
  await c.query("ROLLBACK");
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/query-benchmark.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (e: any) {
  await c.query("ROLLBACK").catch(() => {});
  console.error(JSON.stringify({ failed: true, code: e.code ?? "ERROR",
    localError: e.code ? undefined : e.message }));
  process.exitCode = 1;
} finally { c.release(); await pool.end(); await compilerPool.end(); }
