import assert from "node:assert/strict";
import { after, afterEach, beforeEach, mock, test } from "node:test";
import { ApiError, clearSession, getSession, setSession } from "./api";

const values = new Map<string, string>();
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "window", { configurable: true, value: { dispatchEvent: () => true } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
} });
beforeEach(async () => { await clearSession(); values.clear(); });
afterEach(() => mock.restoreAll());
after(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else delete (globalThis as any).window;
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as any).localStorage;
});

test("malformed legacy storage does not hide a valid cookie session", async () => {
  values.set("ff-client-session", "invalid old JSON");
  mock.method(globalThis, "fetch", async (_url: any, init: any) => {
    assert.equal(init.credentials, "include");
    assert.deepEqual(init.headers, {});
    return Response.json({ id: 41, carrierId: 91, companyName: "Fictional Carrier" });
  });
  assert.equal((await getSession())?.client.carrierId, 91);
  assert.equal(values.has("ff-client-session"), false);
});
test("offline session verification shows retry rather than treating it as logout", async () => {
  mock.method(globalThis, "fetch", async () => { throw new TypeError("Mock offline"); });
  await assert.rejects(getSession(), error => error instanceof ApiError && error.status === 0);
});
test("unauthorized sessions clear cached credentials while server failures remain retryable", async () => {
  values.set("ff-client-portal", "1");
  mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  assert.equal(await getSession(), null);
  assert.equal(values.has("ff-client-portal"), false);
  mock.restoreAll();
  mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(getSession(), error => error instanceof ApiError && error.status === 503);
});
test("new customer persistence contains hints, never the session credential", async () => {
  await setSession({ token: "", client: { id: 41, carrierId: 91, companyName: "Fictional Carrier" } });
  assert.equal(values.get("ff-access-role"), "carrier");
  assert.equal(values.has("ff-client-session"), false);
});
