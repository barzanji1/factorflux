// Read-only authenticated browser regression for the Chargebacks dashboard link.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const origin = process.env.NEU_SMOKE_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}:5000`;
const profile = await mkdtemp(`${tmpdir()}/chargeback-access-`);
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  ...(origin.startsWith("http:") ? ["--no-proxy-server", `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
    `--unsafely-treat-insecure-origin-as-secure=${origin}`] : []),
  `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let buffer = "", seq = 0, session;
const pending = new Map(), forbidden = [];
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => reject(new Error(`Timeout: ${method}`)), 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    if (message.method === "Fetch.requestPaused") {
      void send("Fetch.fulfillRequest", { requestId: message.params.requestId, responseCode: 403,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }],
        body: Buffer.from(JSON.stringify({ message: "Notification read was denied (browser regression fixture)." })).toString("base64") });
    }
    if (message.method === "Network.responseReceived" && message.params.response.status === 403) forbidden.push(new URL(message.params.response.url).pathname);
    const item = pending.get(message.id);
    if (item) { clearTimeout(item.timer); pending.delete(message.id); message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result); }
  }
});
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 300; i++) { if (await evaluate(expression)) return; await sleep(100); }
  throw new Error(`Not ready: ${expression}`);
}
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/login" });
  await until(`!!document.querySelector('#ff-login-email')`);
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    assert.ok(value, "Normal test account credentials must be configured");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value });
  }
  await evaluate(`document.querySelector('.ff-login-submit').click()`);
  await until(`!!document.querySelector('[data-testid="action-grid"]')`);
  await evaluate(`window.__accessDenials=[];window.addEventListener('app:access-denied',e=>window.__accessDenials.push(e.detail));`);
  // Reproduce the observed notification 403 without modifying a real notification.
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/internal/notifications/75/read" }] });
  assert.equal(await evaluate(`fetch('/api/internal/notifications/75/read',{method:'POST',credentials:'include'}).then(r=>r.status)`), 403);
  await sleep(100);
  assert.equal(await evaluate(`document.body.innerText.includes('Access Denied')`), false, "Notification failure must not block navigation");
  await send("Fetch.disable");
  const control = await evaluate(`(()=>{const e=[...document.querySelectorAll('[data-testid="action-grid"] a,[data-testid="action-grid"] button')].find(e=>e.textContent.includes('Chargebacks'));if(!e)return false;e.click();return true;})()`);
  assert.ok(control, "Chargebacks dashboard action exists");
  await sleep(700);
  await evaluate(`document.querySelector('[data-testid="action-card-chargebacks"] a')?.click()`);
  await sleep(1800);
  console.log(JSON.stringify(await evaluate(`({path:location.pathname+location.search,denied:document.body.innerText.includes('Access Denied'),chargeback:document.body.innerText.includes('Chargeback & reconciliation'),events:window.__accessDenials})`)));
  console.log("Forbidden endpoints:", JSON.stringify(forbidden));
  await mkdir("generated-artifacts/chargeback-access", { recursive: true });
  const screenshot = await send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
  await writeFile("generated-artifacts/chargeback-access/report.jpg", Buffer.from(screenshot.data, "base64"));
  assert.equal(await evaluate(`document.body.innerText.includes('Access Denied')`), false);
  assert.equal(await evaluate(`document.body.innerText.includes('Chargeback & reconciliation')`), true);
  assert.deepEqual(await evaluate(`window.__accessDenials`), []);
  // A real page denial still displays the guard, and leaving it rechecks the destination.
  await evaluate(`window.dispatchEvent(new CustomEvent('app:access-denied',{detail:{url:'/api/reports/chargeback'}}))`);
  await until(`document.body.innerText.includes('Access Denied')`);
  await evaluate(`history.pushState(null,'','/');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`!!document.querySelector('[data-testid="action-grid"]')`);
  console.log("PASS: local notification failure, live Chargebacks report, page denial and navigation recovery");
} finally {
  browser.kill();
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
