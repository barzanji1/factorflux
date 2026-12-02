import assert from "node:assert/strict";
import { test } from "node:test";
import { lazyPage } from "./lazy-page";
import { queryClient } from "./queryClient";
import { prefetchNotification } from "./notification-prefetch";
import { recordQuery } from "./record-query";

let imports = 0;
lazyPage(["/invoices/:id"], async () => { imports++; return { default: () => null }; });
const notification = { entityType: "invoice", entityId: 42, actionUrl: "/held", metadata: null, createdAt: new Date(0) };
test("pointer/focus intent shares one component import and one authenticated record request", async () => {
  const original = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async (_url, init) => {
    reads++;
    assert.equal(init?.credentials, "include");
    return new Response('{"id":42,"status":"funded"}');
  };
  try {
    await Promise.all([prefetchNotification(notification), prefetchNotification(notification)]);
    assert.equal(imports, 1);
    assert.equal(reads, 1);
    assert.equal(queryClient.getQueryData<any>(recordQuery("invoice", 42).queryKey)?.id, 42);
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
test("a newer notification refreshes an otherwise fresh but superseded record", async () => {
  const original = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response('{"id":42,"status":"funded"}'); };
  try {
    queryClient.setQueryData(recordQuery("invoice", 42).queryKey, { id: 42, status: "approved" });
    await prefetchNotification({ ...notification, createdAt: new Date(Date.now() + 1) });
    assert.equal(reads, 1);
    assert.equal(queryClient.getQueryData<any>(recordQuery("invoice", 42).queryKey)?.status, "funded");
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
test("data saving prevents speculation; destinationless notifications do not fetch", async () => {
  const original = globalThis.fetch, navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let reads = 0;
  globalThis.fetch = async () => { reads++; return new Response("{}"); };
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: { saveData: true } } });
    await prefetchNotification(notification);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { connection: {} } });
    await prefetchNotification({ ...notification, entityType: null, entityId: null, actionUrl: null });
    assert.equal(reads, 0);
  } finally {
    globalThis.fetch = original;
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
    queryClient.clear();
  }
});
test("clearing an ended session cancels sensitive record prefetch", async () => {
  const original = globalThis.fetch;
  let aborted = false;
  globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => { aborted = true; reject(new DOMException("Aborted", "AbortError")); });
  });
  try {
    const pending = prefetchNotification(notification);
    await new Promise(resolve => setImmediate(resolve));
    queryClient.clear();
    await pending;
    assert.equal(aborted, true);
    assert.equal(queryClient.getQueryData(recordQuery("invoice", 42).queryKey), undefined);
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
