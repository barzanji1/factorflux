import assert from "node:assert/strict";
import test from "node:test";
import { presenceStatuses, startStaffPresence } from "./staff-presence";
import { STAFF_PRESENCE_IDLE_MS, STAFF_PRESENCE_TIMEOUT_MS } from "@shared/staff-presence";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function browser(reply?: (url: string, init: RequestInit) => Promise<Response>) {
  let now = 1_000_000, connected = true, seen = now;
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let interval: (() => void) | undefined;
  const calls: { url: string; at: number; init: RequestInit }[] = [];
  let statuses: Record<string, string> = {};
  const stop = startStaffPresence(value => { statuses = value; }, {
    window: win, document: doc as any, now: () => now, isConnected: () => connected,
    setInterval: callback => { interval = callback; return 1 as any; },
    clearInterval: () => { interval = undefined; },
    fetch: async (url, init = {}) => {
      const path = String(url);
      calls.push({ url: path, at: now, init });
      if (reply) return reply(path, init);
      if (init.method === "POST") { seen = now; return new Response(null, { status: 204 }); }
      return Response.json({ serverTime: now + 120_000, timeoutMs: STAFF_PRESENCE_TIMEOUT_MS,
        agents: [{ userId: "agent", lastSeenAt: seen + 120_000, online: now - seen < STAFF_PRESENCE_TIMEOUT_MS }] });
    },
  });
  return {
    calls, stop, get statuses() { return statuses; },
    async advance(ms: number) {
      for (let remaining = ms; remaining > 0;) {
        const step = Math.min(1_000, remaining); now += step; remaining -= step;
        interval?.(); await flush();
      }
    },
    event(name: string) { win.dispatchEvent(new Event(name)); },
    visibility(value: string) { doc.visibilityState = value; doc.dispatchEvent(new Event("visibilitychange")); },
    connection(value: boolean) { connected = value; win.dispatchEvent(new Event(value ? "online" : "offline")); },
  };
}

test("presence expiry uses server time and expires exactly at the lease boundary despite viewer clock skew", () => {
  const directory = { serverTime: 200_000, timeoutMs: 45_000, agents: [
    { userId: "agent", lastSeenAt: 200_000, online: true },
    { userId: "absent", lastSeenAt: null, online: false },
    { userId: "constructor", lastSeenAt: 200_000, online: true },
  ] };
  assert.equal(presenceStatuses(directory, 1_000, 1_001).agent, "online");
  assert.equal(presenceStatuses(directory, 1_000, 45_999).agent, "online");
  assert.equal(presenceStatuses(directory, 1_000, 46_000).agent, "offline");
  assert.equal(presenceStatuses(directory, 1_000, 1_000).absent, "offline");
  assert.equal(presenceStatuses(directory, 1_000, 1_000).constructor, "online");
});

test("one shared tracker throttles activity, heartbeats and directory reads independently", async () => {
  const app = browser();
  try {
    await flush();
    assert.equal(app.statuses.agent, "online");
    for (let n = 0; n < 100; n++) app.event("pointermove");
    await flush();
    assert.equal(app.calls.length, 2, "Pointer events must not create per-event network traffic");
    await app.advance(15_000);
    assert.equal(app.calls.filter(call => call.init.method === "POST").length, 2);
    assert.equal(app.calls.filter(call => call.init.method === "GET").length, 2);
  } finally { app.stop(); }
});

test("an idle open browser stops heartbeats; fresh human activity resumes them", async () => {
  const app = browser();
  try {
    await flush();
    await app.advance(STAFF_PRESENCE_IDLE_MS + STAFF_PRESENCE_TIMEOUT_MS);
    const beats = app.calls.filter(call => call.init.method === "POST");
    assert(beats.every(call => call.at < beats[0].at + STAFF_PRESENCE_IDLE_MS));
    assert.equal(app.statuses.agent, "offline");
    app.event("keydown"); await flush();
    assert.equal(app.calls.filter(call => call.init.method === "POST").length, beats.length + 1);
    await app.advance(10_000);
    assert.equal(app.statuses.agent, "online");
  } finally { app.stop(); }
});

test("backgrounding/pagehide stop heartbeats without taking another tab offline; pageshow resumes", async () => {
  const app = browser();
  try {
    await flush();
    app.event("pagehide");
    await app.advance(46_000);
    assert.equal(app.calls.filter(call => call.init.method === "POST").length, 1);
    assert.equal(app.statuses.agent, "offline", "A closed/frozen page's lease must expire locally too");
    app.event("pageshow"); await flush();
    assert.equal(app.calls.filter(call => call.init.method === "POST").length, 2);
    assert.equal(app.statuses.agent, "online");
    app.visibility("hidden");
    const count = app.calls.length;
    await app.advance(20_000);
    assert.equal(app.calls.length, count);
    app.visibility("visible"); await flush();
    assert(app.calls.length > count);
  } finally { app.stop(); }
});

test("connection loss clears stale online status and reconnection refreshes it", async () => {
  const app = browser();
  try {
    await flush();
    assert.equal(app.statuses.agent, "online");
    app.connection(false);
    assert.equal(app.statuses.agent, undefined, "Unavailable is unknown, never stuck online");
    const count = app.calls.length;
    await app.advance(46_000);
    assert.equal(app.calls.length, count);
    app.connection(true); await flush();
    assert.equal(app.statuses.agent, "online");
  } finally { app.stop(); }
});

test("unauthorized heartbeat stops polling and a late directory response cannot restore status", async () => {
  let finishRead!: (response: Response) => void;
  const app = browser(async (_url, init) => init.method === "POST" ?
    new Response(null, { status: 401 }) : new Promise(resolve => { finishRead = resolve; }));
  try {
    await flush();
    finishRead(Response.json({ serverTime: 1_000_000, timeoutMs: 45_000,
      agents: [{ userId: "agent", lastSeenAt: 1_000_000, online: true }] }));
    await flush();
    await app.advance(60_000);
    assert.equal(app.calls.length, 2);
    assert.equal(app.statuses.agent, undefined);
  } finally { app.stop(); }
});

test("unmount aborts in-flight requests and removes all activity-driven work", async () => {
  const app = browser(async (_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  await flush();
  assert.equal(app.calls.length, 2);
  app.stop();
  assert(app.calls.every(call => call.init.signal?.aborted));
  app.event("pointerdown"); app.event("focus"); app.event("pageshow");
  await app.advance(60_000);
  assert.equal(app.calls.length, 2);
});

test("a failed directory never fabricates offline/online status or blocks other UI", async () => {
  const app = browser(async () => new Response(null, { status: 503 }));
  try {
    await flush();
    assert.equal(Object.keys(app.statuses).length, 0);
    await app.advance(15_000);
    assert.equal(app.calls.filter(call => call.init.method === "POST").length, 2, "Failures remain retryable");
  } finally { app.stop(); }
});

test("default browser environment retains Window timer receivers, including SDK-instrumented timers", async () => {
  const win = Object.assign(new EventTarget(), {
    setInterval(this: unknown, _callback: () => void, interval: number) {
      assert.equal(this, win, "Browser timer wrappers reject an injected object as their Window receiver");
      assert.equal(interval, 1_000);
      return 123;
    },
    clearInterval(this: unknown, timer: number) {
      assert.equal(this, win);
      assert.equal(timer, 123);
    },
  });
  const replacements = { window: win, document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
    navigator: { onLine: true }, fetch: async (_url: string, init: RequestInit) =>
      init.method === "POST" ? new Response(null, { status: 204 }) :
        Response.json({ serverTime: Date.now(), timeoutMs: 45_000, agents: [] }) };
  const originals = new Map(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let stop: (() => void) | undefined;
  try {
    for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    stop = startStaffPresence(() => {});
    await flush();
    stop(); stop = undefined;
  } finally {
    stop?.();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
