// Read-only, real-origin Chrome profiling. No local API proxy or auth bypass.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
const origin = new URL(process.env.PERF_ORIGIN || "https://factorflux.io").origin;
const output = process.env.PERF_OUTPUT || "generated-artifacts/backend-incident/production";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/backend-profile-`);
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server",
  "--no-first-run", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let buffer = "", sequence = 0, session, current, traceDone, tracing = false;
const pending = new Map(), requests = new Map(), network = [], journeys = [], files = [];
const documentNavigations = [];
const watchdog = setTimeout(async () => {
  await save().catch(() => {});
  browser.kill("SIGKILL");
  process.exit(1);
}, 120000);
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => {
      pending.delete(id); reject(new Error(`CDP timeout: ${method}`));
    }, 15000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let boundary;
  while ((boundary = buffer.indexOf("\0")) >= 0) {
    const m = JSON.parse(buffer.slice(0, boundary)); buffer = buffer.slice(boundary + 1);
    const p = m.params;
    if (m.method === "Page.frameNavigated" && !p.frame.parentId) {
      const url = new URL(p.frame.url);
      documentNavigations.push({ at: Date.now(), path: url.pathname, journey: current?.path });
    }
    if (m.method === "Network.requestWillBeSent" && p.request.url.startsWith(origin)) {
      const path = new URL(p.request.url).pathname;
      requests.set(p.requestId, { path, method: p.request.method, type: p.type, start: p.timestamp, journey: current?.path });
    }
    if (m.method === "Network.responseReceived" && requests.has(p.requestId)) {
      const entry = requests.get(p.requestId);
      Object.assign(entry, { status: p.response.status, ttfbMs: Math.round((p.timestamp - entry.start) * 1000),
        transportTiming: p.response.timing,
        cached: !!(p.response.fromDiskCache || p.response.fromServiceWorker),
        headers: Object.fromEntries(Object.entries(p.response.headers).filter(([k]) =>
          /^(cache-control|last-modified|etag|server-timing|content-type)$/i.test(k))) });
    }
    if (m.method === "Network.loadingFinished" && requests.has(p.requestId)) {
      const entry = requests.get(p.requestId);
      network.push({ ...entry, ms: Math.round((p.timestamp - entry.start) * 1000), bytes: p.encodedDataLength });
      requests.delete(p.requestId);
      if (current && entry.path.startsWith("/api/")) current.lastApiFinish = Date.now();
    }
    if (m.method === "Network.loadingFailed") requests.delete(p.requestId);
    if (m.method === "Page.screencastFrame") {
      void send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
      if (current && Date.now() - current.lastFrame > 200 && current.frames < 100) {
        current.lastFrame = Date.now();
        const name = `${current.index}-${String(current.frames++).padStart(3, "0")}.jpg`;
        current.screenshots.push({ file: name, timestamp: p.metadata.timestamp });
        files.push(writeFile(`${output}/${name}`, Buffer.from(p.data, "base64")));
      }
    }
    if (m.method === "Tracing.tracingComplete") traceDone?.(p);
    const waiter = pending.get(m.id);
    if (waiter) {
      pending.delete(m.id); clearTimeout(waiter.timer);
      m.error ? waiter.reject(new Error(m.error.message)) : waiter.resolve(m.result);
    }
  }
});
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 5000 });
  if (r.exceptionDetails) throw new Error("Browser evaluation failed");
  return r.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression, timeout = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await evaluate(expression)) return; await sleep(150); }
  throw new Error("Timed out waiting for page readiness");
}
async function save() {
  const routes = new Map();
  for (const n of network.filter(n => n.path.startsWith("/api/"))) {
    const key = `${n.method} ${n.path.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
    const bucket = routes.get(key) || []; bucket.push(n.ms); routes.set(key, bucket);
  }
  const ranked = [...routes].map(([route, times]) => ({
    route, count: times.length, maxMs: Math.max(...times),
    averageMs: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
  })).sort((a, b) => b.maxMs - a.maxMs);
  await writeFile(`${output}/report.json`, JSON.stringify({ origin, capturedAt: new Date().toISOString(),
    legacySurfaceScan: process.env.PERF_LIGHT !== "1",
    top10: ranked.slice(0, 10), journeys, network, documentNavigations }, null, 2));
  return ranked.slice(0, 10);
}
async function stopTrace() {
  if (!tracing) return;
  tracing = false;
  const complete = new Promise(resolve => { traceDone = resolve; });
  await send("Tracing.end", {}, false);
  const { stream } = await complete;
  let trace = "";
  while (true) {
    const part = await send("IO.read", { handle: stream }, false);
    trace += part.base64Encoded ? Buffer.from(part.data, "base64").toString() : part.data;
    if (part.eof) break;
  }
  await send("IO.close", { handle: stream }, false);
  const parsed = JSON.parse(trace);
  parsed.traceEvents = parsed.traceEvents.map(({ name, cat, ph, ts, dur, pid, tid, args }) => ({
    name, cat, ph, ts, dur, pid, tid,
    ...(args?.snapshot ? { args: { snapshot: args.snapshot } } : {}),
  }));
  await writeFile(`${output}/timeline.trace.json.gz`, gzipSync(JSON.stringify(parsed)));
}
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const html = await fetch(origin + "/login");
  const text = await html.text();
  await writeFile(`${output}/release.json`, JSON.stringify({
    htmlSha256: createHash("sha256").update(text).digest("hex"),
    assets: [...text.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m => m[1]),
    cacheControl: html.headers.get("cache-control"), lastModified: html.headers.get("last-modified"),
  }, null, 2));
  await send("Page.navigate", { url: origin + "/login" });
  await until(`!!document.querySelector('#ff-login-email')`);
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    if (!value) throw new Error("Configured test credentials unavailable");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value });
  }
  await evaluate(`document.querySelector('.ff-login-submit').click()`);
  await until(`location.pathname!=='/login' && !!document.querySelector('.ff-app-shell,.ff-neu-app-shell')`);
  await sleep(2000);
  const labels = await evaluate(`Array.from(document.querySelectorAll('aside button[aria-label]')).map(e=>e.getAttribute('aria-label'))`);
  const sidebar = await readFile("client/src/components/layout/sidebar.tsx", "utf8");
  const mapping = [...sidebar.matchAll(/name:\s*"([^"]+)"\s*,\s*href:\s*"([^"]+)"/g)]
    .map(m => ({ label: m[1], path: m[2] })).filter(m => labels.includes(m.label));
  const paths = process.env.PERF_PATHS?.split(",") || [...new Set(mapping.map(m => m.path))];
  await writeFile(`${output}/sidebar-routes.json`, JSON.stringify(paths, null, 2));
  await send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: 1200, maxHeight: 900, everyNthFrame: 1 });
  await send("Tracing.start", { categories: "devtools.timeline,blink.user_timing,disabled-by-default-devtools.screenshot",
    transferMode: "ReturnAsStream" }, false);
  tracing = true;
  const actions = process.env.PERF_ACTIONS ? JSON.parse(process.env.PERF_ACTIONS)
    : [...paths, "/invoices", "/brokers", "/invoices"].map(path => ({ path, action: "sidebar" }));
  if (!process.env.PERF_ACTIONS) actions.push({ path: "/brokers", action: "back" }, { path: "/invoices", action: "forward" });
  for (const [index, { path, action }] of actions.entries()) {
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")
      || !["sidebar", "link", "internal-back", "back", "forward"].includes(action)) throw Error("Invalid diagnostic action");
    current = { index, path, action, started: Date.now(), lastApiFinish: Date.now(), lastFrame: 0, frames: 0, screenshots: [] };
    const startIndex = network.length;
    await evaluate(`(()=>{
      const shell=document.querySelector('.ff-financial-dashboard-shell'),rail=document.querySelector('aside'),header=document.querySelector('header');
      const begin=performance.now(),samples=[],removals={shell:0,rail:0,header:0};
      const observer=new MutationObserver(rs=>{for(const r of rs)for(const n of r.removedNodes)for(const [k,e]of Object.entries({shell,rail,header}))if(e&&(n===e||n.nodeType===1&&n.contains(e)))removals[k]++});
      const light=${process.env.PERF_LIGHT === "1"};
      if(light){for(const parent of new Set([shell?.parentNode,rail?.parentNode,header?.parentNode]))if(parent)observer.observe(parent,{childList:true})}
      else observer.observe(document.body,{subtree:true,childList:true});
      window.__backendProfile={samples,removals,observer,begin,lastSample:0};
      function sample(){const s=window.__backendProfile;if(s.stopped)return;const main=document.querySelector('main');
        if(light&&performance.now()-s.lastSample<80){requestAnimationFrame(sample);return}s.lastSample=performance.now();
        const pale=light?[]:Array.from(main?.querySelectorAll('section,article,[data-ff-surface],.ff-card,[class*="bg-white"]')||[]).filter(e=>{const r=e.getBoundingClientRect(),v=getComputedStyle(e).backgroundColor.match(/[\\d.]+/g)?.map(Number);return r.width*r.height>5000&&r.top<innerHeight&&r.bottom>0&&v?.slice(0,3).every(n=>n>175)&&(v.length<4||v[3]>.8)}).map(e=>({tag:e.tagName,class:e.className,color:getComputedStyle(e).backgroundColor}));
        samples.push({ms:Math.round(performance.now()-begin),path:location.pathname,heading:main?.querySelector('h1,h2')?.textContent,theme:document.documentElement.dataset.theme,loading:!!document.querySelector('[data-route-loading],.ff-startup-splash'),pale});
        requestAnimationFrame(sample)}requestAnimationFrame(sample);
      const action=${JSON.stringify(action)};
      if(action==='back')history.back();
      else if(action==='forward')history.forward();
      else if(action==='link'){
        const link=Array.from(document.querySelectorAll('main a[href],main [data-nav-href]')).find(e=>new URL(e.getAttribute('data-nav-href')||e.href,location.origin).pathname===${JSON.stringify(path)});
        if(!link)throw Error('Record link missing');link.click();
      }
      else if(action==='internal-back'){
        const button=Array.from(document.querySelectorAll('main button')).find(e=>e.textContent.trim()==='Back to Invoices');
        if(!button)throw Error('Internal back button missing');button.click();
      }
      else {
        const link=Array.from(document.querySelectorAll('aside button[aria-label]')).find(e=>e.getAttribute('aria-label')===${JSON.stringify(mapping.find(m => m.path === path)?.label)});
        if(link)link.click();else throw Error('Sidebar link missing');
      }
    })()`);
    while (Date.now() - current.started < 35000) {
      await sleep(250);
      const background = p => /\/(?:chat|carrier-chat|it-support|internal\/notifications|announcements)(?:\/|$)|(?:unread|pending|unreviewed)-count/.test(p);
      const inflight = [...requests.values()].filter(r => r.path.startsWith("/api/") && !background(r.path));
      if (Date.now() - current.started > 2500 && !inflight.length) break;
    }
    const state = await evaluate(`(()=>{const s=window.__backendProfile;s.stopped=true;s.observer.disconnect();return{samples:s.samples,removals:s.removals}})()`);
    const calls = network.slice(startIndex);
    const item = { ...current, elapsedMs: Date.now() - current.started, ...state, calls };
    item.firstDestinationMs = state.samples.find(s => s.path === new URL(path, origin).pathname && s.heading && !s.loading)?.ms ?? null;
    item.lastApiMs = current.lastApiFinish - current.started;
    journeys.push(item);
    current = null;
    await save();
    console.log(JSON.stringify({ path, action, firstDestinationMs: item.firstDestinationMs, lastApiMs: item.lastApiMs,
      requests: calls.filter(c => c.path.startsWith("/api/")).length, removals: state.removals,
      paleFrames: state.samples.filter(s => s.pale.length).length }));
  }
  await stopTrace();
  console.log(JSON.stringify({ top10: await save() }));
} catch (error) {
  await save();
  await writeFile(`${output}/failure.json`, JSON.stringify({
    path: current?.path, action: current?.action,
    error: error instanceof Error ? error.message : "Profiling failed",
  }, null, 2));
  throw error;
} finally {
  await Promise.race([stopTrace().catch(() => {}), sleep(5000)]);
  await Promise.all(files);
  await send("Browser.close", {}, false).catch(() => {});
  browser.kill();
  clearTimeout(watchdog);
  for (const item of pending.values()) clearTimeout(item.timer);
  await rm(profile, { recursive: true, force: true });
}
