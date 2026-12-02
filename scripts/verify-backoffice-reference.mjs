// Read-only staff UI verification with normal sign-in and actual API responses.
// Credentials are consumed from the environment, never persisted or logged.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { StringDecoder } from "node:string_decoder";

const host = process.env.REPLIT_DEV_DOMAIN;
const origin = process.env.BACKOFFICE_VERIFY_URL || `http://${host}:5000`;
const output = process.env.BACKOFFICE_VERIFY_OUTPUT || "generated-artifacts/backoffice-reference";
assert.ok(process.env.DEV_ADMIN_EMAIL && process.env.DEV_ADMIN_PASSWORD, "Development test credentials unavailable");
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/backoffice-reference-`);
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  "--no-proxy-server", "--no-first-run", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let sequence = 0, session, buffer = "";
const pending = new Map();
const decoder = new StringDecoder("utf8");
let uncaught = 0;
browser.stdio[4].on("data", chunk => {
  buffer += decoder.write(chunk);
  let boundary;
  while ((boundary = buffer.indexOf("\0")) !== -1) {
    const raw = buffer.slice(0, boundary);
    buffer = buffer.slice(boundary + 1);
    if (!raw) continue;
    const message = JSON.parse(raw);
    if (message.method === "Runtime.exceptionThrown") uncaught++;
    const waiter = pending.get(message.id);
    if (!waiter) continue;
    pending.delete(message.id);
    clearTimeout(waiter.timer);
    message.error ? waiter.reject(new Error("Browser protocol command failed")) : waiter.resolve(message.result);
  }
});
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser timeout: ${method}`)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(`${JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) })}\0`);
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error("Browser evaluation failed");
  return result.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await evaluate(expression)) return;
    await sleep(250);
  }
  throw new Error("Expected page state did not become ready");
}
async function move(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:"center",behavior:"instant"})`);
  const point = await evaluate(`(()=>{
    const el=document.querySelector(${JSON.stringify(selector)});
    if(!el)return null;
    const r=el.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  assert.ok(point, `Expected control missing: ${selector}`);
  await move(point.x, point.y);
  await sleep(300);
  const target = await evaluate(`(()=>{
    const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();
    const x=r.x+r.width/2,y=r.y+r.height/2;
    return {x,y,hit:el.contains(document.elementFromPoint(x,y))};
  })()`);
  assert.ok(target.hit, `Pointer target obstructed: ${selector}`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", clickCount: 1 });
}
async function screenshot(name) {
  const image = await send("Page.captureScreenshot", { format: "jpeg", quality: 85, captureBeyondViewport: false });
  await writeFile(`${output}/${name}.jpg`, Buffer.from(image.data, "base64"));
}
const report = { pages: [], browserExceptions: 0 };
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  // Verify the corrected staff material is not defeated by a legacy light preference.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `try{localStorage.setItem("theme","light")}catch{}` });
  await send("Page.navigate", { url: `${origin}/login` });
  await until(`!!document.querySelector('#ff-login-email')`);
  await screenshot("login");
  await click("#ff-login-email");
  await send("Input.insertText", { text: process.env.DEV_ADMIN_EMAIL });
  await click("#ff-login-password");
  await send("Input.insertText", { text: process.env.DEV_ADMIN_PASSWORD });
  await click(".ff-login-submit");
  await until(`location.pathname==='/'&&!!document.querySelector('.ff-institutional-root aside')`);
  await until(`!!document.querySelector('[data-testid="financial-kpi-carousel"]')`);
  await sleep(2000);
  report.actualFinancialData = await evaluate(`(async()=>{
    const response=await fetch('/api/agent-dashboard/financial',{credentials:'include'});
    if(!response.ok)return false;
    const data=await response.json();
    const links=[...document.querySelectorAll('[data-kpi-original]')];
    return data.viewer?.id!=null&&links.length>0&&links.every(link=>link.getAttribute('href')?.startsWith('/'))&&
      Object.values(data.kpis).every(value=>typeof value==='number'&&Number.isFinite(value));
  })()`);
  assert.ok(report.actualFinancialData, "Real viewer-scoped financial data was not available");
  if (await evaluate(`!!document.querySelector('.ff-action-front-button')`)) {
    await click(".ff-action-front-button");
    await until(`!!document.querySelector('.ff-action-card.is-flipped')`);
    await sleep(600);
    await click(".ff-action-card.is-flipped .ff-action-close");
    await until(`!document.querySelector('.ff-action-card.is-flipped')`);
    report.quickActionFlip = true;
  }
  await evaluate(`document.querySelector('[data-testid="financial-kpi-carousel"]').scrollIntoView({block:"center",behavior:"instant"})`);
  // Preserve the existing pin setting; change only this browser's preference if pinned.
  const pin = 'aside button[aria-label="Unpin sidebar"]';
  if (await evaluate(`!!document.querySelector(${JSON.stringify(pin)})`)) await click(pin);
  await move(1000, 100);
  await sleep(500);
  report.collapsedWidth = await evaluate(`document.querySelector('aside').getBoundingClientRect().width`);
  await evaluate(`window.__referenceSidebar=document.querySelector('aside');true`);
  await move(20, 250);
  await sleep(500);
  report.expandedWidth = await evaluate(`document.querySelector('aside').getBoundingClientRect().width`);
  assert.ok(report.collapsedWidth <= 80 && report.expandedWidth > report.collapsedWidth + 60, "Sidebar must be compact and expand on hover");
  await move(1000, 100);
  await sleep(500);
  const phase = () => evaluate(`document.querySelector('.ff-neu-kpi-track')?.style.transform`);
  const start = await phase();
  await sleep(600);
  report.carouselMoves = start !== await phase();
  assert.ok(report.carouselMoves, "KPI carousel did not move");
  const rail = await evaluate(`(()=>{const r=document.querySelector('[data-testid="financial-kpi-carousel"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await move(rail.x, rail.y);
  await sleep(250);
  const paused = await phase();
  await sleep(500);
  report.carouselPauses = paused === await phase();
  assert.ok(report.carouselPauses, "KPI carousel did not pause on hover");
  await move(1000, 100);
  await evaluate(`document.querySelector('main')?.scrollTo({top:0,behavior:"instant"})`);
  await screenshot("dashboard");
  if (process.env.BACKOFFICE_SYSTEM_AUDIT === "1") {
    const { auditStaffSystem } = await import("./verify-neon-glass-states.mjs");
    report.systemAudit = await auditStaffSystem({ evaluate, send, click, screenshot, sleep, output });
  }
  for (const [label, route] of process.env.BACKOFFICE_SYSTEM_AUDIT === "1" ? [] : [["Invoices","/invoices"],["Carriers","/clients"],["Brokers","/brokers"],["Expenses","/expenses"],["Payouts","/payouts"],["Reports","/reports"],["Agent Dashboard","/"]]) {
    await move(20, 250);
    await sleep(350);
    const selector = `aside button[aria-label=${JSON.stringify(label)}]`;
    if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) await click(selector);
    else await evaluate(`(()=>{history.pushState({},'',${JSON.stringify(route)});dispatchEvent(new PopStateEvent('popstate'));})()`);
    await until(`location.pathname===${JSON.stringify(route)}&&!document.querySelector('[data-navigation-pending="true"]')`);
    await move(1100, 100);
    await sleep(1600);
    const sample = await evaluate(`(()=>{
      const root=document.querySelector('.ff-institutional-root');
      const visible=e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2};
      const pale=[...root.querySelectorAll('main *,aside *')].filter(visible).filter(e=>{
        const r=e.getBoundingClientRect(),s=getComputedStyle(e),c=s.backgroundColor.match(/^rgb\\((\\d+), (\\d+), (\\d+)\\)$/);
        return r.width>100&&r.height>50&&c&&Math.min(+c[1],+c[2],+c[3])>190;
      }).map(e=>({tag:e.tagName,className:typeof e.className==='string'?e.className.slice(0,110):'svg'})).slice(0,12);
      return {path:location.pathname,sidebarRetained:window.__referenceSidebar===document.querySelector('aside'),
        rootClasses:root.className,
        storedTheme:localStorage.getItem('theme'),background:getComputedStyle(root).backgroundColor,
        text:getComputedStyle(root).color,paleSurfaces:pale,
        horizontalOverflow:document.documentElement.scrollWidth>innerWidth+2,
        chartCount:root.querySelectorAll('.recharts-surface').length};
    })()`);
    assert.ok(sample.sidebarRetained, "Sidebar remounted");
    assert.equal(sample.horizontalOverflow, false, "Horizontal overflow");
    report.pages.push({ label, ...sample });
    console.log(JSON.stringify({ label, ...sample }));
    await screenshot(route === "/" ? "dashboard-final" : route.slice(1));
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await sleep(300);
  const reducedPhase = await phase();
  await sleep(500);
  report.reducedMotionStopsCarousel = reducedPhase === await phase();
  assert.ok(report.reducedMotionStopsCarousel, "Reduced motion did not stop autoplay");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  report.mobileNoOverflow = await evaluate("document.documentElement.scrollWidth<=innerWidth+2");
  await screenshot("dashboard-mobile");
  assert.ok(report.mobileNoOverflow, "Mobile horizontal overflow");
  report.browserExceptions = uncaught;
  await writeFile(`${output}/results.json`, JSON.stringify(report, null, 2));
  assert.equal(uncaught, 0, "Uncaught browser exceptions");
  assert.ok(report.pages.every(page => page.paleSurfaces.length === 0), "Legacy pale staff surfaces remain; see results.json");
  assert.equal(report.systemAudit?.paleStates.length ?? 0, 0, "Legacy surfaces remain in the route/state inventory; see system-audit.json");
  assert.equal(report.systemAudit?.whiteGlowStates.length ?? 0, 0, "White legacy shadows remain in interactive states");
  assert.equal(report.systemAudit?.missingPaintStates.length ?? 0, 0, "An interactive paint check did not find its staff surface");
  for (const preference of report.systemAudit?.themeRoundTrip ?? []) {
    assert.equal(preference.actual, preference.expected, "Theme toggle did not apply");
    assert.equal(preference.saved, preference.expected, "Theme preference did not persist");
    assert.equal(preference.staffBackground, "rgb(8, 26, 43)", "Staff palette must remain navy in both modes");
  }
  console.log(JSON.stringify(report));
} catch (error) {
  try { await screenshot("failure"); } catch {}
  throw error;
} finally {
  // End only this verification session, without altering any business records.
  try { if (session) await evaluate(`fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(()=>true)`); } catch {}
  const closed = new Promise(resolve => browser.once("exit", resolve));
  browser.kill("SIGTERM");
  await Promise.race([closed, sleep(2000)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
