// Disposable local PostgreSQL only. Never use the application's database URLs.
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { openSync, closeSync } from "node:fs";
import net from "node:net";
import { resolve } from "node:path";
import pg from "pg";
import { startIsolatedS3 } from "./test-support/isolated-s3.mjs";

const output = resolve("generated-artifacts/backend-incident");
const source = resolve(process.env.TEST_SOURCE_DIR || ".");
const label = process.env.TEST_RUN_LABEL || "full-suite";
if (!/^[a-z0-9-]+$/.test(label)) throw new Error("Invalid test report label");
await mkdir(output, { recursive: true });
const dir = await mkdtemp("/tmp/incident-suite-");
const socket = `${dir}/socket`;
await mkdir(socket);
const reservation = net.createServer().listen(0, "127.0.0.1");
await new Promise(resolve => reservation.once("listening", resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const env = { ...process.env, NODE_ENV: "test" };
for (const key of Object.keys(env)) {
  if (/(KEY|PASSWORD|SECRET|TOKEN|PRIVATE|SERVICE_ACCOUNT|DSN)$/.test(key)
    || key.startsWith("AWS_") || key.startsWith("DEV_ADMIN_")) delete env[key];
}
const url = `postgresql://incident_test@127.0.0.1:${port}/postgres`;
Object.assign(env, {
  DATABASE_URL: url, NEON_DATABASE_URL: url, RAILWAY_DATABASE_URL: url,
  SESSION_SECRET: "isolated-test-only",
  // Classifier unit tests replace fetch; this is not a real provider key.
  ANTHROPIC_API_KEY: "isolated-test-fixture-not-a-credential",
});
delete env.RAILWAY_DATABASE_PUBLIC_ENDPOINT;
const command = (name, args) => execFileSync(name, args, {
  env, cwd: source, stdio: "pipe", timeout: 60000, maxBuffer: 16 * 1024 * 1024,
});
let started = false, client, s3;
try {
  s3 = await startIsolatedS3(dir);
  Object.assign(env, s3.env);
  command("initdb", ["-D", `${dir}/data`, "-U", "incident_test", "-A", "trust", "--no-locale"]);
  command("pg_ctl", ["-D", `${dir}/data`, "-l", `${dir}/postgres.log`,
    "-o", `-h 127.0.0.1 -p ${port} -k ${socket} -F`, "-w", "start"]);
  started = true;
  client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
  const exported = command("npx", ["drizzle-kit", "export"]).toString();
  const offset = exported.indexOf("CREATE ");
  if (offset < 0) throw new Error("No schema DDL was exported");
  // Export can repeat a unique constraint as a same-named unique index.
  // This normalization is confined to disposable test setup.
  await client.query(exported.slice(offset)
    .replace(/CREATE (UNIQUE )?INDEX "/g, "CREATE $1INDEX IF NOT EXISTS \""));
  await client.query(await readFile(resolve(source, "migrations/0085_external_access.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0089_unified_notifications.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0090_document_folder_hierarchy.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0091_category_rules_engine.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0092_portal_workflow_integration.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0093_operational_rules_engine.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0094_documents_workspace_content.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0095_documents_soft_delete_and_carrier_folders.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0096_access_applications.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0097_access_application_load_type.sql"), "utf8"));
  await client.query(await readFile(resolve(source, "migrations/0098_invoice_aging_alert_guard.sql"), "utf8"));
  // CREATE INDEX CONCURRENTLY must run statement by statement, as in production.
  command("psql", [url, "-X", "-v", "ON_ERROR_STOP=1", "-f", "migrations/0099_missing_unique_indexes.sql"]);
  // Exercise the actual pending production migration against fresh empty
  // tables, not just Drizzle's tables-only approximation of its constraints.
  await client.query("DROP TABLE service_ticket_email_outbox,service_ticket_status_history,service_tickets,service_ticket_assignments CASCADE");
  await client.query(await readFile(resolve(source, "migrations/0063_service_tickets.sql"), "utf8"));
  const ticketTriggers = await client.query(`SELECT count(*)::int AS n FROM pg_trigger g
    JOIN pg_class t ON t.oid=g.tgrelid WHERE t.relname IN ('service_tickets','service_ticket_status_history') AND NOT g.tgisinternal`);
  if (ticketTriggers.rows[0].n !== 3) throw new Error("Service Tickets migration trigger validation failed");
  for (const file of ["0023_funding_receipts.sql", "0056_contractor_payroll.sql",
    "0059_broker_activity_atomic_capture.sql"]) {
    const text = await readFile(resolve(source, "migrations", file), "utf8");
    const functions = [...text.matchAll(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$(\w*)\$[\s\S]*?\$\1\$\s*;/g)].map(m => m[0]);
    const triggers = [...text.matchAll(/CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER[\s\S]*?EXECUTE (?:FUNCTION|PROCEDURE)[\s\S]*?;/g)].map(m => m[0]);
    for (const sql of [...functions, ...triggers]) await client.query(sql);
  }
  await client.query(`INSERT INTO users(id,email,first_name,role,status,is_test_account) VALUES
    ('isolated-admin','admin@example.invalid','Isolated','admin','active',true),
    ('isolated-employee','employee@example.invalid','Isolated','employee','active',true),
    ('admin-1','support@example.invalid','Fictional Support Contact','employee','active',false)`);
  await client.query("INSERT INTO chat_channels(name,type) VALUES('general','channel'),('operations','channel')");
  await client.query("INSERT INTO clients(name,status) VALUES('Isolated Test Carrier','active')");
  await client.query("INSERT INTO broker_confirmation_settings(id,public_base_url) VALUES(1,'https://example.invalid') ON CONFLICT DO NOTHING");
  await client.query("INSERT INTO broker_collection_settings(id) VALUES(1) ON CONFLICT DO NOTHING");
  await client.query("INSERT INTO email_broadcast_dispatch(id) VALUES(1) ON CONFLICT DO NOTHING");
  console.log(JSON.stringify({ serviceTicketsMigrationValidated: true, ticketTriggers: ticketTriggers.rows[0].n }));
  await client.end();
  client = null;
  const tests = process.env.TEST_FILES?.split(",") || command("find", ["server", "client", "shared", "scripts", "-type", "f",
    "(", "-name", "*.test.ts", "-o", "-name", "*.test.tsx", "-o", "-name", "*.spec.ts", ")"])
    .toString().trim().split("\n").sort();
  const fd = openSync(`${output}/${label}.log`, "w");
  console.log(JSON.stringify({ isolated: true, testFiles: tests.length, startedAt: new Date().toISOString() }));
  const timeoutMs = Math.max(60_000, parseInt(process.env.TEST_TIMEOUT_MS || "900000", 10) || 900_000);
  const result = await new Promise(resolve => {
    const child = spawn("npx", ["tsx", "--test", "--test-concurrency=1", ...tests],
      { env, cwd: source, stdio: ["ignore", fd, fd] });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.once("exit", (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
  closeSync(fd);
  console.log(JSON.stringify({ suite: result, finishedAt: new Date().toISOString() }));
  if (result.code !== 0) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ setupFailed: true, code: error.code ?? null,
    message: String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[redacted-url]").slice(0, 500) }));
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
  await s3?.close();
  if (started) command("pg_ctl", ["-D", `${dir}/data`, "-m", "immediate", "-w", "stop"]);
  await rm(dir, { recursive: true, force: true });
}
