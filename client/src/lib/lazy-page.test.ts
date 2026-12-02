import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lazyComponent, lazyPage, loadPage, preloadPage, warmPages } from "./lazy-page";

test("literal create routes preload their own component rather than a generic detail page", async () => {
  const loaded: string[] = [];
  lazyPage(["/specificity-fixture/:id"], async () => { loaded.push("detail"); return { default: () => null }; });
  lazyPage(["/specificity-fixture/new"], async () => { loaded.push("create"); return { default: () => null }; });
  await loadPage("/specificity-fixture/new?from=dashboard");
  assert.deepEqual(loaded, ["create"]);
  await loadPage("/specificity-fixture/17");
  assert.deepEqual(loaded, ["create", "detail"]);
});

test("route intent reuses imports, handles detail paths and does not import unrelated pages", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: {} } });
  try {
    let detailLoads = 0, unrelatedLoads = 0;
    lazyPage(["/performance-fixture/:id"], async () => { detailLoads++; return { default: () => null }; });
    lazyPage(["/unrelated-fixture"], async () => { unrelatedLoads++; return { default: () => null }; });
    preloadPage("/performance-fixture/17?tab=history");
    preloadPage("/performance-fixture/18");
    await Promise.resolve();
    assert.equal(detailLoads, 1);
    assert.equal(unrelatedLoads, 0);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { saveData: true } } });
    preloadPage("/unrelated-fixture");
    assert.equal(unrelatedLoads, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("required navigation waits for imports even when speculative prefetch is disabled", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { saveData: true } } });
  try {
    let resolve!: (value: { default: () => null }) => void;
    let loads = 0;
    lazyPage(["/required-fixture"], () => {
      loads++;
      return new Promise(done => { resolve = done; });
    });
    preloadPage("/required-fixture");
    assert.equal(loads, 0);
    let ready = false;
    const first = loadPage("/required-fixture").then(() => { ready = true; });
    const second = loadPage("/required-fixture");
    assert.equal(loads, 1);
    assert.equal(ready, false);
    resolve({ default: () => null });
    await Promise.all([first, second]);
    assert.equal(ready, true);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("required import failures are surfaced and can be retried", async () => {
  let loads = 0;
  lazyPage(["/retry-fixture"], async () => {
    if (++loads === 1) throw new Error("Fixture unavailable");
    return { default: () => null };
  });
  await assert.rejects(loadPage("/retry-fixture"), /Fixture unavailable/);
  await loadPage("/retry-fixture");
  assert.equal(loads, 2);
});

test("prepared pages render synchronously without a one-frame Suspense fallback", async () => {
  const prepared = lazyComponent(async () => ({
    default: ({ label }: { label: string }) => createElement("main", null, label),
  }));
  await prepared.load();
  const html = renderToStaticMarkup(createElement(Suspense, { fallback: "Unexpected loading screen" },
    createElement(prepared.Component, { label: "Ready destination" })));
  assert.match(html, /Ready destination/);
  assert.ok(!html.includes("Unexpected loading screen"));
});

test("idle imports are bounded, cancelable and respect data-saving connections", async () => {
  const names = ["navigator", "document", "window", "requestIdleCallback", "cancelIdleCallback"] as const;
  const previous = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const scheduled = new Map<number, () => void>();
  let id = 0, imports = 0;
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true });
  try {
    set("navigator", { connection: { saveData: false } });
    set("document", { visibilityState: "visible" });
    set("window", { setTimeout });
    set("requestIdleCallback", (callback: () => void) => { scheduled.set(++id, callback); return id; });
    set("cancelIdleCallback", (key: number) => scheduled.delete(key));
    const paths = Array.from({ length: 12 }, (_, index) => `/idle-test/${index}`);
    for (const path of paths) lazyPage([path], async () => { imports++; return { default: () => null }; });
    const stop = warmPages(paths);
    for (let index = 0; index < 12 && scheduled.size; index++) {
      const [key, next] = [...scheduled][0];
      scheduled.delete(key);
      next();
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    assert.equal(imports, 8);
    stop();
    const cancel = warmPages(["/idle-test/9"]);
    cancel();
    assert.equal(scheduled.size, 0);
    set("navigator", { connection: { saveData: true } });
    warmPages(["/idle-test/10"]);
    assert.equal(scheduled.size, 0);
  } finally {
    names.forEach((name, index) => {
      const descriptor = previous[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});
