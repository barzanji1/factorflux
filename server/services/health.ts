import type { RequestHandler } from "express";
import { HeadBucketCommand } from "@aws-sdk/client-s3";
import { getPoolStats, pool } from "../db";
import { DOCUMENTS_BUCKET, operationsS3 } from "./operationsS3";
import { getRuntimeMetrics, isShuttingDown } from "./runtimeObservability";
import { isApplicationInitialized } from "../startup";
import { resolveRuntimeRoleConfig } from "./runtimeRole";
import { pushReadiness } from "./pushConfig";

type Checks = { db: () => Promise<unknown>; s3: () => Promise<unknown> };

async function bounded(check: () => Promise<unknown>, timeoutMs = 5000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(check),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Health check timed out")), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createHealthHandler(checks: Checks = {
  db: () => pool.query("SELECT 1"),
  s3: () => operationsS3.send(new HeadBucketCommand({ Bucket: DOCUMENTS_BUCKET }), {
    abortSignal: AbortSignal.timeout(4000),
  }),
}): RequestHandler {
  // True single-flight + brief cache: while a DB/S3 check is still in flight,
  // concurrent or subsequent probes share it and can never stack overlapping queries.
  let inFlight: Promise<{ status: string; db: boolean; s3: boolean; timestamp: string }> | null = null;
  let lastResult: { status: string; db: boolean; s3: boolean; timestamp: string } | null = null;
  let expires = 0;

  return async (_req, res) => {
    if (isShuttingDown()) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Retry-After", "5");
      return res.status(503).json({
        status: "shutting_down",
        db: false,
        s3: false,
        timestamp: new Date().toISOString(),
      });
    }

    let result: { status: string; db: boolean; s3: boolean; timestamp: string };
    if (lastResult && Date.now() < expires) {
      result = lastResult;
    } else {
      if (!inFlight) {
        const current = Promise.all([bounded(checks.db), bounded(checks.s3)])
          .then(([db, s3]) => {
            const snapshot = {
              status: db && s3 ? "ok" : "error",
              db,
              s3,
              timestamp: new Date().toISOString(),
            };
            lastResult = snapshot;
            expires = Date.now() + 10_000;
            return snapshot;
          })
          .finally(() => {
            if (inFlight === current) inFlight = null;
          });
        inFlight = current;
      }
      result = await inFlight;
    }

    res.setHeader("Cache-Control", "no-store");
    if (!(result.db && result.s3)) {
      res.setHeader("Retry-After", "5");
    }
    res.status(result.db && result.s3 ? 200 : 503).json(result);
  };
}

/** Process liveness probe: never touches external dependencies or DB. */
export function createLivenessHandler(): RequestHandler {
  return (_req, res) => {
    const metrics = getRuntimeMetrics();
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({
      status: "ok",
      uptimeSeconds: metrics.uptimeSeconds,
      timestamp: new Date().toISOString(),
    });
  };
}

/**
 * Application readiness probe: verifies DB connectivity, pool availability, and non-shutdown state.
 * Enforces true single-flight DB probing so overlapping probes can never queue multiple SELECT 1 queries.
 */
export function createReadinessHandler(
  dbCheck: () => Promise<unknown> = () => pool.query("SELECT 1"),
  initialized: () => boolean = isApplicationInitialized,
): RequestHandler {
  let inFlightRawCheck: Promise<boolean> | null = null;
  let lastResult: { ready: boolean; db: boolean; timestamp: string } | null = null;
  let expires = 0;

  return async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const pools = getPoolStats();
    const metrics = getRuntimeMetrics();

    if (isShuttingDown() || !initialized()) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({
        status: "not_ready",
        reason: isShuttingDown() ? "shutting_down" : "initializing",
        db: false,
        uptimeSeconds: metrics.uptimeSeconds,
        pool: pools.http,
        workerPool: pools.worker,
        timestamp: new Date().toISOString(),
      });
    }

    let result: { ready: boolean; db: boolean; timestamp: string };
    if (lastResult && Date.now() < expires) {
      result = lastResult;
    } else {
      if (!inFlightRawCheck) {
        const raw = Promise.resolve()
          .then(dbCheck)
          .then(() => true, () => false)
          .then((dbOk) => {
            lastResult = {
              ready: dbOk,
              db: dbOk,
              timestamp: new Date().toISOString(),
            };
            expires = Date.now() + 5_000;
            return dbOk;
          })
          .finally(() => {
            if (inFlightRawCheck === raw) inFlightRawCheck = null;
          });
        inFlightRawCheck = raw;
      }

      const dbOk = await bounded(() => inFlightRawCheck!, 3_000);
      result = lastResult && Date.now() < expires
        ? lastResult
        : {
            ready: dbOk,
            db: dbOk,
            timestamp: new Date().toISOString(),
          };
    }

    const poolSaturated = pools.http.waiting > 0 && pools.http.idle === 0 && pools.http.total >= pools.http.max;
    const ready = result.ready && !poolSaturated;

    if (!ready) {
      res.setHeader("Retry-After", "5");
    }

    const runtime = resolveRuntimeRoleConfig();
    return res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      db: result.db,
      poolSaturated,
      uptimeSeconds: metrics.uptimeSeconds,
      pool: pools.http,
      workerPool: pools.worker,
      push: pushReadiness(),
      runtime: {
        role: runtime.role,
        hostPlatform: runtime.hostPlatform,
        workersEnabled: runtime.workersEnabled,
        schedulersEnabled: runtime.schedulersEnabled,
      },
      timestamp: result.timestamp,
    });
  };
}
