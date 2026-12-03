import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mock, test, afterEach } from "node:test";
import type { Pool, PoolClient } from "pg";
import { instrumentClient, instrumentPool, requestTiming, safeApiPath, sqlShape } from "./performance";
import { chatPollingMaintenance } from "./middleware/chatPollingMaintenance";
afterEach(() => mock.restoreAll());

test("SQL logging strips secrets, comments, literals and function bodies", () => {
  const shape = sqlShape(`SELECT "email" FROM users WHERE id=$1 AND email='private@example.com'
    AND password=E'secret\\\\value' /* confidential */ AND n=123 -- account secret
    ; DO $body$ BEGIN secret := 'password'; END $body$;`);
  assert(!/private|confidential|password';|secret|123/.test(shape));
  assert(shape.includes('"email"'));
  assert(!sqlShape("SELECT $$private body$$").includes("private"));
});
test("API timing paths omit tokens, identities and query strings", () => {
  assert.equal(safeApiPath("/api/broker-confirm/private-token/open?email=private"), "/api/broker-confirm/[redacted]/open");
  assert.equal(safeApiPath("/api/invoices/37?token=secret"), "/api/invoices/:id");
  assert.equal(safeApiPath("/api/users/private%40example.com"), "/api/users/[redacted]");
});
test("pg promise, callback and config callback results remain unchanged", async () => {
  const logs: string[] = [];
  const result = { rows: [{ id: 1 }] };
  const client = { query(...args: any[]) {
    const cb = typeof args.at(-1) === "function" ? args.at(-1) : args[0]?.callback;
    if (cb) { cb(null, result); return; }
    return Promise.resolve(result);
  } } as unknown as PoolClient;
  instrumentClient(client, line => logs.push(line));
  instrumentClient(client, line => logs.push(line));
  assert.equal(await client.query("select $1", ["do-not-log"]), result);
  await new Promise<void>(resolve => client.query("select 1", (_error, value) => { assert.equal(value, result); resolve(); }));
  await new Promise<void>(resolve => (client.query as any)({ text: "select 2", callback(_error: unknown, value: unknown) {
    assert.equal(value, result); resolve();
  } }));
  assert.equal(logs.length, 3, "Each statement must be timed exactly once");
  assert(!logs.join().includes("do-not-log"));
});
test("query failures preserve errors and log only their code", async () => {
  const error = Object.assign(new Error("secret response"), { code: "25P02" }), logs: string[] = [];
  const client = { query: () => Promise.reject(error) } as unknown as PoolClient;
  instrumentClient(client, line => logs.push(line));
  await assert.rejects(client.query("select 1"), candidate => candidate === error);
  assert(logs[0].includes("25P02")); assert(!logs[0].includes("secret response"));
});
test("pool acquisition preserves promise and callback clients and release", async () => {
  const client = {}, release = () => {};
  const pool = Object.assign(new EventEmitter(), {
    connect(cb?: (...args: any[]) => void) {
      if (cb) { cb(null, client, release); return; }
      return Promise.resolve(client);
    }, totalCount: 1, idleCount: 1, waitingCount: 0,
  }) as unknown as Pool;
  instrumentPool(pool);
  assert.equal(await pool.connect(), client);
  await new Promise<void>(resolve => pool.connect((_error, actual, done) => {
    assert.equal(actual, client); assert.equal(done, release); resolve();
  }));
});
test("request timing includes asynchronous session work and emits one completion", async () => {
  const logs: unknown[][] = [];
  mock.method(console, "log", (...args: unknown[]) => logs.push(args));
  const response = Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: true });
  await new Promise<void>(resolve => requestTiming({
    path: "/api/invoices", originalUrl: "/api/invoices?secret=value", method: "GET",
  } as any, response as any, () => setTimeout(() => {
    response.emit("finish"); response.emit("close"); resolve();
  }, 12)));
  assert.equal(logs.length, 1);
  assert(String(logs[0][0]).startsWith("[PERF] GET /api/invoices"));
  assert(!JSON.stringify(logs).includes("secret"));
});

test("maintenance pauses only chat polling and can be removed without changing responses", () => {
  const previous = process.env.CHAT_POLLING_PAUSED;
  try {
    process.env.CHAT_POLLING_PAUSED = "1";
    for (const path of ["/channels", "/channels/12/messages", "/unread-count"]) {
      let status = 0, next = false;
      const headers = new Map();
      const response = { setHeader: (key: string, value: string) => headers.set(key, value),
        status(code: number) { status = code; return this; }, json() {} };
      chatPollingMaintenance({ method: "GET", path } as any, response as any, () => { next = true; });
      assert.equal(status, 503); assert.equal(headers.get("Retry-After"), "30"); assert(!next);
    }
    for (const request of [{ method: "POST", path: "/channels/12/messages" }, { method: "GET", path: "/users" }]) {
      let continued = false;
      chatPollingMaintenance(request as any, {} as any, () => { continued = true; });
      assert(continued, "Non-polling operations must be unaffected");
    }
    delete process.env.CHAT_POLLING_PAUSED;
    let continued = false;
    chatPollingMaintenance({ method: "GET", path: "/channels" } as any, {} as any, () => { continued = true; });
    assert(continued);
  } finally {
    if (previous === undefined) delete process.env.CHAT_POLLING_PAUSED;
    else process.env.CHAT_POLLING_PAUSED = previous;
  }
});
