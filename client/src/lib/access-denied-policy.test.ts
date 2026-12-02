import { test } from "node:test";
import assert from "node:assert/strict";
import { isPageAccessDenial } from "./access-denied-policy";

const origin = "https://factorflux.example";
test("notification read failures never replace an authorized page", () => {
  for (const path of [
    "/api/internal/notifications/75/read",
    "/api/internal/notifications/read-all",
    "/api/internal/notifications/unread-count",
    "/api/notifications/75/read",
    "/api/notifications?unread=true",
  ]) assert.equal(isPageAccessDenial(path, origin), false, path);
});
test("report and financial API denials still enforce page access", () => {
  for (const path of ["/api/reports/chargeback", "/api/invoices/1/chargeback/lifecycle", "/api/internal/notifications-other"]) {
    assert.equal(isPageAccessDenial(path, origin), true, path);
  }
});
test("external failures cannot deny access to this application", () => {
  assert.equal(isPageAccessDenial("https://other.example/api/reports", origin), false);
});
