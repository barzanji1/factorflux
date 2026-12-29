/**
 * Runs the built server against the disposable database (never a live one):
 *   npm run build && TEST_FILES=scripts/test-support/release-rehearsal.ts npm test
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, openSync } from "node:fs";
import net from "node:net";
import bcrypt from "bcryptjs";
import pg from "pg";

assert.ok(process.env.DATABASE_URL?.includes("incident_test@127.0.0.1"), "disposable test database only");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const one = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0];
const mailLog = "/tmp/rehearsal-mail.jsonl", serverLog = "generated-artifacts/backend-incident/rehearsal-server.log";
const running = new Set<ChildProcess>();
after(async () => { for (const child of running) child.kill("SIGKILL"); await db.end(); });

const mails = () => existsSync(mailLog) ? readFileSync(mailLog, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
async function until<T>(check: () => Promise<T>, what: string): Promise<T> {
  for (let i = 0; i < 150; i++) { try { const value = await check(); if (value) return value; } catch { /* starting */ } await new Promise(r => setTimeout(r, 200)); }
  throw new Error(`timed out: ${what}`);
}
async function start(extra: Record<string, string | undefined> = {}) {
  const reserve = net.createServer().listen(0, "127.0.0.1");
  await new Promise(resolve => reserve.once("listening", resolve));
  const port = (reserve.address() as net.AddressInfo).port;
  await new Promise(resolve => reserve.close(resolve));
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", PORT: String(port), VAULT_SECRET: "isolated-rehearsal-only",
    RESEND_API_KEY: "rehearsal-not-a-real-key", REHEARSAL_MAIL_LOG: mailLog, ...extra };
  delete env.NODE_TEST_CONTEXT;
  for (const [key, value] of Object.entries(extra)) if (value === undefined) delete env[key];
  const out = openSync(serverLog, "a");
  const child = spawn("node", ["--import", "./scripts/test-support/release-preload.mjs", "dist/index.js"], { env, stdio: ["ignore", out, out] });
  running.add(child);
  const base = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
  let cookie = "";
  const call = async (path: string, body?: unknown, method = body ? "POST" : "GET") => {
    const response = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined,
      headers: { "content-type": "application/json", "x-forwarded-proto": "https", origin: `https://${host}`, cookie } });
    const set = response.headers.getSetCookie().find(value => value.startsWith("connect.sid="));
    if (set) cookie = set.split(";")[0];
    return { status: response.status, body: await response.json().catch(() => ({})) as any };
  };
  await until(async () => (await call("/api/auth/permissions")).status === 401, "server start");
  const stop = () => new Promise<void>(resolve => { child.once("exit", () => { running.delete(child); resolve(); }); child.kill("SIGTERM"); });
  return { call, stop };
}
const signInAdmin = async (server: Awaited<ReturnType<typeof start>>) => assert.equal(
  (await server.call("/api/auth/login", { username: "admin@example.invalid", password: "Rehearsal-only-password-1" })).status, 200);

const invoice = async (number: string, days: number) => (await one(`INSERT INTO invoices(invoice_number,client_id,load_id,amount,status,due_date,funded_at)
  VALUES($1,1,NULL,1,'funded',now(),now()-make_interval(days=>$2)) RETURNING id`, [number, days])).id as number;
const alerts = async () => (await db.query("SELECT invoice_id||':'||alert_type||'='||count(*) v FROM invoice_aging_alerts GROUP BY invoice_id,alert_type ORDER BY invoice_id,alert_type")).rows.map(r => r.v).join(" ");
const timeline = async () => (await one("SELECT count(*)::int n FROM event_ledger WHERE event_type='invoice_aging_alert_triggered'")).n as number;
const alerted = (id: number) => until(async () => (await one("SELECT 1 FROM invoice_aging_alerts WHERE invoice_id=$1", [id])), "aging job ran");

test("real server restarts and two hosts at once never duplicate an aging alert", { timeout: 120000 }, async () => {
  writeFileSync(mailLog, ""); writeFileSync(serverLog, "");
  await db.query("DROP INDEX invoice_aging_alert_invoice_type_unique"); // the live database's state
  execFileSync("psql", [process.env.DATABASE_URL!, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "migrations/rollback/0098_invoice_aging_alert_guard.down.sql"]);
  const legacy = await invoice("REHEARSAL-LEGACY", 65);
  for (let i = 0; i < 3; i++) await db.query("INSERT INTO invoice_aging_alerts(invoice_id,alert_type) VALUES($1,'day_60')", [legacy]);
  execFileSync("psql", [process.env.DATABASE_URL!, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "migrations/0098_invoice_aging_alert_guard.sql"]);

  const created: number[] = [];
  for (let restart = 1; restart <= 3; restart++) {
    created.push(await invoice(`REHEARSAL-RESTART-${restart}`, 65)); // proves the job ran on this start
    const server = await start();
    await alerted(created.at(-1)!);
    await new Promise(r => setTimeout(r, 1500));
    await server.stop();
  }
  for (let round = 1; round <= 2; round++) {
    created.push(await invoice(`REHEARSAL-BOTH-${round}`, 95));
    const hosts = await Promise.all([start({ RAILWAY_ENVIRONMENT: "rehearsal" }), start({ REPL_ID: "rehearsal" })]);
    await alerted(created.at(-1)!);
    await new Promise(r => setTimeout(r, 2000));
    await Promise.all(hosts.map(h => h.stop()));
  }
  const expected = [`${legacy}:day_60=3`, ...created.slice(0, 3).map(id => `${id}:day_60=1`),
    ...created.slice(3).map(id => `${id}:day_60=1 ${id}:day_90=1`)].join(" ");
  assert.equal(await alerts(), expected);
  assert.equal(await timeline(), 3 + 2 * 2, "one timeline entry per new alert, none for old ones");
});

test("every account link uses the configured address, and none is sent without a usable one", { timeout: 120000 }, async () => {
  await db.query("UPDATE users SET password=$1 WHERE id='isolated-admin'", [await bcrypt.hash("Rehearsal-only-password-1", 10)]);
  const carrier = (await one("INSERT INTO clients(name,status,cargo_type) VALUES('Rehearsal Carrier','active','otr_load') RETURNING id")).id;
  // Self-registration is closed in production; an unverified account can still ask for its link again.
  await db.query("INSERT INTO carrier_portal_users(email,password_hash,company_name,status) VALUES('signup@example.invalid',$1,'Rehearsal Unverified','pending')",
    [await bcrypt.hash("Rehearsal-only-password-1", 10)]);
  const verification = (server: Awaited<ReturnType<typeof start>>) => server.call("/api/client/request-verification",
    { email: "signup@example.invalid", password: "Rehearsal-only-password-1" });
  const linkIn = (mail: any) => String(mail.text).match(/https?:\/\/[^\s<"]+/)?.[0] ?? "";
  const mailTo = (email: string, path: string) => until(async () => mails().find(m => [m.to].flat().includes(email) && m.text.includes(path)), `mail ${path}`);

  // Activation stays paused when its setting is absent, whatever the link address is.
  const good = { PUBLIC_APP_URL: "https://factorflux.io" };
  let server = await start(good);
  assert.equal((await server.call("/api/auth/activate", { token: "x" })).status, 503);
  await server.stop();

  // "verified-web" is set only inside this disposable rehearsal, to reach the reset flow.
  server = await start({ ...good, PORTAL_INVITATION_ACTIVATION: "verified-web" });
  await signInAdmin(server);
  writeFileSync(mailLog, "");
  const staff = await server.call("/api/admin/users", { firstName: "New", lastName: "Agent", email: "agent@example.invalid", role: "employee", password: "Temp-pass-1234" });
  assert.equal(staff.status, 201); assert.equal(staff.body.welcomeEmailSent, true);
  assert.equal(linkIn(await mailTo("agent@example.invalid", "/login")), "https://factorflux.io/login");
  // This screen returns the message for staff to copy; it does not send it.
  const installer = await server.call("/api/email/installer-links", { email: "installer@example.invalid" });
  assert.equal(installer.status, 200);
  assert.ok(installer.body.emailContent.html.includes('href="https://factorflux.io/api/desktop/download/windows"'));
  const invited = await server.call("/api/access/invitations", { role: "carrier", companyId: carrier, email: "owner@example.invalid" });
  assert.equal(invited.body.deliverySent, true);
  const invitation = linkIn(await mailTo("owner@example.invalid", "/activate"));
  assert.match(invitation, /^https:\/\/factorflux\.io\/activate#token=[\w-]{43}$/);
  const token = invitation.split("token=")[1];
  assert.equal((await server.call("/api/auth/invitation", { token })).status, 200);
  assert.equal((await server.call("/api/auth/activate", { token, displayName: "Owner", password: "Rehearsal-only-password-1" })).status, 201);
  writeFileSync(mailLog, "");
  assert.equal((await server.call("/api/auth/recovery", { email: "owner@example.invalid" })).status, 200);
  const reset = linkIn(await mailTo("owner@example.invalid", "/reset-password"));
  assert.match(reset, /^https:\/\/factorflux\.io\/reset-password#token=[\w-]{43}$/);
  assert.equal((await server.call("/api/auth/reset", { token: reset.split("token=")[1], password: "Rehearsal-only-password-2" })).status, 200);
  const signup = await verification(server);
  assert.equal(signup.body.verificationEmailSent, true, JSON.stringify(signup));
  const verify = linkIn(await mailTo("signup@example.invalid", "/api/client/verify-email"));
  assert.match(verify, /^https:\/\/factorflux\.io\/api\/client\/verify-email\?token=[\w-]{43}$/);
  assert.ok(!readFileSync(mailLog, "utf8").includes("factorflux.co/"));
  await server.stop();

  let index = 0;
  for (const bad of [undefined, "", "http://factorflux.io", "https://factorflux.io/portal", "not a url", "https://demo.replit.dev"]) {
    server = await start({ PUBLIC_APP_URL: bad });
    await signInAdmin(server);
    writeFileSync(mailLog, "");
    const i = ++index, label = JSON.stringify(bad);
    const agent = await server.call("/api/admin/users", { firstName: "No", lastName: "Link", email: `nolink${i}@example.invalid`, role: "employee", password: "Temp-pass-1234" });
    assert.equal(agent.status, 201, label); assert.equal(agent.body.welcomeEmailSent, false, label);
    assert.equal((await server.call("/api/email/installer-links", { email: "installer@example.invalid" })).status, 503, label);
    const pending = await server.call("/api/access/invitations", { role: "carrier", companyId: carrier, email: `nolink-owner${i}@example.invalid` });
    assert.equal(pending.body.deliverySent, false, label);
    assert.equal((await server.call("/api/auth/recovery", { email: "owner@example.invalid" })).status, 200, label);
    const unsent = await verification(server);
    assert.equal(unsent.body.verificationEmailSent, false, `${label} ${JSON.stringify(unsent)}`);
    await new Promise(r => setTimeout(r, 500));
    assert.equal(mails().filter(m => /token=|\/login|\/api\/desktop/.test(`${m.text}${m.html}`)).length, 0, label);
    await server.stop();
  }
});
