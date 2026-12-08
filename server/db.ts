import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@shared/schema";
import { databaseConfig } from "./databaseConfig";
import { instrumentPool } from "./performance";

const { Pool } = pg;
const { connectionString } = databaseConfig();

const HTTP_POOL_MAX = Math.max(4, parseInt(process.env.DB_POOL_MAX || "20", 10) || 20);
const WORKER_POOL_MAX = Math.max(2, parseInt(process.env.DB_WORKER_POOL_MAX || "4", 10) || 4);
const CONNECTION_TIMEOUT_MS = Math.max(1000, parseInt(process.env.DB_CONNECTION_TIMEOUT_MS || "5000", 10) || 5000);
const IDLE_TIMEOUT_MS = Math.max(5000, parseInt(process.env.DB_IDLE_TIMEOUT_MS || "30000", 10) || 30000);
const STATEMENT_TIMEOUT_MS = Math.max(1000, parseInt(process.env.DB_STATEMENT_TIMEOUT_MS || "15000", 10) || 15000);

function logPoolError(poolName: "http" | "worker", targetPool: pg.Pool, err: unknown) {
  const error = err as { code?: string; message?: string } | null;
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "error",
    event: "db_pool_error",
    pool: poolName,
    code: typeof error?.code === "string" ? error.code : "UNKNOWN",
    message: typeof error?.message === "string" ? error.message.slice(0, 200) : "Unexpected idle client error",
    stats: {
      total: targetPool.totalCount,
      idle: targetPool.idleCount,
      waiting: targetPool.waitingCount,
      active: Math.max(0, targetPool.totalCount - targetPool.idleCount),
    },
  }));
}

function buildPoolConfig(max: number, statementTimeoutMs: number): pg.PoolConfig {
  return {
    connectionString,
    max,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    maxLifetimeSeconds: 1800,
    allowExitOnIdle: true,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    statement_timeout: statementTimeoutMs,
  };
}

/** Primary pool reserved for HTTP request handling and session lookups. */
export const pool = new Pool(buildPoolConfig(HTTP_POOL_MAX, STATEMENT_TIMEOUT_MS));
pool.on("error", (err) => logPoolError("http", pool, err));
instrumentPool(pool);
export const db = drizzle({ client: pool, schema });

/** Isolated pool for background workers so scheduled jobs cannot exhaust HTTP/auth connections. */
export const workerPool = new Pool(buildPoolConfig(WORKER_POOL_MAX, Math.max(STATEMENT_TIMEOUT_MS, 30_000)));
workerPool.on("error", (err) => logPoolError("worker", workerPool, err));
instrumentPool(workerPool);
export const workerDb = drizzle({ client: workerPool, schema });

export interface PoolSnapshot {
  max: number;
  total: number;
  idle: number;
  waiting: number;
  active: number;
}

export function getPoolStats(): { http: PoolSnapshot; worker: PoolSnapshot } {
  return {
    http: {
      max: HTTP_POOL_MAX,
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
      active: Math.max(0, pool.totalCount - pool.idleCount),
    },
    worker: {
      max: WORKER_POOL_MAX,
      total: workerPool.totalCount,
      idle: workerPool.idleCount,
      waiting: workerPool.waitingCount,
      active: Math.max(0, workerPool.totalCount - workerPool.idleCount),
    },
  };
}

const TRANSIENT_PG_CODES = new Set([
  "08000", "08003", "08006", "08001", "08004", "08007",
  "53300", "57P01", "57P02", "57P03", "57014",
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND",
]);

export function isTransientDbError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown };
  if (typeof err.code === "string" && TRANSIENT_PG_CODES.has(err.code)) return true;
  const msg = typeof err.message === "string" ? err.message.toLowerCase() : "";
  return (
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("connection terminated") ||
    msg.includes("cannot use a pool after calling end") ||
    msg.includes("the database system is starting up") ||
    msg.includes("too many clients") ||
    msg.includes("connection refused") ||
    msg.includes("connection reset")
  );
}

let poolsClosed = false;
export async function closeDatabasePools(): Promise<void> {
  if (poolsClosed) return;
  poolsClosed = true;
  await Promise.allSettled([workerPool.end(), pool.end()]);
}
