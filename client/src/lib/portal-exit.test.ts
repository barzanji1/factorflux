import test from "node:test";
import assert from "node:assert/strict";
import { beginPortalExit, exitState, isLeavingPortal, retryPortalExit } from "./customer-sign-out";

test("exit locks immediately, waits for confirmation and retries local cleanup without a second revocation", async (t) => {
  const events: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { replace: (url: string) => events.push(url) } },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  let attempts = 0,
    clears = 0;
  const actions = {
    devices: async () => {
      events.push("device");
    },
    revoke: async () => {
      events.push("revoke");
      if (!attempts++) throw Error("timeout");
    },
    clear: async () => {
      events.push("clear");
      if (!clears++) throw Error("offline");
    },
  };
  const first = beginPortalExit(actions);
  assert.equal(exitState(), "pending");
  assert.equal(isLeavingPortal(), true);
  assert.equal(beginPortalExit(actions), undefined);
  await first;
  assert.equal(exitState(), "failed");
  assert.deepEqual(events, ["device", "revoke"]);
  await retryPortalExit();
  assert.equal(exitState(), "failed");
  assert.equal(isLeavingPortal(), true);
  await retryPortalExit();
  assert.deepEqual(events, [
    "device",
    "revoke",
    "device",
    "revoke",
    "clear",
    "clear",
    "https://factorflux.io/",
  ]);
});
