import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { getPoolStats, isTransientDbError } from "../db";
import { createLivenessHandler, createReadinessHandler } from "../services/health";
import {
  getRuntimeMetrics,
  registerBackgroundStopper,
  setShuttingDown,
  stopAllBackgroundWorkers,
} from "../services/runtimeObservability";
import { setApplicationInitialized } from "../startup";

async function invokeHandler(handler: express.RequestHandler) {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: any = null;
  const req = {} as any;
  const res = {
    setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; },
    status(code: number) { statusCode = code; return this; },
    json(payload: any) { body = payload; return this; },
  } as any;
  await handler(req, res, () => {});
  return { statusCode, headers, body };
}

test("DB pool partitioning exposes separate http and worker pools", () => {
  const stats = getPoolStats();
  assert.ok(stats.http.max >= 4, "HTTP pool must have dedicated connections");
  assert.ok(stats.worker.max >= 2, "Worker pool must be partitioned from HTTP pool");
  assert.ok(stats.http.max > stats.worker.max, "HTTP pool must be larger than worker pool");
});

test("isTransientDbError identifies pool exhaustion and connection drops without false positives", () => {
  assert.equal(isTransientDbError({ code: "57P01", message: "terminating connection" }), true);
  assert.equal(isTransientDbError({ code: "53300", message: "too many clients" }), true);
  assert.equal(isTransientDbError({ code: "ECONNRESET", message: "socket hang up" }), true);
  assert.equal(isTransientDbError(new Error("timeout exceeded when trying to connect")), true);
  assert.equal(isTransientDbError(new Error("Connection terminated unexpectedly")), true);
  assert.equal(isTransientDbError({ code: "23505", message: "duplicate key value" }), false);
  assert.equal(isTransientDbError(new Error("Invalid password")), false);
});

test("/health/live responds 200 without touching database", async () => {
  const res = await invokeHandler(createLivenessHandler());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "ok");
  assert.equal(typeof res.body.uptimeSeconds, "number");
  assert.equal(res.headers["cache-control"], "no-store");
});

test("/health/ready returns 200 when DB healthy, 503 with Retry-After on DB failure or shutdown", async () => {
  setApplicationInitialized(true);
  setShuttingDown(false);
  const healthy = await invokeHandler(createReadinessHandler(async () => ({ rows: [1] })));
  assert.equal(healthy.statusCode, 200);
  assert.equal(healthy.body.status, "ready");
  assert.equal(healthy.body.db, true);

  const failed = await invokeHandler(createReadinessHandler(async () => {
    throw new Error("timeout exceeded when trying to connect");
  }));
  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.status, "not_ready");
  assert.equal(failed.headers["retry-after"], "5");

  setShuttingDown(true);
  try {
    const draining = await invokeHandler(createReadinessHandler(async () => ({ rows: [1] })));
    assert.equal(draining.statusCode, 503);
    assert.equal(draining.body.reason, "shutting_down");
    assert.equal(draining.headers["retry-after"], "5");
  } finally {
    setShuttingDown(false);
  }
});

test("/health/ready enforces single-flight DB probing so overlapping probes never stack queries", async () => {
  setApplicationInitialized(true);
  setShuttingDown(false);
  let dbCalls = 0;
  let releaseDb!: () => void;
  const dbGate = new Promise<void>((resolve) => { releaseDb = resolve; });
  const handler = createReadinessHandler(async () => {
    dbCalls += 1;
    await dbGate;
    return { rows: [1] };
  });

  const probes = Array.from({ length: 10 }, () => invokeHandler(handler));
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(dbCalls, 1, "10 concurrent readiness probes must trigger at most 1 DB query");
  releaseDb();
  const results = await Promise.all(probes);
  assert.equal(dbCalls, 1);
  assert.ok(results.every((r) => r.statusCode === 200 && r.body.status === "ready"));
});

test("runtimeObservability tracks memory, event-loop lag, and stops registered workers cleanly", () => {
  const metrics = getRuntimeMetrics();
  assert.ok(metrics.memory.rssMb > 0);
  assert.ok(metrics.memory.heapUsedMb > 0);
  assert.ok(metrics.eventLoop.p99Ms >= 0);

  let stopped = false;
  registerBackgroundStopper("testWorker", () => { stopped = true; });
  const list = stopAllBackgroundWorkers();
  assert.equal(stopped, true);
  assert.ok(list.includes("testWorker"));
});
