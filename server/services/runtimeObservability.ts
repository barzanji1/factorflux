import { monitorEventLoopDelay } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { getPoolStats } from "../db";

const startedAtMs = Date.now();
const bootId = randomUUID().slice(0, 8);
let shuttingDown = false;
let metricsTimer: ReturnType<typeof setInterval> | null = null;

const stoppers: Array<{ name: string; stop: () => void }> = [];

const eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
eventLoopHistogram.enable();

export function isShuttingDown(): boolean {
  return shuttingDown;
}

export function setShuttingDown(value: boolean): void {
  shuttingDown = value;
}

export function registerBackgroundStopper(name: string, stop: () => void): void {
  stoppers.push({ name, stop });
}

export function stopAllBackgroundWorkers(): string[] {
  const stopped: string[] = [];
  for (const entry of stoppers) {
    try {
      entry.stop();
      stopped.push(entry.name);
    } catch (err: any) {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        event: "worker_stop_failed",
        worker: entry.name,
        message: err?.message || "Unknown stop error",
      }));
    }
  }
  stoppers.length = 0;
  if (metricsTimer) {
    clearInterval(metricsTimer);
    metricsTimer = null;
  }
  return stopped;
}

export function getRuntimeMetrics() {
  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  const lagP99Ms = Math.round((eventLoopHistogram.percentile(99) / 1e6) * 10) / 10;
  const lagMaxMs = Math.round((eventLoopHistogram.max / 1e6) * 10) / 10;
  return {
    bootId,
    uptimeSeconds: Math.round((Date.now() - startedAtMs) / 1000),
    shuttingDown,
    memory: {
      rssMb: toMb(mem.rss),
      heapUsedMb: toMb(mem.heapUsed),
      heapTotalMb: toMb(mem.heapTotal),
    },
    eventLoop: {
      p99Ms: Number.isFinite(lagP99Ms) ? lagP99Ms : 0,
      maxMs: Number.isFinite(lagMaxMs) ? lagMaxMs : 0,
    },
    pools: getPoolStats(),
  };
}

export function startRuntimeObservability(intervalMs = 60_000): void {
  if (metricsTimer) return;
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "info",
    event: "process_boot",
    bootId,
    pid: process.pid,
    nodeVersion: process.version,
    pools: getPoolStats(),
  }));

  metricsTimer = setInterval(() => {
    const metrics = getRuntimeMetrics();
    eventLoopHistogram.reset();

    const warnings: string[] = [];
    if (metrics.memory.heapUsedMb > 512) warnings.push(`high_heap_mb:${metrics.memory.heapUsedMb}`);
    if (metrics.memory.rssMb > 768) warnings.push(`high_rss_mb:${metrics.memory.rssMb}`);
    if (metrics.eventLoop.p99Ms > 100) warnings.push(`event_loop_lag_p99_ms:${metrics.eventLoop.p99Ms}`);
    if (metrics.pools.http.waiting > 0) warnings.push(`http_pool_waiting:${metrics.pools.http.waiting}`);
    if (metrics.pools.worker.waiting > 0) warnings.push(`worker_pool_waiting:${metrics.pools.worker.waiting}`);

    const payload = {
      timestamp: new Date().toISOString(),
      level: warnings.length > 0 ? "warn" : "info",
      event: "runtime_metrics",
      ...metrics,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
    if (warnings.length > 0) {
      console.warn(JSON.stringify(payload));
    } else {
      console.log(JSON.stringify(payload));
    }
  }, intervalMs);
  metricsTimer.unref();
}
