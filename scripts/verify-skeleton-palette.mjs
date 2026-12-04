// Render the real shared loading components with production CSS, without
// signing in, mounting the application, calling APIs, or starting workers.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const output = path.resolve("generated-artifacts/skeleton-palette");
await mkdir(output, { recursive: true });
await build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import React from "react";
    import {createRoot} from "react-dom/client";
    import {PageSkeleton} from "./client/src/components/loading/PageSkeleton";
    import {DashboardOverviewSkeleton} from "./client/src/components/loading/DashboardOverviewSkeleton";
    import {TableLoadingRows} from "./client/src/components/loading/TableLoadingRows";
    import {Skeleton} from "./client/src/components/ui/skeleton";
    createRoot(document.getElementById("fixture")).render(
      <main className="ff-institutional-root ff-financial-dashboard-shell" style={{padding:24,background:"#081a2b"}}>
        <aside className="ff-neu-sidebar" />
        <h1 style={{color:"#e5edf6"}}>Shared loading palette verification</h1>
        <Skeleton style={{height:20,width:240}} />
        <div className="animate-pulse" data-legacy-skeleton style={{height:18,width:200,background:"#d2d2d2"}} />
        <span data-ff-status-pulse className="animate-pulse" style={{display:"block",width:10,height:10,background:"#10b981"}} />
        <PageSkeleton title="Records" />
        <table style={{width:"100%"}}><tbody><TableLoadingRows columns={3} rows={2} /></tbody></table>
        <DashboardOverviewSkeleton part="charts" />
      </main>);
  ` },
  outfile: path.join(output, "fixture.js"), bundle: true, minify: true, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  tsconfig: "tsconfig.json",
});
const assets = path.resolve("dist/public/assets");
const cssFiles = (await readdir(assets)).filter(name => name.endsWith(".css"));
assert(cssFiles.length > 0, "Run the production build before verification");
const css = (await Promise.all(cssFiles.map(name => readFile(path.join(assets, name), "utf8")))).join("\n");
const fixtureCss = await readFile(path.join(output, "fixture.css"), "utf8");
const html = `<html><head><style>${fixtureCss}\n${css}</style></head><body style="margin:0;background:#081a2b"><div id="fixture"></div><script src="/fixture.js"></script></body></html>`;
const js = await readFile(path.join(output, "fixture.js"));
const server = createServer((req, res) => {
  res.setHeader("Content-Type", req.url === "/fixture.js" ? "text/javascript" : "text/html");
  res.end(req.url === "/fixture.js" ? js : html);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const profile = await mkdtemp(path.join(tmpdir(), "skeleton-browser-"));
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-gpu", "--remote-debugging-pipe",
  `--user-data-dir=${profile}`, "--no-first-run", "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let sequence = 0, sessionId, pending = new Map(), buffer = "";
browser.stdio[4].setEncoding("utf8");
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf("\0")) >= 0;) {
    const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    const task = pending.get(message.id);
    if (task) { pending.delete(message.id); clearTimeout(task.timer); message.error ? task.reject(Error(message.error.message)) : task.resolve(message.result); }
  }
});
const send = (method, params = {}, attached = true) => new Promise((resolve, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => { pending.delete(id); reject(Error(`Browser command timed out: ${method}`)); }, 15000);
  pending.set(id, { resolve, reject, timer });
  browser.stdio[3].write(JSON.stringify({ id, method, params, ...(attached ? { sessionId } : {}) }) + "\0");
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
  return result.result.value;
};
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  ({ sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false));
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1400, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}` });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate("!!document.querySelector('.ff-loading-chart-plot__bar')")) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const results = [];
  for (const theme of ["light", "dark"]) {
    await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle("dark",${theme === "dark"})`);
    const colors = await evaluate(`Array.from(document.querySelectorAll(".ff-skeleton,.ff-loading-placeholder,.ff-loading-chart-plot__bar,.ff-loading-chart-plot__line,[data-legacy-skeleton]")).map(el=>({className:el.className,color:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height}))`);
    assert(colors.length >= 25, "Expected real page, table, chart and shared skeletons");
    for (const color of colors) {
      assert.equal(color.color, "rgb(30, 58, 95)", `${theme}: ${color.className}`);
      assert.equal(color.image, "none", `${theme}: unexpected legacy gradient`);
      assert(color.width > 0 && color.height > 0, `${theme}: loading geometry collapsed`);
    }
    assert.equal(await evaluate('getComputedStyle(document.querySelector("[data-ff-status-pulse]")).backgroundColor'), "rgb(16, 185, 129)");
    results.push({ theme, placeholders: colors.length, color: "rgb(30, 58, 95)", statusUnchanged: true });
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(output, `${theme}.png`), Buffer.from(screenshot.data, "base64"));
  }
  await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ passed: true, results }, null, 2));
} finally {
  browser.kill("SIGTERM");
  await new Promise(resolve => browser.once("exit", resolve));
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
