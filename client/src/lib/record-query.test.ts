import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { QueryClient } from "@tanstack/react-query";
import { isRecordPrefetch, loadRecord, recordForHref, recordQuery, recordRevisionChanged, RECORD_INTENT_HEADER } from "./record-query";

test("first invoice data does not restart mounted reads but real revisions still refresh", () => {
  const current = { id: 42, status: "submitted" };
  assert.equal(recordRevisionChanged(undefined, current), false);
  assert.equal(recordRevisionChanged(current, { ...current }), false);
  assert.equal(recordRevisionChanged(current, { ...current, status: "approved" }), true);
  assert.equal(recordRevisionChanged(current, { id: 43, status: current.status }), true);
  const source = readFileSync("client/src/pages/invoice-detail.tsx", "utf8");
  for (const endpoint of ["timeline", "available-transitions", "document-status"]) {
    const query = source.slice(source.indexOf(`queryKey: ["/api/invoices", invoiceId, "${endpoint}"]`));
    assert.match(query.slice(0, query.indexOf("\n  });")), /refetchOnMount: "always"/);
  }
});

test("record identity and cache keys match normal page reads", () => {
  assert.deepEqual(recordQuery("invoice", 42).queryKey, ["/api/invoices", 42, "detail"]);
  assert.deepEqual(recordQuery("task", 42).queryKey, ["/api/tasks", "42"]);
  for (const [path, kind] of Object.entries({ invoices: "invoice", tasks: "task", clients: "client",
    carriers: "client", brokers: "broker", payouts: "payout", loads: "load", "fuel-advance": "fuel" })) {
    assert.deepEqual(recordForHref(`/${path}/42?context=notification`), { kind, id: 42 });
  }
  for (const path of ["/invoices", "//invoices/42", "/tasks/0", "/tasks/-1", "/tasks/1.5", "/tasks/999999999999999999999"]) assert.equal(recordForHref(path), null);
});
test("normal reads and speculative reads remain authenticated and cancellable", async () => {
  const original = globalThis.fetch;
  const requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  globalThis.fetch = async (input, init) => { requests.push({ input, init }); return new Response('{"id":42}'); };
  try {
    const signal = new AbortController().signal;
    await recordQuery("invoice", 42).queryFn({ signal });
    await loadRecord("invoice", 42, signal, true);
    assert.equal(requests[0].input, "/api/invoices/42/detail");
    for (const request of requests) {
      assert.equal(request.init?.credentials, "include");
      assert.equal(request.init?.signal, signal);
    }
    assert.equal(isRecordPrefetch(requests[0].input, requests[0].init), false);
    assert.equal(isRecordPrefetch(requests[1].input, requests[1].init), true);
    assert.equal(isRecordPrefetch(new Request("https://example.invalid", { headers: { [RECORD_INTENT_HEADER]: "1" } })), true);
  } finally { globalThis.fetch = original; }
});
test("hover/focus prefetch deduplicates and a fresh mount reuses the exact record snapshot", async () => {
  const original = globalThis.fetch, client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{"id":42,"status":"funded"}'); };
  try {
    const options = recordQuery("invoice", 42);
    await Promise.all([client.prefetchQuery(options), client.prefetchQuery(options)]);
    assert.deepEqual(await client.fetchQuery(options), { id: 42, status: "funded" });
    assert.equal(calls, 1);
    await client.invalidateQueries({ queryKey: options.queryKey, exact: true, refetchType: "none" });
    await client.fetchQuery(options);
    assert.equal(calls, 2, "explicit lifecycle invalidation must still refresh immediately");
  } finally { client.clear(); globalThis.fetch = original; }
});
test("forbidden speculation never caches a successful record and invalid IDs never issue requests", async () => {
  const original = globalThis.fetch, client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{"message":"Forbidden"}', { status: 403 }); };
  try {
    const options = recordQuery("invoice", 42);
    await client.prefetchQuery({ ...options, queryFn: ({ signal }) => loadRecord("invoice", 42, signal, true) });
    assert.equal(client.getQueryData(options.queryKey), undefined);
    assert.equal(client.getQueryState(options.queryKey)?.status, "error");
    await assert.rejects(loadRecord("invoice", -1, new AbortController().signal), /Invalid record/);
    assert.equal(calls, 1);
  } finally { client.clear(); globalThis.fetch = original; }
});
