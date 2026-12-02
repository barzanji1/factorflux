// Finite production-asset verification. API calls use the running application
// and its normal authentication; this does not start schedulers or bypass auth.
import express from "express";
import compression from "compression";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { serveStatic, serveStaticAssets } from "../server/static";

const app = express();
const timings: Array<{ endpoint: string; status: number; milliseconds: number; bytes: number }> = [];
const measured = new Set(["/api/clients", "/api/brokers", "/api/invoices", "/api/documents", "/api/tasks", "/api/expenses"]);
app.use(compression());
// Optional read-only comparison with the exact currently published frontend.
// Only public HTML/assets come from this origin; /api ALWAYS uses development.
// This is a finite verification process, never an application runtime setting.
const publishedOrigin = process.env.VERIFY_PUBLISHED_ASSET_ORIGIN
  ? new URL(process.env.VERIFY_PUBLISHED_ASSET_ORIGIN).origin : null;
if (publishedOrigin && !publishedOrigin.startsWith("https://")) throw new Error("Published asset comparison requires HTTPS");
const publishedAssets = new Map<string, { status: number; type: string; body: Buffer }>();
if (publishedOrigin) app.get("/assets/*", async (req, res) => {
  try {
    let asset = publishedAssets.get(req.path);
    if (!asset) {
      const response = await fetch(new URL(req.path, publishedOrigin));
      asset = { status: response.status, type: response.headers.get("content-type") || "application/octet-stream",
        body: Buffer.from(await response.arrayBuffer()) };
      publishedAssets.set(req.path, asset);
    }
    res.status(asset.status).type(asset.type).send(asset.body);
  } catch { res.status(502).send("Published asset comparison unavailable"); }
});
serveStaticAssets(app);
app.use("/api", async (req, res) => {
  const start = performance.now();
  const endpoint = `/api${req.path}`;
  try {
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value && !["connection", "content-length", "accept-encoding"].includes(name)) headers[name] = value;
    }
    headers["accept-encoding"] = "identity";
    // Native HTTP preserves the browser Host/Origin pair. Node fetch rewrites
    // Host to localhost, causing legitimate same-origin CSRF checks to fail.
    await new Promise<void>((resolve, reject) => {
      const upstream = request({ hostname: "127.0.0.1", port: 5000, path: `/api${req.url}`, method: req.method, headers }, response => {
        let bytes = 0;
        for (const [name, value] of Object.entries(response.headers)) {
          if (value && !["connection", "transfer-encoding"].includes(name)) res.setHeader(name, value);
        }
        res.status(response.statusCode ?? 502);
        response.on("data", chunk => { bytes += chunk.length; });
        response.on("error", reject);
        response.on("end", () => {
          if (measured.has(endpoint)) timings.push({ endpoint, status: response.statusCode ?? 502, milliseconds: Math.round(performance.now() - start), bytes });
          resolve();
        });
        response.pipe(res);
      });
      upstream.on("error", reject);
      req.pipe(upstream);
    });
  } catch {
    res.status(502).json({ message: "Production verification upstream unavailable" });
  }
});
if (publishedOrigin) {
  const response = await fetch(new URL("/login", publishedOrigin));
  if (!response.ok) throw new Error("Published HTML comparison unavailable");
  const html = await response.text();
  app.get("*", (_req, res) => res.type("html").send(html));
} else serveStatic(app);
const server = app.listen(0, "0.0.0.0");
await new Promise<void>(resolve => server.once("listening", resolve));
const port = (server.address() as { port: number }).port;
try {
  const signInOnly = process.env.SIGNIN_TRANSITION_VERIFY === "1";
  const announcementsOnly = process.env.ANNOUNCEMENTS_UI_VERIFY === "1";
  const child = spawn(process.execPath, [process.env.PRODUCTION_BROWSER_SCRIPT || (announcementsOnly ? "scripts/verify-announcements-ui.mjs" : signInOnly ? "scripts/debug-signin-transition.mjs" : "scripts/verify-neu-pages.mjs")], {
    stdio: "inherit",
    env: {
      ...process.env,
      NEU_SMOKE_BASE_URL: `http://${process.env.REPLIT_DEV_DOMAIN}:${port}`,
      BACKOFFICE_VERIFY_URL: `http://${process.env.REPLIT_DEV_DOMAIN}:${port}`,
      SIGNIN_TEST_URL: `http://${process.env.REPLIT_DEV_DOMAIN}:${port}`,
      ANNOUNCEMENT_TEST_URL: `http://${process.env.REPLIT_DEV_DOMAIN}:${port}`,
      NEU_SMOKE_OUTPUT: process.env.NEU_SMOKE_OUTPUT || "generated-artifacts/performance/browser",
      ALL_NAVIGATION_VERIFY: "1", LAYOUT_VERIFY: "1", PRODUCTION_PERFORMANCE_VERIFY: "1",
    },
  });
  const status = await new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", code => resolve(code ?? 1));
  });
  await writeFile("generated-artifacts/performance/api-timings.json", JSON.stringify(timings, null, 2));
  if (status !== 0) throw new Error("Production navigation verification failed");
} finally {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
