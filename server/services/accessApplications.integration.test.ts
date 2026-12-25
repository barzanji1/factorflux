import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import express from "express";
import session from "express-session";
import { pool } from "../db";
import { createExternalAccess, credentialRealms } from "./externalAccess";
import { createAccessApplications } from "./accessApplications";
import { ACCESS_APPLICATIONS_DDL, ensureAccessApplications } from "./accessApplicationsSchema";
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
  assert.equal(ACCESS_APPLICATIONS_DDL, await readFile("migrations/0096_access_applications.sql", "utf8"));
  await ensureAccessApplications(pool);
  await ensureAccessApplications(pool);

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
    const approved = await call("POST", path, { createCompany: true, verified: true, note: "internal only" }, "admin");
    assert.equal(approved.status, 200, approved.body.message);
    assert.equal(approved.body.deliverySent, true);
    assert.equal(mail.at(-1)!.to, carrier.email);
    assert.equal((await credentialRealms(carrier.email)).length, 0);
    assert.equal((await call("POST", path, { createCompany: true, verified: true }, "admin")).status, 409);
    const publicStatus = (await call("POST", "/api/auth/apply/status", { reference: carrierRef, email: carrier.email })).body;
    assert.equal(publicStatus.status, "approved");
    assert.doesNotMatch(JSON.stringify(publicStatus), /internal only|companyId|reviewed/);
    await access.activate({ token: mail.at(-1)!.token, displayName: "Fictional Person", password });
    const login = await call("POST", "/api/auth/login", { username: carrier.email, password });
    assert.equal(login.status, 200);
    assert.equal(login.body.identity.role, "carrier");
    assert.equal(login.body.identity.companyId, approved.body.application.companyId);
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
    const blocked = await call("POST", `/api/access/applications/${await idOf(clash.email)}/approve`, { createCompany: true, verified: true }, "admin");
    assert.equal(blocked.status, 409);
    assert.equal(await count("clients"), clients);
    assert.equal((await pool.query("SELECT status FROM access_applications WHERE email=$1", [clash.email])).rows[0].status, "pending");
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
