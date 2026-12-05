import test from "node:test";
import assert from "node:assert/strict";
import { accessDeepLinkPath } from "./access-deep-links";
const token = "a".repeat(43);
test("native account links accept only allowlisted activation/reset paths and valid tokens", () => {
  assert.equal(accessDeepLinkPath(`https://factorflux.io/activate#token=${token}`), `/activate#token=${token}`);
  assert.equal(accessDeepLinkPath(`factorflux://access/reset-password#token=${token}`), `/reset-password#token=${token}`);
  for (const url of [`https://evil.invalid/activate#token=${token}`, `javascript:alert(1)`, `factorflux://access/admin#token=${token}`,
    `https://user@factorflux.io/activate#token=${token}`, "factorflux://access/activate#token=short"]) assert.equal(accessDeepLinkPath(url), null);
});
