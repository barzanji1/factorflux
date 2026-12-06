import test from "node:test";
import assert from "node:assert/strict";
import { applySmsHistoryPage, mergeSmsHistory } from "./sms-conversation-state";

test("Conversation pages render chronologically, deduplicate, and prefer refreshed delivery status", () => {
  const early = { id: "a", created_at: "2026-12-01T00:00:00Z", status: "received" };
  const old = { id: "b", created_at: "2026-12-02T00:00:00Z", status: "queued" };
  const fresh = { ...old, status: "delivered" };
  assert.deepEqual(mergeSmsHistory({ 1: [fresh], 2: [old, early] }), [early, fresh]);
});
test("Conversation empty and same-time records remain deterministic without mutating API pages", () => {
  assert.deepEqual(mergeSmsHistory({}), []);
  const pages = { 1: [{ id: "z", created_at: "2026-12-02T00:00:00Z" }, { id: "a", created_at: "2026-12-02T00:00:00Z" }] };
  assert.deepEqual(mergeSmsHistory(pages).map(item => item.id), ["a", "z"]);
  assert.equal(pages[1][0].id, "z");
});

test("New inbound replies cannot drop already loaded records at shifted page boundaries", () => {
  const item = (id: string) => ({ id, created_at: `2026-12-0${id}T00:00:00Z` });
  const pages = applySmsHistoryPage({ 1: [item("3"), item("2")], 2: [item("1")] }, 1, [item("4"), item("3")], 4);
  assert.deepEqual(mergeSmsHistory(pages).map(item => item.id), ["1", "2", "3", "4"]);
  assert.deepEqual(applySmsHistoryPage(pages, 1, [], 0), {});
});
test("The most recently observed delivery status wins even when a later page overlaps page one", () => {
  const item = { id: "same", created_at: "2026-12-01T00:00:00Z", status: "queued" };
  const pages = applySmsHistoryPage({ 1: [item] }, 2, [{ ...item, status: "delivered" }], 1);
  assert.equal(mergeSmsHistory(pages)[0].status, "delivered");
});
