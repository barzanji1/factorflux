import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { notificationTarget, notificationMetadata, type NotificationTarget } from "./notification-target";
const target = (overrides: Partial<NotificationTarget>) => notificationTarget({
  entityType: null, entityId: null, actionUrl: null, metadata: null, ...overrides,
});
for (const actionUrl of [null, "/invoices", "/payouts", "/factoring", "/held", "/follow-up", "/reports?tab=chargebacks"]) {
  test(`invoice identity beats broad legacy notification URL ${actionUrl}`, () => {
    assert.equal(target({ entityType: "invoice", entityId: 42, actionUrl }), "/invoices/42");
  });
}
test("record context and chat anchors are retained", () => {
  assert.equal(target({ entityType: "invoice", entityId: 42, actionUrl: "/invoices/42?noteId=8#documents" }), "/invoices/42?noteId=8#documents");
  assert.equal(target({ entityType: "chat_mention", actionUrl: "/chat?channelId=2&threadId=5&messageId=9" }), "/chat?channelId=2&threadId=5&messageId=9");
  assert.equal(target({ entityType: "portal_chat", actionUrl: "/carrier-messages?carrierId=14" }), "/portal-submissions?carrierId=14");
});
for (const [entityType, path] of Object.entries({
  task: "tasks", carrier: "clients", client: "clients", broker: "brokers", payout: "payouts",
  fuel_advance: "fuel-advance", load: "loads",
})) {
  test(`${entityType} links directly to an existing record route`, () => {
    assert.equal(target({ entityType, entityId: 15 }), `/${path}/15`);
  });
}
for (const entityType of ["funding", "aging", "chargeback", "invoice_aging_alert", "invoice_funded"]) {
  test(`${entityType} uses explicit invoice metadata, never an ambiguous entity ID`, () => {
    assert.equal(target({ entityType, entityId: 99, metadata: '{"invoiceId":42}' }), "/invoices/42");
    assert.notEqual(target({ entityType, entityId: 99 }), "/invoices/99");
  });
}
test("admin information requests navigate to their record rather than intercepting with a dialog", () => {
  assert.equal(target({ entityType: "invoice", entityId: 9, metadata: '{"trigger":"admin_request_info"}' }), "/invoices/9");
});
test("malformed metadata, unrelated identities and unsafe action URLs cannot invent a record link", () => {
  for (const metadata of ["{", "[]", "null", '"x"']) assert.deepEqual(notificationMetadata(metadata), {});
  for (const actionUrl of ["https://evil.invalid", "//evil.invalid", "/\\evil.invalid", "javascript:alert(1)", "/\n/evil.invalid"]) {
    assert.equal(target({ actionUrl }), null);
  }
  for (const entityId of [-1, 0, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(target({ entityType: "invoice", entityId }), "/invoices");
  }
  assert.equal(target({ entityType: "unknown", entityId: 9 }), null);
  for (const entityType of ["constructor", "__proto__", "toString"]) assert.equal(target({ entityType, entityId: 9 }), null);
  assert.equal(target({ actionUrl: "/it-support?ticketId=9" }), "/it-support?ticketId=9");
});
test("all record pages omit portfolio insights and share prefetch-compatible record reads", () => {
  for (const page of ["invoice", "task", "load", "payout", "fuel-advance", "client", "broker"]) {
    const source = readFileSync(`client/src/pages/${page}-detail.tsx`, "utf8");
    assert.ok(!source.includes("PageInsights"), page);
    assert.match(source, /recordQuery\(/, page);
  }
});
test("notification activation dismisses before routing, never awaits acknowledgement, and preserves full messages", () => {
  const source = readFileSync("client/src/components/layout/top-nav.tsx", "utf8");
  const handler = source.split("const handleNotificationClick =")[1].split("\n  useEffect(")[0];
  assert.ok(handler.indexOf("setNotificationMenuOpen(false)") < handler.indexOf("setLocation(url)"));
  assert.ok(handler.indexOf("setLocation(url)") < handler.indexOf("markAsReadMutation.mutate"));
  assert.ok(!handler.replace(/\/\/[^\n]*/g, "").includes("await"));
  assert.match(source, /onPointerEnter=\{\(\) => \{ void prefetchNotification/);
  assert.match(source, /onFocus=\{\(\) => \{ void prefetchNotification/);
  assert.match(source, /Read full notification:/);
});
