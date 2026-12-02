// Compiled frontend + real authenticated development record reads.
// Notification fixtures/read acknowledgements exist ONLY in this test browser.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const origin = process.env.NEU_SMOKE_BASE_URL;
assert.ok(origin, "Use the finite production-asset verification proxy");
const output = process.env.NOTIFICATION_NAV_OUTPUT || "generated-artifacts/notification-navigation";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/notification-nav-`);
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-pipe", "--no-proxy-server", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank"],
{ stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let session, buffer = "", sequence = 0, fixture = [], run, ackError = false, syntheticTask = null, denySpeculativeRead = false;
let deniedPrefetchObserved = false;
const pending = new Map(), requests = new Map(), network = [], acknowledgements = [], exceptions = [], results = [];
const timers = new Set();
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error(`Timeout ${method}`)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
async function fulfill(id, body, status = 200) {
  await send("Fetch.fulfillRequest", { requestId: id, responseCode: status,
    responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    body: Buffer.from(JSON.stringify(body)).toString("base64") });
}
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const m = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    const p = m.params;
    if (m.method === "Fetch.requestPaused") {
      const path = new URL(p.request.url).pathname;
      if (path.match(/^\/api\/invoices\/\d+\/detail$/)) {
        const speculative = Object.entries(p.request.headers).some(([k,v])=>k.toLowerCase()==="x-factorflux-record-prefetch"&&v==="1");
        if (denySpeculativeRead && speculative) { deniedPrefetchObserved = true; void fulfill(p.requestId, { message: "Browser-only forbidden prefetch" }, 403); }
        else void send("Fetch.continueRequest", { requestId: p.requestId });
      } else if (syntheticTask && path === `/api/tasks/${syntheticTask.id}`) {
        void fulfill(p.requestId, syntheticTask);
      } else if (p.request.method === "GET") {
        void fulfill(p.requestId, path.endsWith("unread-count") ? { count: fixture.length } : { notifications: fixture });
      } else {
        const item = { path, startedAt: Date.now(), run, status: ackError ? 403 : 200 };
        acknowledgements.push(item);
        const timer = setTimeout(() => { timers.delete(timer); item.finishedAt = Date.now(); void fulfill(p.requestId, { success: !ackError }, item.status).catch(() => {}); }, 1800);
        timers.add(timer);
      }
    }
    if (m.method === "Network.requestWillBeSent" && /\/api\//.test(p.request.url)) {
      requests.set(p.requestId, { path: new URL(p.request.url).pathname, startedAt: Date.now(), start: p.timestamp, run });
    }
    if (m.method === "Network.loadingFinished" && requests.has(p.requestId)) {
      network.push({ ...requests.get(p.requestId), ms: (p.timestamp - requests.get(p.requestId).start) * 1000 });
      requests.delete(p.requestId);
    }
    if (m.method === "Runtime.exceptionThrown") exceptions.push(p.exceptionDetails.text);
    const waiter = pending.get(m.id);
    if (waiter) { clearTimeout(waiter.timer); pending.delete(m.id); m.error ? waiter.reject(Error(m.error.message)) : waiter.resolve(m.result); }
  }
});
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 400; i++) { if (await evaluate(expression)) return; await sleep(30); }
  throw Error(`Not ready: ${expression}`);
}
async function point(selector, type = "click") {
  const r = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e?.scrollIntoView({block:'center'});const r=e?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  assert.ok(r, selector);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...r });
  if (type === "hover") return;
  for (const t of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type: t, ...r, button: "left", clickCount: 1 });
}
try {
  const t = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true }, false)).sessionId;
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/login" });
  await until("!!document.querySelector('#ff-login-email')");
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    assert.ok(value, "Normal test credentials must be configured");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value });
  }
  await point(".ff-login-submit");
  await until("!!document.querySelector('[data-testid=\"action-grid\"]')");
  const records = await evaluate(`Promise.all(['/api/invoices?all=true','/api/tasks?all=true'].map(p=>fetch(p,{credentials:'include'}).then(r=>{if(!r.ok)throw Error('Fixture record read failed');return r.json()}).then(d=>Array.isArray(d)?d:d.invoices??d.tasks??d.items??d.data??[])))`);
  const invoiceId = records[0][0]?.id, taskId = records[1][0]?.id ?? 990900;
  console.log("Existing record counts", records.map(rows => rows.length));
  const userId = await evaluate("JSON.parse(localStorage.getItem('userData') || '{}').id");
  assert.ok(invoiceId, "An existing read-only invoice record is required");
  if (!records[1].length) syntheticTask = { id: taskId, title: "Browser-only task navigation fixture",
    type: "general", priority: "normal", status: "pending", progress: 0, assignedTo: userId, createdBy: userId };
  const cases = [
    ["invoice", "invoice", invoiceId, `/invoices/${invoiceId}`, null],
    ["funding", "invoice", invoiceId, "/payouts", null],
    ["chargeback", "invoice", invoiceId, `/invoices/${invoiceId}`, null],
    ["aging", "invoice", invoiceId, "/follow-up", null],
    ["held", "invoice", invoiceId, "/held", null],
    ["task", "task", taskId, null, null],
    ["request-info", "invoice", invoiceId, `/invoices/${invoiceId}`, JSON.stringify({ trigger: "admin_request_info", emailBody: "Browser-only information request" })],
  ];
  fixture = cases.map(([name, entityType, entityId, actionUrl, metadata], i) => ({
    id: 990000 + i, userId, title: `NAVTEST ${name}`, message: "Browser-only navigation regression fixture",
    entityType, entityId, actionUrl, metadata, read: false, type: "info", createdAt: new Date().toISOString(),
  }));
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/internal/notifications*" },
    { urlPattern: `*/api/invoices/${invoiceId}/detail` },
    ...(syntheticTask ? [{ urlPattern: `*/api/tasks/${taskId}` }] : [])] });
  // The panel's polling refreshes the browser-only fixture; no notification DB writes.
  await sleep(3300);
  for (let i = 0; i < cases.length; i++) {
    run = cases[i][0]; ackError = run === "chargeback";
    await evaluate(`history.pushState({},'', '/');dispatchEvent(new PopStateEvent('popstate'))`);
    await until("!!document.querySelector('[data-testid=\"action-grid\"]')");
    if (await evaluate("!!document.querySelector('[role=\"menu\"]')")) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      await until("!document.querySelector('[role=\"menu\"]')");
    }
    const bell = await evaluate(`(()=>{const e=[...document.querySelectorAll('header button')].find(e=>e.querySelector('.lucide-bell'));e?.setAttribute('data-nav-bell','');return !!e})()`);
    assert.ok(bell);
    await point("[data-nav-bell]");
    const selector = `[data-notification-id="${fixture[i].id}"]`;
    await until(`(()=>{const e=[...document.querySelectorAll('[role="menu"] button')].find(e=>e.textContent.includes(${JSON.stringify(fixture[i].title)}));e?.setAttribute('data-notification-id',${JSON.stringify(String(fixture[i].id))});return !!e})()`);
    const firstRequest = network.length;
    // Hover/focus intent is measured separately from click-to-paint.
    if (i % 2) await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    else await point(selector, "hover");
    await sleep(550); // Test-only opportunity for intentional prefetch.
    if (i === 0) {
      const panel = await send("Page.captureScreenshot", { format: "jpeg", quality: 75 });
      await writeFile(`${output}/notification-panel.jpg`, Buffer.from(panel.data, "base64"));
      if (process.env.NOTIFICATION_PANEL_ONLY === "1") break;
    }
    const preClick = await evaluate("performance.now()");
    await evaluate(`(()=>{
      const shell=document.querySelector('[data-staff-frame]'),header=document.querySelector('header'),rail=document.querySelector('aside');
      window.__notificationMeasure={samples:[],start:0,closedCommitMs:null};
      const observer=new MutationObserver(()=>{const s=window.__notificationMeasure;if(s.start&&!document.querySelector('[role="menu"]')&&s.closedCommitMs===null)s.closedCommitMs=performance.now()-s.start});
      observer.observe(document.body,{childList:true,subtree:true});
      document.querySelector(${JSON.stringify(selector)}).addEventListener('click',()=>{window.__notificationMeasure.start=performance.now()},{once:true,capture:true});
      function sample(){const s=window.__notificationMeasure;if(!s.start){requestAnimationFrame(sample);return}const main=[...document.querySelectorAll('main')].find(e=>e.getBoundingClientRect().width>0);s.samples.push({ms:performance.now()-s.start,url:location.pathname,closed:!document.querySelector('[role="menu"]'),shell:shell?.isConnected,header:header?.isConnected,rail:rail?.isConnected,loading:!!document.querySelector('[data-route-loading],[data-navigation-pending]'),background:main?getComputedStyle(main).backgroundColor:null,heading:main?.querySelector('h1,h2')?.textContent});if(performance.now()-s.start<2200)requestAnimationFrame(sample);else observer.disconnect()}requestAnimationFrame(sample)
    })()`);
    if (i % 2 && process.env.NOTIFICATION_NAV_ASSERT === "1") {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    } else await point(selector);
    await sleep(2300);
    const metrics = await evaluate("window.__notificationMeasure");
    const expected = cases[i][1] === "task" ? `/tasks/${taskId}` : `/invoices/${invoiceId}`;
    const firstDestination = metrics.samples.find(s => s.url === expected);
    const closed = metrics.samples.find(s => s.closed);
    const screenshot = await send("Page.captureScreenshot", { format: "jpeg", quality: 75 });
    await writeFile(`${output}/${run}.jpg`, Buffer.from(screenshot.data, "base64"));
    const item = { name: run, expected, preClick, firstDestinationMs: firstDestination?.ms ?? null,
      panelClosedMs: closed?.ms ?? null, panelClosedCommitMs: metrics.closedCommitMs, metrics, network: network.slice(firstRequest) };
    results.push(item);
    console.log(run, JSON.stringify({ destinationMs: item.firstDestinationMs, closedMs: item.panelClosedMs,
      actual: metrics.samples.at(-1)?.url, analytics: item.network.filter(r=>r.path.endsWith("/stats")).map(r=>r.path) }));
    if (process.env.NOTIFICATION_NAV_ASSERT === "1") {
      assert.ok(firstDestination, `${run}: must deep-link to its actual record`);
      assert.ok(closed && metrics.closedCommitMs < 100, `${run}: dismiss the panel synchronously, not after an exit animation`);
      if (i > 0) assert.ok(firstDestination.ms < 200, `${run}: warm route should paint under 200ms in this controlled run`);
      assert.ok(metrics.samples.every(s=>s.shell&&s.header&&s.rail&&!s.loading), `${run}: retain shell without loading overlay`);
      assert.equal(item.network.filter(r=>r.path.endsWith("/stats")).length, 0, `${run}: no portfolio analytics`);
    }
    if (process.env.NOTIFICATION_NAV_ASSERT === "1") {
      assert.equal(await evaluate(`location.pathname===${JSON.stringify(expected)}&&!document.body.innerText.includes('Access Denied')`), true,
        `${run}: late acknowledgement failure must not replace the authorized destination`);
    }
  }
  if (process.env.NOTIFICATION_NAV_ASSERT === "1") {
    await evaluate(`history.pushState({},'', '/');dispatchEvent(new PopStateEvent('popstate'))`);
    await until("!!document.querySelector('[data-testid=\"action-grid\"]')");
    // Let the five-second record freshness window expire before the denial probe.
    await sleep(5500);
    denySpeculativeRead = true;
    await point("[data-nav-bell]");
    await until(`!!document.querySelector('[data-notification-id="${fixture[0].id}"]')`);
    await point(`[data-notification-id="${fixture[0].id}"]`, "hover");
    await sleep(600);
    assert.ok(deniedPrefetchObserved, "Exercise an actual denied speculative request");
    assert.equal(await evaluate(`location.pathname==='/'&&!!document.querySelector('[data-testid="action-grid"]')&&!document.body.innerText.includes('Access Denied')`), true,
      "Forbidden hover speculation must not deny the current unrelated dashboard");
    await point(`[aria-label="Read full notification: ${fixture[0].title}"]`);
    await until(`!!document.querySelector('[role="dialog"]')&&document.querySelector('[role="dialog"]').textContent.includes('Browser-only navigation regression fixture')`);
    assert.equal(await evaluate("location.pathname"), "/", "Full message remains separately readable without navigating");
  }
  assert.deepEqual(exceptions, []);
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify({ context: "Compiled frontend; real development invoice reads; browser-only notifications and delayed/failed read acknowledgements", syntheticTaskUsed: !!syntheticTask, deniedPrefetchObserved, results, acknowledgements, exceptions }, null, 2));
  for (const timer of timers) clearTimeout(timer);
  browser.kill("SIGTERM");
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
