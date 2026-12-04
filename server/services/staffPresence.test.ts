import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "../db";
import { createStaffPresenceService, markStaffSessionOnline } from "./staffPresence";
import { registerStaffPresenceRoutes } from "../routes/staffPresence";
import { STAFF_PRESENCE_TIMEOUT_MS } from "@shared/staff-presence";

test("staff presence uses real sessions: login, heartbeat, idle/closed expiry, logout, roles and multiple devices", async t => {
  const target = new URL(process.env.RAILWAY_DATABASE_URL!);
  assert.equal(target.hostname, "127.0.0.1", "Run this mutation-capable check through npm test's disposable database");
  assert.equal(target.username, "incident_test");
  const prefix = `presence-${randomUUID()}`;
  const ids = { a: `${prefix}-a`, b: `${prefix}-b`, client: `${prefix}-client`, fixture: `${prefix}-fixture` };
  let now = Date.now();
  for (const [kind, id] of Object.entries(ids)) {
    await pool.query(`INSERT INTO users(id,email,first_name,role,status,is_test_account)
      VALUES($1,$2,'Fictional Presence Actor',$3,'active',$4)`,
    [id, `${id}@example.invalid`, kind === "client" ? "client" : "employee", kind === "fixture"]);
  }
  const service = createStaffPresenceService(pool, () => now);
  const app = express();
  const PgSession = connectPgSimple(session);
  const store = new PgSession({ pool, tableName: "sessions", pruneSessionInterval: false });
  app.use(express.json());
  app.use(session({ store, secret: "isolated-presence-test-only", resave: false,
    saveUninitialized: false, cookie: { maxAge: 8 * 60 * 60_000 } }));
  // Fixture-only login: the shipped password-login handler calls the same helper.
  app.post("/fixture/login/:kind", (req, res) => {
    const id = ids[req.params.kind as keyof typeof ids];
    if (!id) return res.sendStatus(400);
    (req.session as any).user = { id, role: "stale-session-role" };
    markStaffSessionOnline(req.session, now);
    res.sendStatus(204);
  });
  app.post("/fixture/logout", (req, res) => req.session.destroy(error => {
    if (error) return res.sendStatus(500);
    res.sendStatus(204);
  }));
  let heartbeatGate: Promise<void> | undefined;
  let heartbeatEntered: (() => void) | undefined;
  registerStaffPresenceRoutes(app, { ...service, heartbeat: async (...args) => {
    if (heartbeatGate) { heartbeatEntered?.(); await heartbeatGate; }
    return service.heartbeat(...args);
  } });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const call = (path: string, cookie = "", method = "GET", body?: unknown) => fetch(base + path, {
    method, headers: { cookie, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const login = async (kind: keyof typeof ids) => {
    const response = await call(`/fixture/login/${kind}`, "", "POST");
    assert.equal(response.status, 204);
    return response.headers.get("set-cookie")!.split(";")[0];
  };
  const status = async (cookie: string, id = ids.a) => {
    const response = await call("/api/staff-presence", cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    return { ...body.agents.find((agent: any) => agent.userId === id), body };
  };
  const syntheticSids: string[] = [];
  try {
    assert.equal((await call("/api/staff-presence")).status, 401);
    const a = await login("a"), b = await login("b");
    await t.test("login immediately marks online without waiting for the first browser heartbeat", async () => {
      assert.equal((await status(b)).online, true);
      const directory = (await status(b)).body;
      assert(!directory.agents.some((agent: any) => agent.userId === ids.client || agent.userId === ids.fixture));
      assert(directory.agents.every((agent: any) => Object.keys(agent).sort().join(",") === "lastSeenAt,online,userId"));
    });
    await t.test("normal polling does not renew activity; a closed app expires at 45 seconds", async () => {
      now += STAFF_PRESENCE_TIMEOUT_MS - 1;
      assert.equal((await status(b)).online, true);
      now += 1;
      assert.equal((await status(b)).online, false);
      assert.equal((await call("/api/staff-presence/heartbeat", a, "POST")).status, 204);
      assert.equal((await status(b)).online, true);
    });
    await t.test("only the current session can heartbeat, ignoring forged user/time fields", async () => {
      now += STAFF_PRESENCE_TIMEOUT_MS;
      assert.equal((await call("/api/staff-presence/heartbeat", a, "POST",
        { userId: ids.b, lastSeenAt: now + 86400_000 })).status, 204);
      assert.equal((await status(a, ids.a)).online, true);
      assert.equal((await status(a, ids.b)).online, false);
      const stored = await pool.query(`SELECT sess FROM sessions WHERE sess #>> '{user,id}' = $1`, [ids.a]);
      assert.equal(stored.rows[0].sess.user.role, "stale-session-role", "Presence auth must not resave stale session identity");
      assert.equal(stored.rows[0].sess.staffPresence.lastSeenAt, now);
    });
    await t.test("logging out one device preserves another; final logout immediately removes presence", async () => {
      const second = await login("a");
      assert.equal((await call("/fixture/logout", a, "POST")).status, 204);
      assert.equal((await status(b)).online, true);
      assert.equal((await call("/api/staff-presence/heartbeat", a, "POST")).status, 401);
      assert.equal((await call("/fixture/logout", second, "POST")).status, 204);
      assert.equal((await status(b)).online, false);
    });
    await t.test("a late heartbeat cannot recreate a destroyed session", async () => {
      const sid = `${prefix}-destroyed`; syntheticSids.push(sid);
      assert.equal(await service.heartbeat(sid, ids.a), false);
      const result = await pool.query("SELECT sid FROM sessions WHERE sid=$1", [sid]);
      assert.equal(result.rowCount, 0);
    });
    await t.test("logout wins against a heartbeat already authenticated on the same session", async () => {
      const cookie = await login("a");
      let release!: () => void;
      heartbeatGate = new Promise(resolve => { release = resolve; });
      const entered = new Promise<void>(resolve => { heartbeatEntered = resolve; });
      const pending = call("/api/staff-presence/heartbeat", cookie, "POST");
      await entered;
      try {
        assert.equal((await call("/fixture/logout", cookie, "POST")).status, 204);
      } finally {
        release();
        heartbeatGate = undefined;
        heartbeatEntered = undefined;
      }
      assert.equal((await pending).status, 401);
      const sessions = await pool.query("SELECT sid FROM sessions WHERE sess #>> '{user,id}'=$1", [ids.a]);
      assert.equal(sessions.rowCount, 0, "No stale request may recreate a logged-out session");
      assert.equal((await status(b)).online, false);
    });
    await t.test("malformed/future timestamps and expired sessions never show online", async () => {
      for (const [index, value] of ["not-a-time", null, now + 1_000_000, now].entries()) {
        const sid = `${prefix}-bad-${index}`; syntheticSids.push(sid);
        await pool.query("INSERT INTO sessions(sid,sess,expire) VALUES($1,$2,$3)", [sid,
          JSON.stringify({ user: { id: ids.a }, staffPresence: { lastSeenAt: value } }),
          new Date(index === 3 ? now - 1 : now + 60_000)]);
      }
      assert.equal((await status(b)).online, false);
    });
    await t.test("nonstaff and suspended/deactivated accounts cannot publish or view presence", async () => {
      const client = await login("client");
      for (const [path, method] of [["/api/staff-presence", "GET"], ["/api/staff-presence/heartbeat", "POST"]]) {
        assert.equal((await call(path, client, method)).status, 403);
      }
      for (const state of ["suspended", "inactive"]) {
        await pool.query("UPDATE users SET status=$1 WHERE id=$2", [state, ids.b]);
        assert.equal((await call("/api/staff-presence", b)).status, 403);
        assert.equal((await call("/api/staff-presence/heartbeat", b, "POST")).status, 403);
      }
      await pool.query("UPDATE users SET status='active' WHERE id=$1", [ids.b]);
    });
    await t.test("directory lookup is set-based rather than one query per staff member", async () => {
      let queries = 0;
      const counted = createStaffPresenceService({ query: (...args: any[]) => {
        queries++; return (pool.query as any)(...args);
      } } as any, () => now);
      await counted.directory();
      assert.equal(queries, 1);
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.close();
    await pool.query("DELETE FROM sessions WHERE sess #>> '{user,id}' = ANY($1::text[]) OR sid=ANY($2::text[])",
      [Object.values(ids), syntheticSids]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::text[])", [Object.values(ids)]);
    await pool.end();
  }
});
