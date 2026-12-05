import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { accentThemes, isAccentTheme } from "../../../shared/accent-theme";
import { accentCacheKey, bindAccentUser, clearAccentUser, getAccentSnapshot, refreshAccentTheme, selectAccentTheme, syncAccentStorage } from "./accent-theme";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function settled() { for (let n = 0; n < 40; n++) { await tick(); if (getAccentSnapshot().status !== "saving") return; } throw Error("Preference did not settle"); }
async function browser(work: (values: Map<string, string>, root: any) => Promise<void>) {
  const originals = new Map(["document", "localStorage", "fetch"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const values = new Map<string, string>(), root = { dataset: {} };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: root } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => values.get(k) || null, setItem: (k: string, v: string) => values.set(k, v) } });
  try { clearAccentUser(); await work(values, root); }
  finally { clearAccentUser(); for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } }
}
const reply = (userId: string, accentTheme: unknown, status = 200) => new Response(JSON.stringify({ userId, accentTheme }), { status });
const defer = () => { let resolve!: (response: Response) => void; const promise = new Promise<Response>(r => { resolve = r; }); return { promise, resolve }; };

test("Accent palette keeps exact requested colors and AA text contrast", () => {
  assert.deepEqual(accentThemes.map(t => t.hex), ["#54D3D2", "#EC4899", "#F4773B", "#DC2626"]);
  const luminance = (hex: string) => {
    const [r, g, b] = hex.match(/[0-9a-f]{2}/gi)!.map(s => parseInt(s, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
  };
  const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
  for (const t of accentThemes) {
    assert(contrast(t.hex, t.foreground) >= 4.5, `${t.id} button text`);
    for (const surface of ["#081a2b", "#10243a", "#132941", "#18334b"]) assert(contrast(t.text, surface) >= 4.5, `${t.id} text on ${surface}`);
  }
  assert.equal(isAccentTheme("url(javascript:alert(1))"), false);
});
test("Accent cache is identity scoped and painted before styles without trusting it as authentication", () => {
  const html = readFileSync("client/index.html", "utf8");
  const source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes("dataset.accentTheme"))!;
  assert(source); assert(html.indexOf("dataset.accentTheme") < html.indexOf("<style>"));
  for (const theme of accentThemes) {
    const values = new Map([["isAuthenticated", "true"], ["user", JSON.stringify({ id: "staff-A" })], [accentCacheKey("staff-A"), theme.id]]);
    const root = { dataset: {} as any, classList: { toggle() {} }, style: {} };
    runInNewContext(source, { document: { documentElement: root }, localStorage: { getItem: (k: string) => values.get(k) || null } });
    assert.equal(root.dataset.accentTheme, theme.id);
    values.set("user", JSON.stringify({ id: "staff-B" }));
    runInNewContext(source, { document: { documentElement: root }, localStorage: { getItem: (k: string) => values.get(k) || null } });
    assert.equal(root.dataset.accentTheme, "arctic-teal");
    runInNewContext(source, { document: { documentElement: root }, localStorage: { getItem() { throw Error("blocked"); } } });
    assert.equal(root.dataset.accentTheme, "arctic-teal");
  }
});
test("Accent changes preview instantly and rapid selections are serialized/coalesced", () => browser(async (cache, root) => {
  const calls: any[] = [], requests: ReturnType<typeof defer>[] = [];
  globalThis.fetch = (async (_url, init) => { calls.push(init); const request = defer(); requests.push(request); return request.promise; }) as typeof fetch;
  bindAccentUser("A", "arctic-teal");
  selectAccentTheme("rose-pink");
  assert.equal(root.dataset.accentTheme, "rose-pink"); assert.equal(getAccentSnapshot().status, "saving");
  selectAccentTheme("ember-orange"); selectAccentTheme("crimson-red");
  assert.equal(root.dataset.accentTheme, "crimson-red"); assert.equal(calls.length, 1);
  requests[0].resolve(reply("A", "rose-pink")); await tick(); await tick();
  assert.equal(root.dataset.accentTheme, "crimson-red"); assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[1].body).accentTheme, "crimson-red");
  requests[1].resolve(reply("A", "crimson-red")); await settled();
  assert.equal(getAccentSnapshot().status, "saved"); assert.equal(cache.get(accentCacheKey("A")), "crimson-red");
}));
test("Failed/malformed saves roll back without claiming persistence", () => browser(async (cache, root) => {
  bindAccentUser("A", "ember-orange");
  globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  selectAccentTheme("rose-pink"); await settled();
  assert.equal(root.dataset.accentTheme, "ember-orange"); assert.equal(getAccentSnapshot().status, "error");
  assert.equal(cache.get(accentCacheKey("A")), "ember-orange");
  globalThis.fetch = (async () => { throw Error("offline"); }) as typeof fetch;
  selectAccentTheme("crimson-red"); await settled();
  assert.equal(root.dataset.accentTheme, "ember-orange"); assert.match(getAccentSnapshot().error!, /offline/);
}));
test("Account switching ignores old responses and never sends another account's queued preference", () => browser(async (_cache, root) => {
  const requests: Array<{ init: any; deferred: ReturnType<typeof defer> }> = [];
  globalThis.fetch = (async (_url, init) => { const deferred = defer(); requests.push({ init, deferred }); return deferred.promise; }) as typeof fetch;
  bindAccentUser("A", "arctic-teal"); selectAccentTheme("rose-pink"); selectAccentTheme("ember-orange");
  bindAccentUser("B", "crimson-red");
  requests[0].deferred.resolve(reply("A", "rose-pink")); await tick(); await tick();
  assert.equal(requests.length, 1); assert.equal(root.dataset.accentTheme, "crimson-red");
  selectAccentTheme("ember-orange"); assert.equal(requests[1].init.headers["X-FactorFlux-Preference-User"], "B");
  requests[1].deferred.resolve(reply("B", "ember-orange")); await settled();
  clearAccentUser(); assert.equal(root.dataset.accentTheme, "arctic-teal");
}));
test("Foreground synchronization and other tabs stay identity-bound and reject stale reads", () => browser(async (_cache, root) => {
  bindAccentUser("A", "arctic-teal");
  const pending = defer(); let reads = 0;
  globalThis.fetch = (async () => { reads++; return pending.promise; }) as typeof fetch;
  const sync = refreshAccentTheme(true); void refreshAccentTheme(true);
  assert.equal(reads, 1);
  syncAccentStorage({ key: accentCacheKey("B"), newValue: "crimson-red" });
  assert.equal(root.dataset.accentTheme, "arctic-teal");
  syncAccentStorage({ key: accentCacheKey("A"), newValue: "rose-pink" });
  pending.resolve(reply("A", "arctic-teal")); await sync;
  assert.equal(root.dataset.accentTheme, "rose-pink");
  globalThis.fetch = (async () => reply("A", "ember-orange")) as typeof fetch;
  await refreshAccentTheme(true); assert.equal(root.dataset.accentTheme, "ember-orange");
}));
