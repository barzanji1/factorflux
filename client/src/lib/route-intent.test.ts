import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { lazyPage } from "./lazy-page";
import { queryClient } from "./queryClient";
import { recordQuery } from "./record-query";
import { installRouteIntent, prefetchStaffRoute, staffLinkTarget } from "./route-intent";

const base = "https://staff.example.test/brokers/9";
test("staff links retain record IDs, filters, query context and hash", () => {
  for (const path of ["/invoices/37", "/clients/3", "/carriers/3", "/broker-activity?status=disputed",
    "/tasks/9#notes", "/invoices?status=funded", "/brokers/4?tab=invoices"]) {
    assert.equal(staffLinkTarget(path, base), path);
    assert.equal(staffLinkTarget(`https://staff.example.test${path}`, base), path);
  }
  assert.equal(staffLinkTarget("../37", base), "/37");
});
test("external, unsafe, public, file and API links keep their native behavior", () => {
  for (const href of ["https://elsewhere.example/invoices/37", "//elsewhere.example", "javascript:alert(1)",
    "mailto:help@example.test", "tel:5550100000", "#notes", "  #notes", "/api/invoices/37/pdf",
    "/assets/a.js", "/images/logo.png", "/uploads/test", "/portal/dashboard", "/broker/login",
    "/client-portal/login", "/login", "/logout", "/statement.pdf", "/package.zip",
    "/forgot-password", "/reset-password", "/activate", "/register",
    "https://name:password@staff.example.test/invoices/37", "/invoices\\37"]) {
    assert.equal(staffLinkTarget(href, base), null, href);
  }
});
let imports = 0;
lazyPage(["/invoices/:id"], async () => { imports++; return { default: () => null }; });
test("record intent deduplicates code and data and reuses the destination cache", async () => {
  const original = globalThis.fetch; let reads = 0;
  globalThis.fetch = async (_url, init) => {
    reads++;
    assert.equal(init?.credentials, "include");
    assert.ok(init?.signal);
    assert.equal((init?.headers as Record<string, string> | undefined)?.["X-FactorFlux-Record-Prefetch"], reads === 1 ? "1" : undefined);
    return new Response('{"id":37,"status":"funded"}');
  };
  try {
    await Promise.all([prefetchStaffRoute("/invoices/37"), prefetchStaffRoute("/invoices/37")]);
    const record = await queryClient.fetchQuery(recordQuery("invoice", 37));
    assert.equal(record.id, 37);
    assert.equal(imports, 1); assert.equal(reads, 1);
    await queryClient.invalidateQueries({ queryKey: recordQuery("invoice", 37).queryKey, exact: true, refetchType: "none" });
    await queryClient.fetchQuery(recordQuery("invoice", 37));
    assert.equal(reads, 2, "real workflow invalidation still refreshes the record");
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
test("failed intent stays local and collection intent does not load record or portfolio analytics", async () => {
  const original = globalThis.fetch; let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response("Forbidden", { status: 403 }); };
  try {
    await prefetchStaffRoute("/invoices");
    assert.equal(reads, 0);
    await assert.doesNotReject(prefetchStaffRoute("/invoices/37"));
    assert.equal(reads, 1);
    assert.equal(queryClient.getQueryData(recordQuery("invoice", 37).queryKey), undefined);
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
test("data-saving connections skip speculative requests", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { saveData: true } } });
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("Unexpected speculation"); };
  try { await prefetchStaffRoute("/invoices/37"); }
  finally {
    globalThis.fetch = fetch;
    if (original) Object.defineProperty(globalThis, "navigator", original); else Reflect.deleteProperty(globalThis, "navigator");
  }
});
test("one delegated intent listener respects permissions, disabled controls and native actions and cleans up", async () => {
  const properties = ["Element", "document", "location"] as const;
  const originals = properties.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const listeners = new Map<string, (event: Event) => void>();
  class Control {
    constructor(private attrs: Record<string, string>) {}
    closest() { return this; }
    getAttribute(name: string) { return this.attrs[name] ?? null; }
    hasAttribute(name: string) { return name in this.attrs; }
    matches() { return false; }
  }
  const values = [Control, {
    addEventListener(name: string, fn: (event: Event) => void) { listeners.set(name, fn); },
    removeEventListener(name: string) { listeners.delete(name); },
  }, { href: base }];
  properties.forEach((name, i) => Object.defineProperty(globalThis, name, { configurable: true, value: values[i] }));
  const fetch = globalThis.fetch; let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response('{"id":37}'); };
  try {
    const remove = installRouteIntent(href => href === "/invoices/37");
    for (const attrs of [{ href: "/invoices/38" }, { href: "/invoices/37", target: "_blank" },
      { href: "/invoices/37", download: "" }, { href: "/invoices/37", "aria-disabled": "true" }]) {
      listeners.get("pointerover")!({ target: new Control(attrs) } as unknown as Event);
    }
    assert.equal(reads, 0);
    for (const name of ["pointerover", "focusin"])
      listeners.get(name)!({ target: new Control({ "data-nav-href": "/invoices/37" }) } as unknown as Event);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(reads, 1);
    remove(); assert.equal(listeners.size, 0);
  } finally {
    globalThis.fetch = fetch; queryClient.clear();
    properties.forEach((name, i) => { const original = originals[i]; if (original) Object.defineProperty(globalThis, name, original); else Reflect.deleteProperty(globalThis, name); });
  }
});
test("legacy document-navigation links are removed from the identified staff rendering paths", () => {
  for (const file of ["client/src/pages/broker-detail.tsx", "client/src/pages/client-detail.tsx",
    "client/src/pages/fmcsa-authority.tsx", "client/src/pages/funding-queue.tsx",
    "client/src/components/modals/create-invoice-modal.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /StaffLink/);
    assert.doesNotMatch(source, /<a\b[^>]*href=\{`\/(?:invoices|carriers)\//);
  }
  const link = readFileSync("client/src/components/shared/StaffLink.tsx", "utf8");
  assert.match(link, /<Link/); assert.match(link, /<a /);
  assert.doesNotMatch(link, /setTimeout|animation|startViewTransition|overlay/);
});
test("the retired staff marketing entry preserves bookmarks without rendering legacy UI", () => {
  const app = readFileSync("client/src/App.tsx", "utf8");
  assert.match(app, /<Route path="\/landing">\s*<ProtectedRoute>\s*<Redirect to="\/" replace \/>/);
  assert.doesNotMatch(app, /import\("@\/pages\/landing"\)/);
  assert.equal(existsSync("client/src/pages/landing.tsx"), false);
});
test("record fetching cannot return route-wide skeletons and compatibility routes replace history", () => {
  for (const name of ["client", "task", "fuel-advance"]) {
    const source = readFileSync(`client/src/pages/${name}-detail.tsx`, "utf8");
    assert.doesNotMatch(source, /RouteLoading|PageSkeleton/);
    assert.match(source, /aria-busy=\{isLoading\}/);
    assert.match(source, /<h1 /);
  }
  const app = readFileSync("client/src/App.tsx", "utf8");
  assert.match(app, /<Redirect to="\/client-email\?tab=log" replace/);
  assert.match(app, /<Redirect to="\/it-support" replace/);
  assert.match(readFileSync("client/src/pages/legacy-ticket-redirect.tsx", "utf8"), /setLocation\([^;]+\{ replace: true \}/);
});
