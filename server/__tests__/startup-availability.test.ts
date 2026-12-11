import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer, type Server } from "node:http";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applicationResponseIdentity, isApplicationInitialized, listenBeforeInitialization,
  requireApplicationInitialized, setApplicationInitialized,
} from "../startup";
import { servePublicEntryPages, serveStaticAssets } from "../static";
import { createReadinessHandler } from "../services/health";

const origin = (server: Server) => `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const close = (server: Server) => new Promise<void>(resolve => {
  server.close(() => resolve());
  server.closeAllConnections();
});

test("public entries and assets survive stalled startup, dependency failure, and recovery", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ff-startup-"));
  const app = express();
  const server = createServer(app);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let dbHealthy = false;
  let dbCalls = 0;
  let sessionCalls = 0;
  try {
    await mkdir(join(dir, "assets"));
    await writeFile(join(dir, "index.html"), "<!doctype html><title>Login fixture</title>");
    await writeFile(join(dir, "assets/app-12345678.js"), "console.log('fixture')");
    app.use(applicationResponseIdentity("test-boot"));
    app.get("/health/ready", createReadinessHandler(async () => {
      dbCalls++;
      if (!dbHealthy) throw new Error("Connection terminated unexpectedly");
    }));
    serveStaticAssets(app, dir);
    servePublicEntryPages(app, dir);
    app.use("/api", requireApplicationInitialized);
    app.use("/api", (_req, _res, next) => { sessionCalls++; next(); });
    app.get("/api/example", (_req, res) => res.json({ ok: true }));
    const starting = listenBeforeInitialization(server, 0, async () => { await gate; });
    await new Promise<void>(resolve => server.once("listening", resolve));
    const url = origin(server);
    for (const page of ["/", "/login", "/portal/login", "/broker/login", "/client/login"]) {
      const res = await fetch(url + page, { headers: { Cookie: "connect.sid=stale-cookie" } });
      assert.equal(res.status, 200, page);
      assert.match(await res.text(), /Login fixture/);
      assert.equal(res.headers.get("x-factorflux-response"), "express");
      assert.ok(res.headers.get("x-request-id"));
      assert.equal(res.headers.get("set-cookie"), null);
    }
    assert.equal((await fetch(url + "/assets/app-12345678.js")).status, 200);
    assert.equal((await fetch(url + "/assets/missing.js")).status, 404);
    const notReady = await fetch(url + "/health/ready");
    assert.equal(notReady.status, 503);
    assert.equal((await notReady.json() as any).reason, "initializing");
    assert.equal(dbCalls, 0, "startup readiness must not queue DB probes");
    const apiStarting = await fetch(url + "/api/example");
    assert.equal(apiStarting.status, 503);
    assert.equal(apiStarting.headers.get("retry-after"), "5");
    assert.equal(sessionCalls, 0);
    release();
    await starting;
    assert.equal(isApplicationInitialized(), true);
    assert.equal((await fetch(url + "/api/example")).status, 200);
    assert.equal((await fetch(url + "/health/ready")).status, 503);
    assert.equal((await fetch(url + "/login")).status, 200);
    dbHealthy = true;
    // Readiness deliberately caches failure for five seconds.
    await new Promise(resolve => setTimeout(resolve, 5100));
    assert.equal((await fetch(url + "/health/ready")).status, 200);
    assert.equal((await fetch(url + "/login")).status, 200);
  } finally {
    release?.();
    await close(server);
    setApplicationInitialized(false);
    await rm(dir, { recursive: true, force: true });
  }
});

test("fatal initialization closes the listener rather than advertising partial readiness", async () => {
  const server = createServer(express());
  await assert.rejects(listenBeforeInitialization(server, 0, async () => {
    throw new Error("fatal startup fixture");
  }), /fatal startup fixture/);
  assert.equal(server.listening, false);
  assert.equal(isApplicationInitialized(), false);
});
