import test from "node:test";
import assert from "node:assert/strict";
import { computeWorkerBackoffMs, createClientPushWorkerTick } from "./clientPush";

test("computeWorkerBackoffMs applies immediate 5-minute circuit breaker on PostgreSQL 42703/42P01 schema drift", () => {
  assert.equal(computeWorkerBackoffMs({ code: "42703" }, 1), 300_000);
  assert.equal(computeWorkerBackoffMs({ code: "42P01" }, 1), 300_000);
  assert.equal(computeWorkerBackoffMs({ code: "08006" }, 1), 5_000);
  assert.equal(computeWorkerBackoffMs({ code: "08006" }, 2), 10_000);
  assert.equal(computeWorkerBackoffMs({ code: "08006" }, 3), 20_000);
  assert.equal(computeWorkerBackoffMs({ code: "08006" }, 10), 300_000);
});

test("legacy push 42703 failure backs off for 5 minutes, logs once, and does not starve cleanup tasks", async () => {
  let currentMs = 1_000_000;
  let legacyCalls = 0;
  let regCleanupCalls = 0;
  let uploadCleanupCalls = 0;
  const logs: string[] = [];

  const worker = createClientPushWorkerTick({
    now: () => currentMs,
    isProduction: () => true,
    isUnifiedEnabled: () => false,
    runLegacyPush: async () => {
      legacyCalls += 1;
      throw Object.assign(new Error('column "unified" does not exist'), { code: "42703" });
    },
    runRegistrationCleanup: async () => {
      regCleanupCalls += 1;
    },
    runUploadCleanup: async () => {
      uploadCleanupCalls += 1;
    },
    logError: (msg) => logs.push(msg),
  });

  // Simulate 5 minutes (300 one-second ticks)
  for (let sec = 0; sec < 300; sec++) {
    await worker.tick();
    currentMs += 1_000;
  }

  // Without backoff this would have fired 300 times; with 42703 circuit breaker it fires once in 300s.
  assert.equal(legacyCalls, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /code=42703/);
  // Cleanup tasks were NOT starved by the legacy push failure:
  assert.equal(regCleanupCalls, 1);
  assert.equal(uploadCleanupCalls, 5);

  // At t+300s, the circuit breaker allows a single probe retry
  await worker.tick();
  assert.equal(legacyCalls, 2);
  assert.equal(logs.length, 2);
});

test("transient errors use bounded exponential backoff and reset on recovery", async () => {
  let currentMs = 10_000_000;
  let attempts = 0;
  let shouldFail = true;
  const logs: string[] = [];

  const worker = createClientPushWorkerTick({
    now: () => currentMs,
    isProduction: () => true,
    isUnifiedEnabled: () => false,
    runLegacyPush: async () => {
      attempts += 1;
      if (shouldFail) throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
      return false;
    },
    runRegistrationCleanup: async () => {},
    runUploadCleanup: async () => {},
    logError: (msg) => logs.push(msg),
  });

  await worker.tick(); // t=0 -> fails (#1), backoff 5s
  assert.equal(attempts, 1);
  assert.equal(worker.getState().legacyPush.nextRunAt, currentMs + 5_000);

  currentMs += 4_000;
  await worker.tick(); // t=4s -> still backed off
  assert.equal(attempts, 1);

  currentMs += 1_000;
  await worker.tick(); // t=5s -> fails (#2), backoff 10s
  assert.equal(attempts, 2);
  assert.equal(worker.getState().legacyPush.nextRunAt, currentMs + 10_000);

  // Log was rate-limited to 1 message within 5 minutes
  assert.equal(logs.length, 1);

  // Recover at t=15s
  shouldFail = false;
  currentMs += 10_000;
  await worker.tick();
  assert.equal(attempts, 3);
  assert.equal(worker.getState().legacyPush.consecutiveFailures, 0);
  assert.equal(worker.getState().legacyPush.nextRunAt, currentMs + 5_000);
});
