// Compiled-output, read-only real-record journeys. Tracks document replacement
// as well as SPA updates, so a hard reload cannot silently reset the recorder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const origin = process.env.NEU_SMOKE_BASE_URL;
assert.ok(origin, "Run through verify-production-performance.ts");
const output = process.env.RECORD_NAV_OUTPUT || "generated-artifacts/system-navigation/records";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/record-navigation-`);
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-pipe", "--no-proxy-server", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank"],
{ stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let session, sequence = 0, buffer = "", recording, traceDone, brokerFixture;
const pending = new Map(), journeys = [], images = [], requests = new Map();
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error(method)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const m = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1); const p = m.params;
    if (m.method === "Fetch.requestPaused") {
      const path = new URL(p.request.url).pathname;
      let body;
      if (brokerFixture && path === "/api/invoices") body = [brokerFixture];
      else if (brokerFixture && path === "/api/brokers/990901") body = { id: 990901, name: "Browser-only navigation fixture", status: "active" };
      if (body) void send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
      else void send("Fetch.continueRequest", { requestId: p.requestId });
    }
    if (m.method === "Runtime.bindingCalled" && p.name === "routeAudit" && recording) recording.samples.push(JSON.parse(p.payload));
    if (m.method === "Page.frameNavigated" && !p.frame.parentId && recording) recording.documents.push(p.frame.url);
    if (m.method === "Runtime.exceptionThrown" && recording) recording.exceptions.push(p.exceptionDetails.text);
    if (m.method === "Network.requestWillBeSent" && recording) requests.set(p.requestId, {
      owner: recording, url: p.request.url, type: p.type, start: p.timestamp,
    });
    if (m.method === "Network.loadingFinished" && requests.has(p.requestId)) {
      const { owner, ...r } = requests.get(p.requestId); requests.delete(p.requestId);
      owner.network.push({ ...r, ms: 1000 * (p.timestamp - r.start), bytes: p.encodedDataLength });
    }
    if (m.method === "Page.screencastFrame") {
      void send("Page.screencastFrameAck", { sessionId: p.sessionId });
      if (recording) {
        const file = `${recording.label}-${String(recording.frames.length).padStart(3, "0")}.jpg`;
        recording.frames.push({ file, timestamp: p.metadata.timestamp });
        images.push(writeFile(`${output}/${file}`, Buffer.from(p.data, "base64")));
      }
    }
    if (m.method === "Tracing.tracingComplete") traceDone?.(p);
    const waiter = pending.get(m.id);
    if (waiter) { clearTimeout(waiter.timer); pending.delete(m.id); m.error ? waiter.reject(Error(m.error.message)) : waiter.resolve(m.result); }
  }
});
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
  return result.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 500; i++) {
    try { if (await evaluate(expression)) return; } catch { /* A real hard reload replaces this execution context. */ }
    await sleep(30);
  }
  throw Error(`Not ready: ${expression}`);
}
async function click(selector, hover = false) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center',behavior:'instant'})`);
  const r = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  assert.ok(r, selector);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...r });
  if (hover) { await sleep(500); return; } // Test-only intent opportunity.
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, ...r, button: "left", clickCount: 1 });
}
const probe = `(()=>{
  const doc=String(performance.timeOrigin);let shell,rail,header;const ids=new WeakMap();let sequence=0;
  const id=e=>{if(!e)return null;if(!ids.has(e))ids.set(e,doc+':'+(++sequence));return ids.get(e)};
  function frame(){
    shell=document.querySelector('[data-staff-frame]');rail=document.querySelector('aside');header=document.querySelector('header');
    const main=[...document.querySelectorAll('main')].find(e=>e.getBoundingClientRect().width>0);
    const pale=main?[...main.querySelectorAll('section,article,.ff-card,[class*="bg-white"],[class*="bg-[#e0e0e0]"]')].filter(e=>{
      const r=e.getBoundingClientRect(),v=getComputedStyle(e).backgroundColor.match(/[\\\\d.]+/g)?.map(Number);
      return r.width*r.height>6000&&r.bottom>0&&r.top<innerHeight&&v?.slice(0,3).every(n=>n>175)&&(v.length<4||v[3]>.8);
    }).map(e=>({tag:e.tagName,class:e.className,color:getComputedStyle(e).backgroundColor})).slice(0,5):[];
    window.routeAudit(JSON.stringify({at:Date.now(),path:location.pathname,doc,shell:id(shell),rail:id(rail),header:id(header),
      heading:main?.querySelector('h1,h2')?.textContent,main:main?getComputedStyle(main).backgroundColor:null,
      splash:!!document.querySelector('.ff-startup-splash'),fallback:!!document.querySelector('[data-route-loading],[data-navigation-pending]'),pale}));
    requestAnimationFrame(frame);
  }requestAnimationFrame(frame);
})()`;
async function record(label, action, path) {
  const item = { label, path, started: Date.now(), samples: [], frames: [], documents: [], exceptions: [], network: [] };
  recording = item;
  await action();
  await until(`location.pathname===${JSON.stringify(path)} && !!document.querySelector('[data-staff-frame]') && !document.querySelector('[data-route-loading],.ff-startup-splash')`);
  await sleep(1700);
  recording = undefined;
  item.firstDestinationMs = item.samples.find(s => s.path === path && s.heading && s.shell && !s.splash && !s.fallback)?.at - item.started;
  item.splashFrames = item.samples.filter(s => s.splash).length;
  item.fallbackFrames = item.samples.filter(s => s.fallback).length;
  item.paleFrames = item.samples.filter(s => s.pale.length).length;
  item.shellIdentities = [...new Set(item.samples.map(s => s.shell).filter(Boolean))];
  journeys.push(item);
  console.log(label, JSON.stringify({ firstDestinationMs: item.firstDestinationMs, documents: item.documents.length,
    splashFrames: item.splashFrames, fallbackFrames: item.fallbackFrames, paleFrames: item.paleFrames,
    shellIdentities: item.shellIdentities.length }));
}
try {
  const t = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true }, false)).sessionId;
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Runtime.addBinding", { name: "routeAudit" });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: probe });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/login" });
  await until("!!document.querySelector('#ff-login-email')");
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    assert.ok(value, "Configured normal test account required");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value });
  }
  await click(".ff-login-submit");
  await until("!!document.querySelector('[data-testid=\"action-grid\"]')");
  const inventory = await evaluate(`fetch('/api/invoices?all=true',{credentials:'include'}).then(r=>r.json()).then(d=>{const rows=Array.isArray(d)?d:d.invoices??d.items??d.data??[];return {count:rows.length,first:rows[0],invoice:rows.find(i=>i.brokerId)}})`);
  assert.ok(inventory.first, "An existing readable invoice is required");
  // This database currently has invoices but no broker-linked invoices. Only
  // in that case, give the production broker component a clearly fictional,
  // browser-local association. Invoice detail still uses the real API. Never
  // write fixtures into staff records or silently call this production data.
  const invoice = inventory.invoice ?? { ...inventory.first, brokerId: 990901 };
  if (!inventory.invoice) {
    brokerFixture = invoice;
    await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/invoices?*" }, { urlPattern: "*/api/brokers/990901*" }] });
  }
  // Setup may load a document. The actual recorded link is rendered by the
  // application's broker Invoices tab, never injected by this harness.
  await send("Page.navigate", { url: origin + `/brokers/${invoice.brokerId}` });
  await until("!!document.querySelector('[data-staff-frame]') && [...document.querySelectorAll('[role=tab]')].some(e=>e.textContent.trim().startsWith('Invoices'))");
  async function invoiceTab() {
    // Acquire pointer bounds after the independent summary finishes settling;
    // this is setup, not a delay added to the measured application navigation.
    await until(`!document.querySelector('[aria-label="Loading broker financial summary"]')`);
    await evaluate(`(()=>{const e=[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent.trim().startsWith('Invoices'));e?.setAttribute('data-record-invoice-tab','')})()`);
    await click("[data-record-invoice-tab]");
    await until(`!!document.querySelector('a[href="/invoices/${invoice.id}"]')`);
  }
  await invoiceTab();
  await send("Page.startScreencast", { format: "jpeg", quality: 65, maxWidth: 1440, maxHeight: 1000, everyNthFrame: 1 });
  await send("Tracing.start", { categories: "devtools.timeline,blink.user_timing,loading", transferMode: "ReturnAsStream" }, false);
  await record("01-broker-invoice", () => click(`a[href="/invoices/${invoice.id}"]`), `/invoices/${invoice.id}`);
  await record("02-browser-back", () => evaluate("history.back()"), `/brokers/${invoice.brokerId}`);
  await invoiceTab();
  await click(`a[href="/invoices/${invoice.id}"]`, true);
  await record("03-warm-broker-invoice", () => click(`a[href="/invoices/${invoice.id}"]`), `/invoices/${invoice.id}`);
  await record("04-invoice-internal-back", async () => {
    await evaluate(`(()=>{const e=[...document.querySelectorAll('a,button')].find(e=>e.textContent.includes('Back to Invoices'));e?.setAttribute('data-record-back','')})()`);
    await click("[data-record-back]");
  }, "/invoices");
  await record("05-browser-back-record", () => evaluate("history.back()"), `/invoices/${invoice.id}`);
  await record("06-browser-forward", () => evaluate("history.forward()"), "/invoices");
  if (process.env.RECORD_NAV_NESTED === "1") {
    let index = 7;
    for (const [endpoint, prefix] of [
      ["/api/clients?all=true", "/clients"], ["/api/brokers?all=true", "/brokers"],
      ["/api/tasks?all=true", "/tasks"], ["/api/payouts", "/payouts"],
      ["/api/loads", "/loads"], ["/api/fuel-advances", "/fuel-advance"],
    ]) {
      const records = await evaluate(`fetch(${JSON.stringify(endpoint)},{credentials:'include'}).then(async r=>{
        const d=await r.json();const rows=Array.isArray(d)?d:d.data??d.items??d.tasks??d.payouts??d.loads??d.advances??[];
        return {status:r.status,id:rows[0]?.id??null}})`);
      const path = `${prefix}/${records.id ?? 2147483001}`;
      await record(`${index++}-nested-${prefix.slice(1)}`, () => evaluate(`history.pushState(null,'',${JSON.stringify(path)})`), path);
      journeys.at(-1).coverage = records.id ? "Existing authorized record" : `Missing-record guard; listing status ${records.status}`;
      // History-entry timing can include source content while code prepares.
      // Do not present it as a measured destination-render latency.
      journeys.at(-1).firstDestinationMs = null;
      await record(`${index++}-nested-back`, () => evaluate("history.back()"), "/invoices");
    }
    await record("19-carrier-directory", () => evaluate("history.pushState(null,'','/clients')"), "/clients");
    await record("20-create-carrier-button", () => click('button[data-nav-href="/carriers/new"]'), "/carriers/new");
    await record("21-create-carrier-back", () => evaluate("history.back()"), "/clients");
    const editHref = await evaluate(`document.querySelector('button[data-nav-href^="/carriers/"][data-nav-href$="/edit"]')?.getAttribute('data-nav-href')`);
    if (editHref) {
      await record("22-edit-carrier-button", () => click(`button[data-nav-href="${editHref}"]`), editHref);
      await record("23-edit-carrier-back", () => evaluate("history.back()"), "/clients");
    }
    await record("24-download-entry", () => evaluate("history.pushState(null,'','/download')"), "/download");
    await record("25-download-back-button", () => click('button[data-nav-href="/"]'), "/");
    const payout = journeys.find(j => j.label.endsWith("-nested-payouts") && j.coverage === "Existing authorized record");
    if (payout) {
      await record("26-payout-related-entry", () => evaluate(`history.pushState(null,'',${JSON.stringify(payout.path)})`), payout.path);
      const linked = await evaluate(`document.querySelector('a[href^="/clients/"],a[href^="/brokers/"],a[href^="/invoices/"]')?.getAttribute('href')`);
      if (linked) {
        await record("27-payout-related-link", () => click(`a[href="${linked}"]`), linked);
        await record("28-payout-related-back", () => evaluate("history.back()"), payout.path);
      }
    }
  }
  await send("Page.stopScreencast");
  const done = new Promise(resolve => { traceDone = resolve; });
  await send("Tracing.end", {}, false);
  const { stream } = await done; let trace = "";
  while (true) { const part = await send("IO.read", { handle: stream }, false); trace += part.base64Encoded ? Buffer.from(part.data, "base64").toString() : part.data; if (part.eof) break; }
  await send("IO.close", { handle: stream }, false);
  await writeFile(`${output}/trace.json`, trace);
  if (process.env.RECORD_NAV_ASSERT === "1") for (const j of journeys) {
    assert.equal(j.documents.length, 0, `${j.label}: full document navigation`);
    assert.equal(j.shellIdentities.length, 1, `${j.label}: shell replacement`);
    assert.equal(j.splashFrames + j.fallbackFrames + j.paleFrames, 0, `${j.label}: loading/legacy frame`);
    assert.deepEqual(j.exceptions, []);
    assert.ok(!j.network.some(r => /\/api\/[^?]+\/stats/.test(r.url) && j.path.startsWith("/invoices/")), `${j.label}: unrelated record analytics`);
  }
  if (process.env.RECORD_NAV_ASSERT === "1") {
    const warm = journeys.find(j => j.label === "03-warm-broker-invoice");
    for (const endpoint of ["document-status", "available-transitions", "timeline"]) {
      assert.ok(warm.network.filter(n => new URL(n.url).pathname === `/api/invoices/${invoice.id}/${endpoint}`).length <= 1, `Redundant warm ${endpoint} reads`);
    }
  }
} finally {
  try {
    const last = await send("Page.captureScreenshot", { format: "jpeg", quality: 65 });
    await writeFile(`${output}/last-state.jpg`, Buffer.from(last.data, "base64"));
  } catch { /* Keep the original test failure if the browser already exited. */ }
  await Promise.all(images);
  await writeFile(`${output}/report.json`, JSON.stringify({ context: "Compiled output; real authenticated development invoice detail; no writes",
    brokerAssociationFixture: !!brokerFixture, journeys }, null, 2));
  browser.kill("SIGTERM");
  await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
