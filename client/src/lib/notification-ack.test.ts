import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { isNotificationAcknowledgement } from "./notification-ack";
test("only notification read writes are isolated, not forbidden record or list reads", () => {
  for (const path of ["/api/notifications/42/read", "/api/internal/notifications/42/read", "/api/internal/notifications/read-all", "/api/notifications/mark-all-read"]) {
    assert.equal(isNotificationAcknowledgement(path), true, path);
  }
  for (const path of ["/api/notifications", "/api/internal/notifications", "/api/invoices/42/detail", "/api/auth/permissions", "/api/notifications/42/read-other"]) {
    assert.equal(isNotificationAcknowledgement(path), false, path);
  }
});
test("rejected acknowledgement cannot reach unrelated record-cache eviction", () => {
  const source = readFileSync("client/src/lib/queryClient.ts", "utf8");
  const branch = source.slice(source.indexOf('if (sameApp && response.status === 403'), source.indexOf("return response;", source.indexOf('if (sameApp && response.status === 403')));
  assert.ok(branch.indexOf("!isNotificationAcknowledgement") < branch.indexOf("removeUnauthorizedEndpointData"));
  assert.match(branch, /!isRecordPrefetch/);
});
