import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import { randomUUID, createHash } from "node:crypto";
import type { RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";

type Timing = { id: string; queries: number; sqlMs: number; waitMs: number; slow: number };
const context = new AsyncLocalStorage<Timing>();
const instrumented = new WeakSet<object>();
const milliseconds = (start: number) => Math.round((performance.now() - start) * 10) / 10;
const errorCode = (error: any) => /^[A-Z0-9_]{2,30}$/.test(error?.code) ? error.code : error ? "ERROR" : "OK";

/** Never log bind values, comments, literal strings, or dollar-quoted bodies. */
export function sqlShape(text: unknown): string {
  if (typeof text !== "string") return "[query object]";
  return text.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|\$([a-zA-Z_]\w*)?\$[\s\S]*?\$\1\$|(?:[eEbBxX])?'(?:''|\\.|[^'])*'|"(?:[^"]|"")*"|\b\d+(?:\.\d+)?\b/g,
    token => token.startsWith('"') && /^"[a-zA-Z_][a-zA-Z0-9_]*"$/.test(token) ? token : "?",
  ).replace(/\s+/g, " ").trim().slice(0, 1200);
}

export function safeApiPath(path: string): string {
  return path.split("?")[0]
    .replace(/(\/(?:broker-confirm|broker-dispute|magic-link)\/)[^/]+/g, "$1[redacted]")
    .split("/").map(segment => /^\d+$/.test(segment) ? ":id"
      : /^[a-f0-9-]{32,}$/i.test(segment) || /@|%40/i.test(segment) || segment.length > 48 ? "[redacted]" : segment)
    .join("/");
}

/** Registered before sessions: the old logger omitted their database wait entirely. */
export const requestTiming: RequestHandler = (req, res, next) => {
  if (!req.path.startsWith("/api/")) return next();
  const started = performance.now();
  const timing: Timing = { id: randomUUID(), queries: 0, sqlMs: 0, waitMs: 0, slow: 0 };
  context.run(timing, () => {
    let finished = false;
    const report = (aborted: boolean) => {
      if (finished) return;
      finished = true;
      console.log(`[PERF] ${req.method} ${safeApiPath(req.originalUrl)} — ${Math.round(milliseconds(started)).toLocaleString("en-US")}ms`,
        JSON.stringify({ requestId: timing.id, status: res.statusCode, aborted,
          queries: timing.queries, sqlMs: Math.round(timing.sqlMs), poolWaitMs: Math.round(timing.waitMs), slowQueries: timing.slow }));
    };
    res.once("finish", () => report(false));
    res.once("close", () => report(!res.writableFinished));
    next();
  });
};

/** Observe the existing pg transport, retaining callbacks, promises and transaction clients. */
export function instrumentClient(client: PoolClient, write: (line: string) => void = console.log) {
  if (instrumented.has(client)) return;
  instrumented.add(client);
  const original = client.query;
  client.query = function(this: PoolClient, ...args: any[]) {
    const started = performance.now(), timing = context.getStore();
    const shape = sqlShape(typeof args[0] === "string" ? args[0] : args[0]?.text);
    const fingerprint = createHash("sha256").update(shape).digest("hex").slice(0, 12);
    let completed = false;
    const report = (error?: unknown) => {
      if (completed) return;
      completed = true;
      const ms = milliseconds(started), slow = ms > 500;
      if (timing) { timing.queries++; timing.sqlMs += ms; if (slow) timing.slow++; }
      write(`[SQL${slow ? " SLOW" : ""}] ${ms}ms ${JSON.stringify({
        requestId: timing?.id ?? null, fingerprint, code: errorCode(error), sql: shape,
      })}`);
    };
    // pg accepts callbacks as the final argument OR on the query config.
    const last = args.length - 1;
    if (typeof args[last] === "function") {
      const callback = args[last];
      args[last] = function(this: unknown, error: unknown, ...values: unknown[]) {
        report(error); return callback.call(this, error, ...values);
      };
    } else if (typeof args[0]?.callback === "function") {
      const config = args[0], callback = config.callback;
      // Query instances implement submit; preserve their identity/prototype.
      if (typeof config.submit === "function") {
        config.once("end", () => report());
        config.once("error", report);
      } else args[0] = { ...config, callback: function(this: unknown, error: unknown, ...values: unknown[]) {
        report(error); return callback.call(this, error, ...values);
      } };
    }
    try {
      const result = (original as any).apply(this, args);
      if (result?.then) return result.then((value: unknown) => { report(); return value; },
        (error: unknown) => { report(error); throw error; });
      if (result?.once) { result.once("end", () => report()); result.once("error", report); }
      return result;
    } catch (error) { report(error); throw error; }
  } as typeof client.query;
}

export function instrumentPool(pool: Pool, write: (line: string) => void = console.log) {
  pool.on("connect", client => instrumentClient(client, write));
  const connect = pool.connect;
  pool.connect = function(this: Pool, ...args: any[]) {
    const started = performance.now(), timing = context.getStore();
    const report = (error?: unknown) => {
      const ms = milliseconds(started);
      if (timing) timing.waitMs += ms;
      if (ms > 500 || error) write(`[DB POOL${ms > 500 ? " SLOW" : ""}] ${ms}ms ${JSON.stringify({
        requestId: timing?.id ?? null, code: errorCode(error),
        total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount,
      })}`);
    };
    const callback = args[0];
    if (typeof callback === "function") {
      return (connect as any).call(this, (error: unknown, client: PoolClient, release: unknown) => {
        report(error); callback(error, client, release);
      });
    }
    return (connect as any).call(this).then((client: PoolClient) => { report(); return client; },
      (error: unknown) => { report(error); throw error; });
  } as typeof pool.connect;
}
