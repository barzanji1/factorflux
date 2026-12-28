import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { get } from "node:http";
import express from "express";
import compression from "compression";
import { serveStatic, serveStaticAssets, servePublicEntryPages } from "./static";

test("production assets are compressed and cached without session lookups; HTML revalidates", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "performance-static-"));
  await mkdir(path.join(dir, "assets"));
  await writeFile(path.join(dir, "assets/app-a1B2c3D4.js"), "console.log('asset');\n".repeat(300));
  await writeFile(path.join(dir, "index.html"), "<!doctype html><title>Fixture</title>");
  const app = express();
  let sessions = 0;
  app.use(compression());
  serveStaticAssets(app, dir);
  app.use((_req, _res, next) => { sessions++; next(); });
  serveStatic(app, dir);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const asset = await fetch(`${base}/assets/app-a1B2c3D4.js`, { headers: { "Accept-Encoding": "gzip" } });
    assert.match(asset.headers.get("cache-control")!, /31536000.*immutable/);
    assert.equal(asset.headers.get("content-encoding"), "gzip");
    assert.match(asset.headers.get("vary")!, /Accept-Encoding/);
    assert.equal(sessions, 0);
    const cachedStatus = await new Promise<number | undefined>((resolve, reject) => {
      get(`${base}/assets/app-a1B2c3D4.js`, { headers: { "If-None-Match": asset.headers.get("etag")! } }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on("error", reject);
    });
    assert.equal(cachedStatus, 304);
    const root = await fetch(`${base}/`);
    assert.equal(root.headers.get("cache-control"), "no-cache");
    assert.equal(sessions, 0);
    const missing = await fetch(`${base}/assets/removed-a1B2c3D4.js`);
    assert.equal(missing.status, 404);
    assert.equal(sessions, 0);
    const page = await fetch(`${base}/invoices/123`);
    assert.equal(page.headers.get("cache-control"), "no-cache");
    assert.match(await page.text(), /Fixture/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

test("the support page is public and carries its own search metadata, before any session work", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "support-static-"));
  await writeFile(path.join(dir, "index.html"), "<!doctype html><head><title>Fixture</title></head><div id=root></div>");
  const app = express();
  let sessions = 0;
  servePublicEntryPages(app, dir);
  app.use((_req, res) => { sessions++; res.sendStatus(401); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const route of ["/support", "/support/", "/support?from=email"]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200, route);
      const html = await response.text();
      assert.match(html, /<title>Support Center \| FactorFlux by Trucking Pros Financial<\/title>/);
      assert.match(html, /<meta name="description" content="Help for FactorFlux/);
      assert.match(html, /<link rel="canonical" href="https:\/\/factorflux\.io\/support"/);
      assert.match(html, /<div id=root>/);
    }
    assert.equal(sessions, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
