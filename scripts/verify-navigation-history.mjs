// Real authenticated, read-only production-bundle history/navigation recording.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const origin = process.env.NEU_SMOKE_BASE_URL;
assert.ok(origin, "Run through verify-production-performance.ts");
const output = process.env.NAV_HISTORY_OUTPUT || "generated-artifacts/navigation-history/current";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/navigation-history-`);
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  "--no-proxy-server", "--no-first-run", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let buffer = "", sequence = 0, session, recording, traceComplete, exceptions = [];
const pending = new Map(), images = [], requests = new Map(), network = [], journeys = [];
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let boundary;
  while ((boundary = buffer.indexOf("\0")) !== -1) {
    const message = JSON.parse(buffer.slice(0, boundary)); buffer = buffer.slice(boundary + 1);
    const p = message.params;
    if (message.method === "Page.screencastFrame") {
      void send("Page.screencastFrameAck", { sessionId: p.sessionId });
      if (recording) {
        const name = `${recording.label}-${String(recording.frames++).padStart(3, "0")}.jpg`;
        images.push(writeFile(`${output}/${name}`, Buffer.from(p.data, "base64")));
        recording.screenshots.push({ file: name, timestamp: p.metadata.timestamp });
      }
    }
    if (message.method === "Tracing.tracingComplete") traceComplete?.(p);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(p.exceptionDetails.text);
    if (message.method === "Network.requestWillBeSent" && p.request.url.startsWith(origin)) {
      requests.set(p.requestId, { path: new URL(p.request.url).pathname, type: p.type, start: p.timestamp });
    }
    if (message.method === "Network.responseReceived" && requests.has(p.requestId)) {
      Object.assign(requests.get(p.requestId), { status: p.response.status, cached: p.response.fromDiskCache });
    }
    if (message.method === "Network.loadingFinished" && requests.has(p.requestId)) {
      const request = requests.get(p.requestId);
      network.push({ ...request, ms: (p.timestamp - request.start) * 1000, bytes: p.encodedDataLength });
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
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 350; i++) { if (await evaluate(expression)) return; await sleep(50); }
  throw new Error(`Not ready: ${expression}`);
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center',behavior:'instant'})`);
  const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  assert.ok(point, `Missing control ${selector}`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, ...point, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
  }
}
async function sidebar(label) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 20, y: 250 });
  await sleep(250); // Test-only: measure pointer bounds after existing hover expansion.
  const found = await evaluate(`(()=>{const e=[...document.querySelectorAll('aside button[aria-label]')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)});e?.setAttribute('data-history-target','');return !!e})()`);
  assert.ok(found, `Sidebar ${label}`);
  await click("[data-history-target]");
  await evaluate(`document.querySelector('[data-history-target]')?.removeAttribute('data-history-target')`);
}
async function record(label, action, expected) {
  label = label.replace(/[^a-z0-9_-]/gi, "-");
  const destination = new URL(expected, origin);
  const item = { label, expected, frames: 0, screenshots: [] }, startNetwork = network.length;
  recording = item;
  await evaluate(`(()=>{
    const shell=document.querySelector('[data-staff-frame]'),rail=document.querySelector('aside'),header=document.querySelector('header');
    let start=0;const samples=[],removals={shell:0,rail:0,header:0};
    const begin=()=>{if(!start){start=performance.now();performance.mark(${JSON.stringify(label + "-start")})}};
    document.addEventListener('click',begin,{once:true,capture:true});window.addEventListener('popstate',begin,{once:true,capture:true});
    window.addEventListener('pushState',begin,{once:true,capture:true});
    const observer=new MutationObserver(records=>{for(const r of records)for(const n of r.removedNodes)if(n.nodeType===1)for(const [k,e] of Object.entries({shell,rail,header}))if(e&&(n===e||n.contains(e)))removals[k]++});
    observer.observe(document.body,{childList:true,subtree:true});
    window.__historyRun={samples,removals,observer,done:false};
    function sample(){
      if(!start){requestAnimationFrame(sample);return}
      const run=window.__historyRun, elapsed=performance.now()-start;
      const main=[...document.querySelectorAll('main')].find(e=>e.getBoundingClientRect().width>0)??document.querySelector('[data-route-viewport]'), r=main?.getBoundingClientRect();
      const paint=[];
      if(r)for(const [a,b]of [[.05,.06],[.35,.12],[.65,.35],[.45,.65]]){
        let e=document.elementFromPoint(r.left+r.width*a,Math.min(innerHeight-1,r.top+r.height*b));
        while(e&&e!==document.body){const c=getComputedStyle(e).backgroundColor,rgba=c.match(/[\\d.]+/g)?.map(Number);if(rgba?.length>=3&&(rgba.length<4||rgba[3]>.8)){paint.push({tag:e.tagName,class:e.className?.baseVal??e.className,color:c});break}e=e.parentElement}
      }
      if(main)for(const e of [...main.querySelectorAll('section,article,[data-ff-surface],.ff-card,[class*="bg-white"],[class*="bg-[#e0e0e0]"]')].slice(0,60)){
        const b=e.getBoundingClientRect();if(b.width*b.height<3000||b.bottom<0||b.top>innerHeight)continue;
        const c=getComputedStyle(e).backgroundColor,v=c.match(/[\\d.]+/g)?.map(Number);
        if(v?.length>=3&&(v.length<4||v[3]>.8))paint.push({tag:e.tagName,class:e.className,color:c});
      }
      samples.push({ms:+elapsed.toFixed(1),url:location.pathname+location.search,theme:document.documentElement.dataset.theme,
        heading:main?.querySelector('h1,h2')?.textContent,mainClass:main?.className,mainColor:main?getComputedStyle(main).backgroundColor:null,
        shellConnected:shell?.isConnected,railConnected:rail?.isConnected,headerConnected:header?.isConnected,
        loading:!!document.querySelector('[data-route-loading],.ff-startup-splash,[data-navigation-pending]'),paint});
      if(elapsed<1600)requestAnimationFrame(sample);else{run.done=true;observer.disconnect();document.removeEventListener('click',begin,true);window.removeEventListener('popstate',begin,true);window.removeEventListener('pushState',begin,true)}
    }requestAnimationFrame(sample);
  })()`);
  await action();
  await until(`location.pathname===${JSON.stringify(destination.pathname)} && location.search===${JSON.stringify(destination.search)} && window.__historyRun.done`);
  item.metrics = await evaluate(`(()=>{const {samples,removals}=window.__historyRun;return {samples,removals}})()`);
  item.firstDestinationMs = item.metrics.samples.find(s => s.url === destination.pathname + destination.search && s.heading && !s.loading)?.ms ?? null;
  item.network = network.slice(startNetwork);
  recording = undefined;
  journeys.push(item);
  await writeFile(`${output}/report.partial.json`, JSON.stringify({ journeys }, null, 2));
  console.log(label, JSON.stringify({ screenshots: item.frames, removals: item.metrics.removals,
    headings: [...new Set(item.metrics.samples.map(s => s.heading))],
    mainColors: [...new Set(item.metrics.samples.map(s => s.mainColor))],
    loadingFrames: item.metrics.samples.filter(s => s.loading).length,
    paleFrames: item.metrics.samples.filter(s => s.paint.some(p => p.color.match(/[\d.]+/g)?.slice(0,3).every(c => +c > 175))).length }));
}
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/login" });
  await until(`!!document.querySelector('#ff-login-email')`);
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    assert.ok(value, "Configured normal test account required");
    await click(selector); await send("Input.insertText", { text: value });
  }
  await click(".ff-login-submit");
  await until(`location.pathname==='/' && !!document.querySelector('[data-testid="action-grid"]')`);
  await sleep(900);
  await send("Page.startScreencast", { format: "jpeg", quality: 68, maxWidth: 1440, maxHeight: 1000, everyNthFrame: 1 });
  await send("Tracing.start", { categories: "devtools.timeline,blink.user_timing,loading,disabled-by-default-devtools.screenshot", transferMode: "ReturnAsStream" }, false);
  await record("01-invoices", () => sidebar("Invoices"), "/invoices");
  await until(`!!document.querySelector('button[title="View Full Detail"]')`);
  const invoiceHref = await evaluate(`(()=>{const href=document.querySelector('button[title="View Full Detail"]')?.closest('tr')?.querySelector('a[href*="/api/invoices/"]')?.getAttribute('href');return href?.match(/\\/api(\\/invoices\\/\\d+)\\//)?.[1]})()`);
  if (invoiceHref) {
    await record("02-invoice-detail", () => click('button[title="View Full Detail"]'), invoiceHref);
    await record("03-internal-invoice-back", async () => {
      const found = await evaluate(`(()=>{const e=[...document.querySelectorAll('a,button')].find(e=>e.textContent.includes('Back to Invoices'));e?.setAttribute('data-internal-back','');return !!e})()`);
      assert.ok(found); await click("[data-internal-back]");
    }, "/invoices");
  }
  await record("04-admin", () => sidebar("Admin"), "/admin");
  await record("05-browser-back", () => evaluate("history.back()"), "/invoices");
  await record("06-browser-forward", () => evaluate("history.forward()"), "/admin");
  await record("07-carriers", () => sidebar("Carriers"), "/clients");
  await record("08-carriers-back", () => evaluate("history.back()"), "/admin");
  await record("09-dashboard", () => sidebar("Agent Dashboard"), "/");
  await record("10-dashboard-back", () => evaluate("history.back()"), "/admin");
  await record("11-dashboard-forward", () => evaluate("history.forward()"), "/");
  if (process.env.NAV_HISTORY_EXTENDED === "1") {
    let index = 12;
    for (const [label, path] of [
      ["Documents", "/documents"], ["Tasks", "/tasks"], ["Expenses", "/expenses"], ["Reports", "/reports"],
      ["Factoring", "/factoring"], ["Payments", "/payouts"], ["Fuel Advance", "/fuel-advance"],
      ["Brokers", "/brokers"], ["Logs", "/audit-log"], ["Pay Statements", "/payroll"], ["Team Chat", "/chat"],
    ]) {
      const prefix = String(index++).padStart(2, "0");
      await record(`${prefix}-${label.replaceAll(" ", "-")}`, () => sidebar(label), path);
      await record(`${prefix}-back-dashboard`, () => evaluate("history.back()"), "/");
    }
  }
  if (process.env.NAV_HISTORY_ALL === "1") {
    const known = new Set(journeys.map(j => j.expected));
    const links = await evaluate(`Array.from(document.querySelectorAll('aside button[data-nav-href]')).map(e=>({label:e.getAttribute('aria-label'),href:e.getAttribute('data-nav-href')}))`);
    let index = 40;
    for (const { label, href } of links) {
      if (!label || !href || known.has(href) || href.startsWith("/api/")) continue;
      known.add(href);
      await record(`${index++}-all-${label.replaceAll(" ", "-")}`, () => sidebar(label), href);
      await record(`${index++}-return-dashboard`, () => sidebar("Agent Dashboard"), "/");
    }
  }
  if (process.env.NAV_HISTORY_REGISTERED === "1") {
    const source = await readFile("client/src/App.tsx", "utf8");
    const known = new Set(journeys.map(j => j.expected.split(/[?#]/)[0]));
    const aliases = { "/email-log": "/client-email?tab=log", "/tickets": "/it-support", "/landing": "/" };
    let index = 90;
    for (const [, href] of source.matchAll(/<Route path="([^"]+)"/g)) {
      if (known.has(href) || href.includes(":") || href === "*" || /^\/(?:portal|login|neu-preview)(?:\/|$)/.test(href)) continue;
      known.add(href);
      // Exercise real history updates for registered pages without a sidebar
      // item. No test-only link or bypass is inserted into the application.
      await record(`${index++}-entry-${href.slice(1)}`, () => evaluate(`history.pushState(null,'',${JSON.stringify(href)})`), aliases[href] ?? href);
      await record(`${index++}-entry-back`, () => evaluate("history.back()"), "/");
    }
  }
  await send("Page.stopScreencast");
  const completed = new Promise(resolve => { traceComplete = resolve; });
  await send("Tracing.end", {}, false);
  const { stream } = await completed;
  let trace = "";
  while (true) { const chunk = await send("IO.read", { handle: stream }, false); trace += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString() : chunk.data; if (chunk.eof) break; }
  await send("IO.close", { handle: stream }, false);
  await writeFile(`${output}/trace.json`, trace);
  await Promise.all(images);
  await writeFile(`${output}/report.json`, JSON.stringify({
    context: process.env.VERIFY_PUBLISHED_ASSET_ORIGIN
      ? "Exact published public frontend assets, development authentication/APIs; not a live production session"
      : "Local compiled production bundle, real authenticated development data, screencast plus performance trace; no API mocks",
    exceptions, journeys }, null, 2));
  if (process.env.NAV_HISTORY_ASSERT === "1") for (const journey of journeys) {
    assert.deepEqual(journey.metrics.removals, { shell: 0, rail: 0, header: 0 }, `${journey.label}: shell remount`);
    assert.ok(journey.metrics.samples.every(s => !s.loading), `${journey.label}: route fallback frame`);
    assert.ok(journey.metrics.samples.every(s => !s.paint.some(p => p.color.match(/[\d.]+/g)?.slice(0,3).every(c => +c > 175))), `${journey.label}: pale legacy frame`);
  }
} finally {
  await Promise.all(images);
  browser.kill();
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
