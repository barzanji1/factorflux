import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { setupVite } from "./vite";

test("Vite diagnostics do not terminate the Express application", async () => {
  const app = express();
  app.get("/__logger_health", (_req, res) => res.json({ ok: true }));
  const server = createServer(app);
  const vite = await setupVite(app, server);
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    // Vite forwards browser console.error through this exact logger.
    // The former custom handler exited the test process at this point.
    vite.config.logger.error("[regression fixture] forwarded browser warning");
    const address = server.address();
    assert(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/__logger_health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  } finally {
    await vite.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
});
