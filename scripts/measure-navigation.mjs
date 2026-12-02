// Finite real-browser measurements of the compiled application. Never seed,
// submit forms, print credentials, or start a second application scheduler.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { StringDecoder } from "node:string_decoder";

const origin = process.env.NEU_SMOKE_BASE_URL;
assert.ok(origin, "Run through scripts/verify-production-performance.ts");
const output = process.env.NAV_PERF_OUTPUT || "generated-artifacts/navigation/before";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/navigation-`);
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  "--no-proxy-server", "--no-first-run", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let sequence = 0, session, buffer = "", exceptions = 0;
const pending = new Map(), requests = new Map(), completed = [];
const decoder = new StringDecoder("utf8");
browser.stdio[4].on("data", chunk => {
  buffer += decoder.write(chunk);
  let boundary;
  while ((boundary = buffer.indexOf("\0")) !== -1) {
    const raw = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 1);
    if (!raw) continue;
    const message = JSON.parse(raw), p = message.params;
    if (message.method === "Runtime.exceptionThrown") exceptions++;
    if (message.method === "Network.requestWillBeSent") {
      const url = new URL(p.request.url);
      if (url.origin === origin) requests.set(p.requestId, {
        path: url.pathname, start: p.timestamp, type: p.type, method: p.request.method,
      });
    }
    if (message.method === "Network.responseReceived" && requests.has(p.requestId)) {
      Object.assign(requests.get(p.requestId), { status: p.response.status, cached: p.response.fromDiskCache || p.response.fromServiceWorker });
    }
    if (message.method === "Network.loadingFinished" && requests.has(p.requestId)) {
      const request = requests.get(p.requestId);
      completed.push({ ...request, ms: +(1000 * (p.timestamp - request.start)).toFixed(1), bytes: p.encodedDataLength });
      requests.delete(p.requestId);
    }
    if (message.method === "Network.loadingFailed") requests.delete(p.requestId);
    const waiter = pending.get(message.id);
    if (waiter) {
      pending.delete(message.id); clearTimeout(waiter.timer);
      message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
    }
  }
});
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => reject(new Error(`Browser timeout: ${method}`)), 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(`${JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) })}\0`);
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 200; i++) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error(`Page readiness timeout`);
}
async function click(selector) {
  if (selector === "[data-perf-link]") {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 24, y: 300 });
    await sleep(250); // settle hover expansion before locating the real button
  }
  const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e?.scrollIntoView({block:"center",behavior:"instant"});const r=e?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  assert.ok(point, `Control unavailable: ${selector}`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
const routes = ["/invoices", "/clients", "/brokers", "/documents", "/tasks", "/expenses", "/reports", "/settings", "/payroll", "/chat", "/"];
const labels = { "/invoices": "Invoices", "/clients": "Carriers", "/brokers": "Brokers", "/documents": "Documents", "/tasks": "Tasks", "/expenses": "Expenses", "/reports": "Reports", "/payroll": "Pay Statements", "/chat": "Team Chat", "/": "Agent Dashboard" };
const results = [];
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${origin}/login` });
  await until(`!!document.querySelector("#ff-login-email")`);
  await click("#ff-login-email");
  await send("Input.insertText", { text: process.env.DEV_ADMIN_EMAIL });
  await click("#ff-login-password");
  await send("Input.insertText", { text: process.env.DEV_ADMIN_PASSWORD });
  await click(".ff-login-submit");
  await until(`location.pathname==='/' && !!document.querySelector('aside') && !!document.querySelector('main')`);
  await sleep(1200);
  for (let round = 0; round < 3; round++) {
    for (const route of routes) {
      const startIndex = completed.length;
      // Sample every painted frame, and observe removal/reinsertion even if
      // React batches both operations before the browser paints.
      await evaluate(`(()=>{
        const root=document.querySelector('.ff-institutional-root'), rail=document.querySelector('aside'), header=document.querySelector('header.ff-neu-top-nav,header');
        const oldMain=document.querySelector('main'), oldText=oldMain?.innerText;
        const m=window.__nav={start:0,frames:0,fullScreenLoadingFrames:0,overlayFrames:0,paleFrames:0,sidebarRemovals:0,headerRemovals:0,shellRemovals:0,contentMs:null,routeMs:null,firstResponseMs:null};
        window.__navObserver?.disconnect();
        window.__navObserver=new MutationObserver(records=>{for(const r of records)for(const n of r.removedNodes){if(n.nodeType!==1)continue;for(const [key,element]of [['sidebarRemovals',rail],['headerRemovals',header],['shellRemovals',root]])if(element&&(n===element||n.contains(element)))m[key]++}});
        window.__navObserver.observe(document.body,{childList:true,subtree:true});
        const target=${JSON.stringify(route)};
        document.addEventListener('click',()=>{m.start=performance.now()}, {once:true,capture:true});
        function frame(){
          if(!m.start){requestAnimationFrame(frame);return}
          const elapsed=performance.now()-m.start; m.frames++;
          const pending=document.querySelector('[data-navigation-pending]');
          if(pending)m.overlayFrames++;
          if(m.firstResponseMs===null&&(pending||document.querySelector('aside [data-perf-link][aria-busy="true"]')||location.pathname===target))m.firstResponseMs=elapsed;
          if(location.pathname===target&&m.routeMs===null)m.routeMs=elapsed;
          const main=document.querySelector('main');
          if(location.pathname===target&&main&&!pending&&(main!==oldMain||main.innerText!==oldText)&&m.contentMs===null)m.contentMs=elapsed;
          if(!document.querySelector('aside')||!document.querySelector('header'))m.fullScreenLoadingFrames++;
          const c=getComputedStyle(document.querySelector('.ff-institutional-root')||document.body).backgroundColor.match(/[\\d.]+/g)?.map(Number);
          if(c?.length>=3&&c.slice(0,3).every(x=>x>180))m.paleFrames++;
          if(elapsed<1500)requestAnimationFrame(frame);
        }requestAnimationFrame(frame);
      })()`);
      // Use actual rail controls when available; otherwise create a normal
      // wouter-compatible link (same navigation coordinator and authorization).
      const selector = await evaluate(`(()=>{const path=${JSON.stringify(route)},label=${JSON.stringify(labels[route] ?? null)};const link=[...document.querySelectorAll('aside button[aria-label]')].find(e=>e.getAttribute('aria-label')===label);if(link){link.dataset.perfLink='';return '[data-perf-link]'}const a=document.createElement('a');a.href=path;a.dataset.perfProbe='';a.textContent='Navigation probe';a.style='position:fixed;right:2px;bottom:2px;z-index:2147483647';a.onclick=e=>{e.preventDefault();history.pushState({},'',path);dispatchEvent(new PopStateEvent('popstate'))};document.body.append(a);return '[data-perf-probe]'})()`);
      await click(selector);
      await until(`location.pathname===${JSON.stringify(route)} && window.__nav.contentMs!==null`);
      const initial = await evaluate(`({...window.__nav,elapsed:performance.now()-window.__nav.start})`);
      const dataStart = performance.now();
      let quietSince = performance.now();
      while (performance.now() - dataStart < 5000) {
        const active = [...requests.values()].some(r => r.path.startsWith("/api/") && !/chat|notifications|unread-count/.test(r.path));
        if (active) quietSince = performance.now();
        if (performance.now() - quietSince > 200) break;
        await sleep(25);
      }
      const result = await evaluate(`({...window.__nav,dataSettledMs:performance.now()-window.__nav.start})`);
      const newRequests = completed.slice(startIndex);
      results.push({ route, round, ...result, api: newRequests.filter(r => r.path.startsWith("/api/")), chunks: newRequests.filter(r => r.type === "Script" || r.type === "Stylesheet") });
      await evaluate(`document.querySelector('[data-perf-probe]')?.remove();document.querySelector('[data-perf-link]')?.removeAttribute('data-perf-link');window.__navObserver.disconnect()`);
      if (round === 0) {
        const image = await send("Page.captureScreenshot", { format: "jpeg", quality: 65 });
        await writeFile(`${output}/${route.replaceAll("/", "") || "dashboard"}.jpg`, Buffer.from(image.data, "base64"));
      }
    }
  }
  await writeFile(`${output}/timings.json`, JSON.stringify({ context: "Local production assets with real authenticated API proxy; normal network, no throttling; round 0 first visits, rounds 1–2 warm; content is first destination main frame, data settled includes network quiet interval", exceptions, results }, null, 2));
  if (process.env.NAV_PERF_ASSERT === "1") {
    assert.equal(exceptions, 0, "Browser exceptions");
    for (const result of results) {
      for (const metric of ["shellRemovals", "sidebarRemovals", "headerRemovals", "fullScreenLoadingFrames", "paleFrames", "overlayFrames"]) {
        assert.equal(result[metric], 0, `${result.route} round ${result.round}: ${metric}`);
      }
    }
  }
  console.log(JSON.stringify({ exceptions, routes: routes.length, results: results.map(({ route, round, contentMs, dataSettledMs, sidebarRemovals, headerRemovals, fullScreenLoadingFrames }) => ({ route, round, contentMs, dataSettledMs, sidebarRemovals, headerRemovals, fullScreenLoadingFrames })) }));
} finally {
  await evaluate(`fetch('/api/auth/logout',{method:'POST',credentials:'include'})`).catch(() => {});
  browser.kill("SIGTERM");
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
