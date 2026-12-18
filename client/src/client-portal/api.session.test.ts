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
test("a fresh cookie session wins over a different account's legacy stored bearer", async () => {
  values.set("ff-client-session", JSON.stringify({ token: "fictional-account-a", client: { id: 1, carrierId: 2 } }));
  const requests: string[] = [];
  mock.method(globalThis, "fetch", async (url: any, init: any) => {
    requests.push(String(url)); assert.deepEqual(init.headers, {});
    return Response.json({ id: 41, carrierId: 91, companyName: "Fictional Cookie Account B" });
  });
  assert.equal((await getSession())?.client.id, 41);
  assert.deepEqual(requests, ["/api/client/profile"]);
  assert.equal(values.has("ff-client-session"), false);
});
test("bearer-only installations upgrade only after the cookie probe returns unauthenticated", async () => {
  values.set("ff-client-session", JSON.stringify({ token: "fictional-existing-bearer", client: { id: 1, carrierId: 2 } }));
  let requests = 0;
  mock.method(globalThis, "fetch", async (url: any, init: any) => {
    requests++;
    if (requests === 1) { assert.equal(url, "/api/client/profile"); return new Response(null, { status: 401 }); }
    assert.equal(url, "/api/client/session"); assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer fictional-existing-bearer");
    return Response.json({ client: { id: 41, carrierId: 91, companyName: "Fictional Upgraded Account" } });
  });
  assert.equal((await getSession())?.client.id, 41);
  assert.equal(requests, 2);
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

test('a late response from a previous cookie identity cannot enter the next account cache', async () => {
  const { request } = await import('./api');
  await setSession({token:'',client:{id:1,carrierId:2,companyName:'First'}});
  let resolve!: (response:Response)=>void;
  const pending = new Promise<Response>(done=>{resolve=done});
  mock.method(globalThis,'fetch',()=>pending);
  const result=request('/api/client/dashboard');
  await new Promise<void>(done=>setImmediate(done));
  await setSession({token:'',client:{id:3,carrierId:4,companyName:'Second'}});
  resolve(Response.json({fundedCount:9}));
  await assert.rejects(result,error=>error instanceof ApiError && error.status===401);
});

test('verified profile is reusable on first navigation but never across logout', async () => {
  const profile = {id:22, carrierId:13, companyName:'Fixture', email:'qa@example.invalid'};
  mock.method(globalThis,'fetch',async () => Response.json(profile));
  const profiles: unknown[] = [];
  await getSession(value => profiles.push(value));
  assert.deepEqual(profiles, [profile]);
  await clearSession();
  mock.restoreAll();
  mock.method(globalThis,'fetch',async () => new Response(null,{status:401}));
  assert.equal(await getSession(value => profiles.push(value)), null);
  assert.equal(profiles.length, 1);
});
