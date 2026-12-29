import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { safeNotificationDestination } from "./unifiedNotifications";
import { randomUUID } from "node:crypto";
import express from "express";
import session from "express-session";
import { pool } from "../db";
import { createExternalAccess, credentialRealms } from "./externalAccess";
import { createAccessApplications } from "./accessApplications";
import { registerAccessApplicationRoutes } from "../routes/accessApplications";
import { registerUnifiedAuth } from "../routes/unifiedAuth";
import type { RequestHandler } from "express";

after(() => pool.end());
const run = randomUUID().slice(0, 8);
const mail: Array<{ to: string; token: string }> = [];
const access = createExternalAccess(async data => { mail.push(data); return true; });
const password = "Fictional-access-test-291!";

test("access applications: submit, duplicates, review, approval, activation, rejection, authorization", { timeout: 120000 }, async t => {
  const where = (await pool.query("SELECT current_database() AS db,current_user AS actor")).rows[0];
  assert.deepEqual([where.db, where.actor], ["postgres", "incident_test"]);
  // The versioned migration is the only source of this table and is rerunnable.
  await pool.query(await readFile("migrations/0096_access_applications.sql", "utf8"));
  await pool.query(await readFile("migrations/0097_access_application_load_type.sql", "utf8"));
  assert.doesNotMatch(await readFile("server/index.ts", "utf8"), /ensureAccessApplications|CREATE TABLE|ALTER TABLE/);

  const users: Record<string, string> = {};
  for (const role of ["admin", "manager", "employee"]) {
    users[role] = `apply-${role}-${run}`;
    await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,$3,'active')", [users[role], `${users[role]}@example.invalid`, role]);
  }
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(session({ secret: "isolated", resave: false, saveUninitialized: false }));
  const authenticate: RequestHandler = (req: any, res, next) => {
    const role = req.get("x-test-role");
    if (!role) return void res.status(401).json({ message: "Not authenticated." });
    req.user = { id: users[role], role };
    next();
  };
  registerUnifiedAuth(app, authenticate);
  registerAccessApplicationRoutes(app, authenticate, createAccessApplications(access));
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  let ip = 0;
  const call = async (method: string, path: string, body?: unknown, role?: string, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, body: body ? JSON.stringify(body) : undefined,
      headers: { "content-type": "application/json", "x-forwarded-for": headers["x-forwarded-for"] ?? `10.0.0.${++ip % 250}`, ...(role ? { "x-test-role": role } : {}), ...headers } });
    return { status: response.status, body: await response.json().catch(() => ({})) as any, cookie: response.headers.get("set-cookie") };
  };
  const form = (role: "carrier" | "broker", key: string, extra: Record<string, unknown> = {}) => ({
    role, companyName: `${key} Freight ${run}`, contactName: "Fictional Person", email: `${key}-${run}@example.invalid`,
    phone: "(555) 010-2000", address: "1 Test Road", city: "Denver", state: "co", zipCode: "80202",
    mcNumber: `MC ${parseInt(run, 16) % 100000}${key.length}`, dotNumber: "", comments: "",
    ...(role === "carrier" ? { fleetSize: "3" } : { website: "" }), ...extra,
  });
  const submit = (body: object) => call("POST", "/api/auth/apply", body);
  const idOf = async (email: string) => (await pool.query("SELECT id FROM access_applications WHERE email=$1 ORDER BY id DESC", [email])).rows[0]?.id as number;
  const state = async (reference: string, email: string) => (await call("POST", "/api/auth/apply/status", { reference, email })).body.status;
  const count = async (table: string) => (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;

  const carrier = form("carrier", "alpha"), broker = form("broker", "bravo");
  let carrierRef = "", brokerRef = "";

  await t.test("submission stores a pending record and creates no account, company or session", async () => {
    const before = [await count("clients"), await count("brokers"), await count("carrier_portal_users"), await count("broker_portal_users")];
    const first = await submit(carrier), second = await submit(broker);
    assert.equal(first.status, 202);
    assert.equal(first.cookie, null);
    carrierRef = first.body.reference; brokerRef = second.body.reference;
    assert.deepEqual([await count("clients"), await count("brokers"), await count("carrier_portal_users"), await count("broker_portal_users")], before);
    assert.equal(await state(carrierRef, carrier.email), "open");
    assert.equal((await submit({ ...carrier, status: "approved" })).status, 400);
    assert.equal((await submit({ ...carrier, taxId: "12-3456789" })).status, 400);
    assert.equal((await submit(form("broker", "nomc", { mcNumber: "" }))).status, 400);
    assert.equal((await call("POST", "/api/auth/apply", carrier, undefined, { origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status, 403);
  });

  await t.test("new applications reach only permitted reviewers, once, without applicant data", async () => {
    const inbox = async (email: string) => (await pool.query(`SELECT n.* FROM notifications n JOIN access_applications a ON a.id=n.entity_id
      WHERE n.entity_type='access_application' AND a.email=$1 ORDER BY n.user_id`, [email])).rows;
    const recipients = async (email: string) => (await inbox(email)).map(row => row.user_id).filter((id: string) => Object.values(users).includes(id));
    assert.deepEqual(await recipients(carrier.email), [users.admin, users.manager]);
    const alert = (await inbox(carrier.email))[0];
    assert.doesNotMatch(`${alert.title} ${alert.message} ${alert.action_url}`, new RegExp(`${run}|Fictional`));
    assert.equal(safeNotificationDestination("staff", alert.action_url), alert.action_url);
    const before = (await inbox(carrier.email)).length;
    await submit(carrier);
    assert.equal((await inbox(carrier.email)).length, before);
    for (const [permission, granted, kind, expected] of [["brokers", true, "carrier", false], ["brokers", true, "broker", true], ["brokers", false, "broker", false]] as const) {
      await pool.query("INSERT INTO user_permissions(user_id,permission,granted) VALUES($1,$2,$3)", [users.manager, permission, granted]);
      const applicant = form(kind, `notify-${kind}-${granted}`);
      await submit(applicant);
      assert.equal((await recipients(applicant.email)).includes(users.manager), expected, `${permission} ${granted} ${kind}`);
      await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [users.manager]);
      await pool.query("DELETE FROM access_applications WHERE email=$1", [applicant.email]);
    }
  });

  await t.test("status needs both the reference and its email, and answers nothing else", async () => {
    const lookup = (reference: string, email: string) => call("POST", "/api/auth/apply/status", { reference, email });
    const unknown = await lookup("A".repeat(24), "nobody@example.invalid");
    for (const response of [await lookup(carrierRef, broker.email), await lookup("A".repeat(24), carrier.email),
      await lookup(carrierRef, carrier.email), await lookup("A".repeat(24), `${users.employee}@example.invalid`)]) {
      assert.deepEqual(response.body, unknown.body);
      assert.deepEqual(Object.keys(response.body).sort(), ["message", "status"]);
    }
    assert.equal((await call("GET", `/api/auth/apply/status?email=${carrier.email}`)).status >= 400, true);
    assert.equal((await lookup("", carrier.email)).status, 400);
    const headers = { "x-forwarded-for": "192.0.2.77" };
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await call("POST", "/api/auth/apply/status", { reference: "A".repeat(24), email: carrier.email }, undefined, headers)).status;
    assert.equal(last, 429);
  });

  await t.test("duplicates and honeypot answer identically but store nothing", async () => {
    const rows = await count("access_applications");
    const repeat = await submit(carrier), bot = await submit(form("carrier", "robot", { faxExtension: "1" }));
    assert.equal(repeat.status, 202);
    assert.equal(bot.status, 202);
    assert.equal(await count("access_applications"), rows);
    assert.equal(await state(repeat.body.reference, carrier.email), "open");
  });

  await t.test("per-connection rate limit", async () => {
    const headers = { "x-forwarded-for": "192.0.2.9" };
    for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/auth/apply", carrier, undefined, headers)).status, 202);
    assert.equal((await call("POST", "/api/auth/apply", carrier, undefined, headers)).status, 429);
  });

  await t.test("only admins and managers can list, read or decide", async () => {
    const id = await idOf(carrier.email);
    for (const [path, method, body] of [["", "GET"], [`/${id}`, "GET"], [`/${id}/approve`, "POST", { createCompany: true, verified: true }], [`/${id}/decline`, "POST", {}]] as const) {
      assert.equal((await call(method, `/api/access/applications${path}`, body as any)).status, 401);
      assert.equal((await call(method, `/api/access/applications${path}`, body as any, "employee")).status, 403);
    }
    assert.equal((await call("GET", "/api/access/applications", undefined, "admin")).body.total, 2);
    await pool.query("INSERT INTO user_permissions(user_id,permission) VALUES($1,'brokers')", [users.manager]);
    const scoped = await call("GET", "/api/access/applications", undefined, "manager");
    assert.deepEqual(scoped.body.items.map((item: any) => item.role), ["broker"]);
    assert.equal((await call("GET", `/api/access/applications/${id}`, undefined, "manager")).status, 404);
    await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [users.manager]);
  });

  await t.test("approval creates the company, invites, and only activation creates the account", async () => {
    const id = await idOf(carrier.email), path = `/api/access/applications/${id}/approve`;
    assert.equal((await call("POST", path, { createCompany: true }, "admin")).status, 400);
    const approved = await call("POST", path, { createCompany: true, verified: true, note: "internal only", loadType: "otr_load" }, "admin");
    assert.equal(approved.status, 200, approved.body.message);
    assert.equal(approved.body.deliverySent, true);
    assert.equal(mail.at(-1)!.to, carrier.email);
    assert.equal((await credentialRealms(carrier.email)).length, 0);
    assert.equal((await call("POST", path, { createCompany: true, verified: true, loadType: "otr_load" }, "admin")).status, 409);
    const publicStatus = (await call("POST", "/api/auth/apply/status", { reference: carrierRef, email: carrier.email })).body;
    assert.equal(publicStatus.status, "approved");
    assert.doesNotMatch(JSON.stringify(publicStatus), /internal only|companyId|reviewed/);
    await access.activate({ token: mail.at(-1)!.token, displayName: "Fictional Person", password });
    const login = await call("POST", "/api/auth/login", { username: carrier.email, password });
    assert.equal(login.status, 200);
    assert.equal(login.body.identity.role, "carrier");
    assert.equal(login.body.identity.companyId, approved.body.application.companyId);
    const bound = (await pool.query(`SELECT i.carrier_id,i.broker_id,i.email,u.carrier_id AS account_company,c.name
      FROM access_applications a JOIN external_access_invitations i ON i.id=a.invitation_id
      JOIN carrier_portal_users u ON u.id=i.carrier_user_id JOIN clients c ON c.id=a.carrier_id WHERE a.id=$1`, [id])).rows[0];
    assert.deepEqual(bound, { carrier_id: approved.body.application.companyId, broker_id: null, email: carrier.email,
      account_company: approved.body.application.companyId, name: carrier.companyName });
  });

  await t.test("existing company must be linked, not duplicated; identity conflicts roll back", async () => {
    const existing = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status) VALUES($1,'Contact','c@example.invalid','5550100000','active') RETURNING id", [broker.companyName])).rows[0].id;
    const id = await idOf(broker.email), path = `/api/access/applications/${id}/approve`;
    const detail = await call("GET", `/api/access/applications/${id}`, undefined, "admin");
    assert.equal(detail.body.matches[0].id, existing);
    const companies = await count("brokers");
    assert.equal((await call("POST", path, { createCompany: true, verified: true }, "admin")).status, 409);
    const linked = await call("POST", path, { companyId: existing, verified: true }, "admin");
    assert.equal(linked.status, 200, linked.body.message);
    assert.equal(await count("brokers"), companies);
    await access.activate({ token: mail.at(-1)!.token, displayName: "Fictional Person", password });
    assert.equal((await call("POST", "/api/auth/login", { username: broker.email, password })).body.identity.role, "broker");

    const clash = form("carrier", "staffclash", { email: `${users.employee}@example.invalid` });
    await submit(clash);
    const clients = await count("clients");
    const blocked = await call("POST", `/api/access/applications/${await idOf(clash.email)}/approve`, { createCompany: true, verified: true, loadType: "otr_load" }, "admin");
    assert.equal(blocked.status, 409);
    assert.equal(await count("clients"), clients);
    assert.equal((await pool.query("SELECT status FROM access_applications WHERE email=$1", [clash.email])).rows[0].status, "pending");
  });

  await t.test("linking rejects a different authority number or unavailable company; one of two approvals wins", async () => {
    const applicant = form("carrier", "echo", { mcNumber: "7700001" });
    await submit(applicant);
    const path = `/api/access/applications/${await idOf(applicant.email)}/approve`;
    const company = async (mc: string, status = "active") => (await pool.query(
      "INSERT INTO clients(name,mc_number,status) VALUES($1,$2,$3) RETURNING id", [`link-${mc}-${run}`, mc, status])).rows[0].id;
    const sent = mail.length;
    assert.equal((await call("POST", path, { companyId: await company("7700999"), verified: true, loadType: "otr_load" }, "admin")).status, 409);
    assert.equal((await call("POST", path, { companyId: await company("", "inactive"), verified: true, loadType: "otr_load" }, "admin")).status, 404);
    assert.equal((await call("POST", path, { companyId: 2000000000, verified: true, loadType: "otr_load" }, "admin")).status, 404);
    assert.equal(mail.length, sent);
    const right = await company("MC-7700001");
    const both = await Promise.all([1, 2].map(() => call("POST", path, { companyId: right, verified: true, loadType: "otr_load" }, "admin")));
    assert.deepEqual(both.map(response => response.status).sort(), [200, 409]);
    assert.equal(mail.length, sent + 1);
    assert.equal((await pool.query("SELECT carrier_id FROM external_access_invitations WHERE email=$1", [applicant.email])).rows[0].carrier_id, right);
    assert.equal((await credentialRealms(applicant.email)).length, 0);
  });

  await t.test("the requested load type is stored, and the reviewer's assignment persists without overwriting", async () => {
    const review = async (key: string, requested?: string) => {
      const applicant = form("carrier", key, requested ? { requestedLoadType: requested } : {});
      assert.equal((await submit(applicant)).status, 202);
      const id = await idOf(applicant.email);
      return { id, path: `/api/access/applications/${id}/approve`, detail: (await call("GET", `/api/access/applications/${id}`, undefined, "admin")).body.application };
    };
    const cargo = async (id: number) => (await pool.query("SELECT cargo_type FROM clients WHERE id=$1", [id])).rows[0].cargo_type;
    assert.equal((await submit(form("carrier", "badtype", { requestedLoadType: "hotshot" }))).status, 400);
    assert.equal((await submit(form("broker", "brokertype", { requestedLoadType: "otr_load" }))).status, 400);
    assert.equal((await review("standard")).detail.requestedLoadType, "otr_load");

    const dump = await review("tipper", "dump_truck_ticket");
    assert.equal(dump.detail.requestedLoadType, "dump_truck_ticket");
    assert.equal((await call("POST", dump.path, { createCompany: true, verified: true }, "admin")).status, 400);
    const approved = await call("POST", dump.path, { createCompany: true, verified: true, loadType: "dump_truck_ticket" }, "admin");
    assert.equal(approved.status, 200, approved.body.message);
    assert.equal(await cargo(approved.body.application.companyId), "dump_truck_ticket");

    const link = await review("relink", "dump_truck_ticket");
    const existing = (await pool.query("INSERT INTO clients(name,status,cargo_type) VALUES($1,'active','otr_load') RETURNING id", [`existing-${run}`])).rows[0].id;
    const body = { companyId: existing, verified: true, loadType: "dump_truck_ticket" };
    const sent = mail.length;
    assert.equal((await call("POST", link.path, body, "admin")).status, 409);
    assert.equal(await cargo(existing), "otr_load");
    assert.equal(mail.length, sent);
    // A dual carrier holds the second type through a category; the profile value stays.
    const category = (await pool.query(`INSERT INTO carrier_categories(name,slug,cargo_type,active) VALUES($1,$1,'dump_truck_ticket',true)
      ON CONFLICT (cargo_type) DO UPDATE SET active=true RETURNING id`, [`dump-${run}`])).rows[0].id;
    await pool.query("INSERT INTO carrier_category_assignments(client_id,category_id) VALUES($1,$2)", [existing, category]);
    assert.equal((await call("POST", link.path, body, "admin")).status, 200);
    assert.equal(await cargo(existing), "otr_load");

    const blank = await review("unclassified", "dump_truck_ticket");
    const empty = (await pool.query("INSERT INTO clients(name,status) VALUES($1,'active') RETURNING id", [`empty-${run}`])).rows[0].id;
    assert.equal((await call("POST", blank.path, { companyId: empty, verified: true, loadType: "dump_truck_ticket" }, "admin")).status, 200);
    assert.equal(await cargo(empty), "dump_truck_ticket");
  });

  await t.test("decline records the decision and sends nothing", async () => {
    const declined = form("broker", "delta");
    const receipt = (await submit(declined)).body;
    const id = await idOf(declined.email), sent = mail.length;
    assert.equal((await call("POST", `/api/access/applications/${id}/decline`, { note: "secret reason" }, "manager")).status, 200);
    assert.equal(await state(receipt.reference, declined.email), "declined");
    assert.equal(mail.length, sent);
    assert.equal((await credentialRealms(declined.email)).length, 0);
    assert.equal((await call("POST", `/api/access/applications/${id}/approve`, { createCompany: true, verified: true }, "admin")).status, 409);
    assert.notEqual(brokerRef, "");
  });
});
