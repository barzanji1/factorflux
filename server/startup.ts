import type { RequestHandler } from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";

let initialized = false;
export const isApplicationInitialized = () => initialized;
export const setApplicationInitialized = (value: boolean) => { initialized = value; };

/** Do not let partially registered APIs handle requests, or touch sessions. */
export const requireApplicationInitialized: RequestHandler = (_req, res, next) => {
  if (initialized) return next();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Retry-After", "5");
  res.status(503).json({ message: "Application is starting. Please retry shortly.", retryAfter: 5 });
};

/** Attribute responses without logging cookies, query strings, or user data. */
export function applicationResponseIdentity(bootId: string): RequestHandler {
  return (req, res, next) => {
    const requestId = randomUUID();
    const started = performance.now();
    res.setHeader("X-FactorFlux-Response", "express");
    res.setHeader("X-Request-ID", requestId);
    res.once("finish", () => {
      const publicPage = ["/", "/login", "/portal/login", "/broker/login", "/client/login"].includes(req.path);
      if (!publicPage && res.statusCode < 500) return;
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(), event: "http_response",
        bootId, requestId, status: res.statusCode, method: req.method,
        // Unknown paths may contain identifiers or tokens; never record them.
        path: publicPage ? req.path : "[non-public-route]",
        durationMs: Math.round(performance.now() - started),
      }));
    });
    next();
  };
}

/** Open the listener before any optional database-backed initialization. */
export async function listenBeforeInitialization(
  server: Server,
  port: number,
  initialize: () => Promise<void>,
) {
  setApplicationInitialized(false);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: "0.0.0.0" }, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  try {
    await initialize();
    setApplicationInitialized(true);
  } catch (error) {
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    throw error;
  }
}
