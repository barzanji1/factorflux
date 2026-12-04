import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { Request, Response } from "express";
import { db } from "../db";
import { storage } from "../storage";
import { authenticateCurrentUser, requirePermission } from "./requirePermission";

afterEach(() => mock.restoreAll());

async function check(current: { role: string; status: string } | null, permissions: string[], session = true, permission: Parameters<typeof requirePermission>[0] = "invoices") {
  // All I/O is replaced before invoking the middleware: no database reads,
  // account changes, or permission-denial audit writes are made by these tests.
  mock.method(db, "select", (() => ({
    from: () => ({ where: () => ({ limit: async () => current ? [{ id: "navigation-test", ...current }] : [] }) }),
  })) as any);
  mock.method(storage, "getUserPermissions", async () => permissions);
  mock.method(storage, "createActivity", (async () => ({})) as any);
  const path = permission === "admin" ? "/admin/users/other-staff" : "/invoices";
  const req = { session: session ? { user: { id: "navigation-test", role: "admin" } } : {}, path, method: permission === "admin" ? "DELETE" : "GET", originalUrl: `/api${path}` } as unknown as Request;
  return new Promise<{ status: number; allowed: boolean }>((resolve, reject) => {
    let status = 200;
    const response = {
      status(code: number) { status = code; return this; },
      json() { resolve({ status, allowed: false }); return this; },
    } as unknown as Response;
    void requirePermission(permission)(req, response, () => resolve({ status, allowed: true })).catch(reject);
  });
}

test("staff APIs reject unauthenticated requests independently of client navigation", async () => {
  assert.deepEqual(await check(null, [], false), { status: 401, allowed: false });
});

test("active admins can access account-removal administration without extra permission rows", async () => {
  assert.deepEqual(await check({ role: "admin", status: "active" }, [], true, "admin"), { status: 200, allowed: true });
});

test("current database permissions override a stale admin role in the session", async () => {
  assert.deepEqual(await check({ role: "employee", status: "active" }, ["chat"]), { status: 403, allowed: false });
});

test("an explicit smaller grant does not regain permissions from role defaults", async () => {
  assert.deepEqual(await check({ role: "manager", status: "active" }, ["chat"]), { status: 403, allowed: false });
});

test("a current invoice grant authorizes the same API without a navigation permission check", async () => {
  assert.deepEqual(await check({ role: "employee", status: "active" }, ["invoices"]), { status: 200, allowed: true });
});

test("suspended accounts remain blocked even with cached admin credentials", async () => {
  assert.deepEqual(await check({ role: "admin", status: "suspended" }, ["invoices"]), { status: 403, allowed: false });
});

test("removed accounts cannot use the API with an old session", async () => {
  assert.deepEqual(await check(null, ["invoices"]), { status: 401, allowed: false });
});

test("repeated guards share a lookup only inside the same request", async () => {
  let lookups = 0, status = "active";
  mock.method(db, "select", (() => ({
    from: () => ({ where: () => ({ limit: async () => {
      lookups++;
      return [{ id: "request-cache-test", role: "admin", status }];
    } }) }),
  })) as any);
  const request = () => ({ session: { user: { id: "request-cache-test" } } }) as unknown as Request;
  const req = request();
  const response = { status: () => response, json: () => response } as unknown as Response;
  let allowed = 0;
  await authenticateCurrentUser(req, response, () => { allowed++; });
  await authenticateCurrentUser(req, response, () => { allowed++; });
  assert.equal(lookups, 1);
  assert.equal(allowed, 2);
  status = "suspended";
  await authenticateCurrentUser(request(), response, () => { allowed++; });
  assert.equal(lookups, 2, "A new request must recheck current account status");
  assert.equal(allowed, 2, "Suspension must take effect on the next request");
});
