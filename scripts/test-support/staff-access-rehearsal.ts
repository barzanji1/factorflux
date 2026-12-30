/**
 * Runs the built server against the disposable database (never a live one):
 *   npm run build && TEST_FILES=scripts/test-support/staff-access-rehearsal.ts npm test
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
const mailLog = "/tmp/staff-mail.jsonl", serverLog = "generated-artifacts/backend-incident/staff-server.log";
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

type Server = Awaited<ReturnType<typeof start>>;
const password = "Rehearsal-only-password-1";
const login = (server: Server, username: string, secret = password) => server.call("/api/auth/login", { username, password: secret });

test("demo accounts: invitation, admin access, metrics, expiry and revocation over HTTP", { timeout: 150000 }, async () => {
  writeFileSync(mailLog, ""); writeFileSync(serverLog, "");
  await db.query("UPDATE users SET password=$1 WHERE id='isolated-admin'", [await bcrypt.hash(password, 10)]);
  const config = { PUBLIC_APP_URL: "https://factorflux.io" };
  const admin = await start(config), ron = await start(config), anonymous = await start(config);
  assert.equal((await login(admin, "admin@example.invalid")).status, 200);

  const created = await admin.call("/api/admin/users", { firstName: "Demo", lastName: "Person", email: "demo@example.invalid",
    role: "admin", accountType: "demo", accessExpiresOn: "", signIn: "invitation", password: "" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.invitationSent, true);
  assert.equal(created.body.accountType, "demo");
  assert.equal(created.body.accessExpiresAt, null);
  assert.equal(created.body.welcomeEmailSent, false);
  assert.equal("password" in created.body, false);
  const id = created.body.id;
  const sent = mails().filter(m => [m.to].flat().includes("demo@example.invalid"));
  assert.equal(sent.length, 1, "only the invitation is emailed");
  const link = String(sent[0].text).match(/https?:\/\/[^\s<"]+/)![0];
  assert.match(link, /^https:\/\/factorflux\.io\/staff-invite#token=[\w-]{43}$/);
  assert.doesNotMatch(sent[0].text, /Temporary Password/);
  const token = link.split("token=")[1];
  const listed = async () => (await admin.call("/api/admin/users")).body.find((u: any) => u.id === id);
  assert.equal((await listed()).invitation, "pending");
  assert.equal((await login(ron, "demo@example.invalid")).status, 401);

  // Customer activation stays paused; the staff link does not depend on it.
  assert.equal((await anonymous.call("/api/auth/activate", { token })).status, 503);
  assert.equal((await anonymous.call("/api/auth/staff-invitation", { token })).status, 200);
  assert.equal((await anonymous.call("/api/auth/staff-invitation/accept", { token, password })).status, 201);
  assert.equal((await anonymous.call("/api/auth/staff-invitation/accept", { token, password })).status, 410);
  assert.equal((await login(ron, "demo@example.invalid")).status, 200);
  assert.equal((await ron.call("/api/admin/users")).status, 200, "full admin access");
  assert.equal((await ron.call(`/api/admin/users/${id}`, { accountType: "staff" }, "PATCH")).status, 400);
  assert.equal((await listed()).invitation, null);

  // Demo work and hours are not employee productivity; audit records remain.
  await db.query("INSERT INTO time_entries(user_id,clock_in_time,status) VALUES($1,now(),'clocked_in')", [id]);
  await db.query("INSERT INTO invoices(invoice_number,client_id,load_id,amount,status,due_date,assigned_to) VALUES('DEMO-METRIC',1,NULL,5,'pending',now(),$1)", [id]);
  for (const path of ["/api/time-tracking/summary", "/api/time-tracking/live", "/api/reports/agent", "/api/reports/agent-performance"]) {
    const report = await admin.call(path);
    assert.equal(report.status, 200, path);
    assert.ok(!JSON.stringify(report.body).includes(id), path);
  }
  assert.equal((await admin.call(`/api/time-tracking/agent/${id}`)).status, 404);

  // Suspension signs the account out at once.
  assert.equal((await admin.call(`/api/admin/users/${id}`, { status: "suspended" }, "PATCH")).status, 200);
  assert.equal((await ron.call("/api/admin/users")).status, 401);
  assert.equal((await login(ron, "demo@example.invalid")).status, 403);
  assert.equal((await admin.call(`/api/admin/users/${id}`, { status: "active" }, "PATCH")).status, 200);

  // Expiry applies on the next request, before the periodic sweep.
  assert.equal((await login(ron, "demo@example.invalid")).status, 200);
  await db.query("UPDATE users SET access_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
  assert.equal((await ron.call("/api/admin/users")).status, 403);
  assert.equal((await login(ron, "demo@example.invalid")).status, 403);
  assert.equal((await admin.call(`/api/admin/users/${id}`, { status: "active" }, "PATCH")).status, 400);
  assert.equal((await admin.call(`/api/admin/users/${id}`, { accessExpiresOn: "2020-01-01" }, "PATCH")).status, 400);
  await db.query("UPDATE users SET status='inactive' WHERE id=$1", [id]);
  assert.equal((await admin.call(`/api/admin/users/${id}`, { accessExpiresOn: null }, "PATCH")).body.status, "active");
  assert.equal((await login(ron, "demo@example.invalid")).status, 200);

  // The temporary-password path is unchanged and defaults to a staff account.
  const staff = await admin.call("/api/admin/users", { firstName: "Usual", lastName: "Agent", email: "usual@example.invalid", role: "employee", password: "Temp-pass-1234" });
  assert.equal(staff.status, 201); assert.equal(staff.body.accountType, "staff"); assert.equal(staff.body.welcomeEmailSent, true);

  // Deleting an account that holds records removes access and the listing, never the records.
  await db.query("INSERT INTO activities(user_id,type,entity_type,entity_id,description) VALUES($1,'note','user',0,'kept')", [id]);
  const removed = await admin.call(`/api/admin/users/${id}`, undefined, "DELETE");
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal((await ron.call("/api/admin/users")).status, 401);
  assert.equal((await login(ron, "demo@example.invalid")).status, 401);
  assert.equal(await listed(), undefined);
  assert.ok(!JSON.stringify((await admin.call("/api/time-tracking/live")).body).includes(id));
  assert.deepEqual(await one("SELECT status,email,password,first_name FROM users WHERE id=$1", [id]),
    { status: "deleted", email: null, password: null, first_name: "Demo" });
  for (const table of ["activities WHERE user_id", "invoices WHERE assigned_to", "time_entries WHERE user_id"]) {
    assert.ok((await one(`SELECT count(*)::int AS n FROM ${table}=$1`, [id])).n > 0, table);
  }
  assert.equal((await admin.call(`/api/admin/users/${id}`, { status: "active" }, "PATCH")).status, 404);
  assert.equal((await admin.call(`/api/admin/users/${id}`, undefined, "DELETE")).status, 404);
  assert.equal((await admin.call("/api/admin/users/isolated-admin", undefined, "DELETE")).status, 400);
  const again = await admin.call("/api/admin/users", { firstName: "Demo", lastName: "Again", email: "demo@example.invalid", role: "employee", password: "Temp-pass-1234" });
  assert.equal(again.status, 201, "the email can be used again");
  const audit = (await db.query("SELECT DISTINCT event_type FROM event_ledger WHERE payload_json->>'userId'=$1", [id])).rows.map(r => r.event_type).sort();
  assert.deepEqual(audit, ["staff_account_created", "staff_account_deleted", "staff_account_updated", "staff_invitation_accepted", "staff_invitation_issued"]);
  for (const server of [admin, ron, anonymous]) await server.stop();
});
