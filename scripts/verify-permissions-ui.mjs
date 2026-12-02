// Read-only production-bundle browser check. Draft permission changes are cancelled.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
const origin = process.env.NEU_SMOKE_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}:5000`;
const profile = await mkdtemp(`${tmpdir()}/permissions-ui-`);
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  ...(origin.startsWith("http:") ? ["--no-proxy-server", `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
    `--unsafely-treat-insecure-origin-as-secure=${origin}`] : []),
  `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let buffer = "", seq = 0, session;
const pending = new Map(), results = [];
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++seq, timer = setTimeout(() => reject(new Error(`Timeout: ${method}`)), 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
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
const dialog = '[data-testid="admin-permissions-dialog"]';
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Page.enable");
  await send("Page.navigate", { url: origin + "/login" });
  await until(`!!document.querySelector('#ff-login-email')`);
  for (const [selector, value] of [["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]]) {
    assert.ok(value, "Configured normal test-account credentials required");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await send("Input.insertText", { text: value });
  }
  await evaluate(`document.querySelector('.ff-login-submit').click()`);
  await until(`!!document.querySelector('[data-testid="action-grid"]')`);
  await mkdir("generated-artifacts/permissions-ui", { recursive: true });
  for (const [theme, width] of [["light", 1440], ["dark", 1920], ["dark", 1440], ["light", 390]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width < 500 });
    await evaluate(`localStorage.setItem('theme',${JSON.stringify(theme)})`);
    await send("Page.navigate", { url: origin + "/admin" });
    await until(`!!document.querySelector('button[title="Manage Permissions"]')`);
    await until(`!!document.querySelector('[data-testid="admin-content-stack"] [data-insights-entity="admin"]')`);
    const stack = await evaluate(`(()=>{
      const e=document.querySelector('[data-testid="admin-content-stack"]'),r=e.getBoundingClientRect();
      return {left:r.left,right:r.right,width:r.width,children:[...e.children].map(c=>{const b=c.getBoundingClientRect();return {tag:c.tagName,left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width}}).filter(c=>c.width>0)};
    })()`);
    assert.ok(stack.children.length >= 3, "Insights, statistics and operational content share one column");
    for (const child of stack.children) {
      assert.ok(Math.abs(child.left - stack.left) < 2, "All stacked blocks have the same left edge");
      assert.ok(Math.abs(child.right - stack.right) < 2, "All stacked blocks have the same right edge");
    }
    for (let i = 1; i < stack.children.length; i++) {
      assert.ok(stack.children[i].top >= stack.children[i - 1].bottom - 1, "Stacked blocks must not overlap");
    }
    const pageShot = await send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
    await writeFile(`generated-artifacts/permissions-ui/admin-stack-${theme}-${width}.jpg`, Buffer.from(pageShot.data, "base64"));
    await evaluate(`document.querySelector('button[title="Manage Permissions"]').click()`);
    await until(`document.querySelectorAll('${dialog} [role="switch"]').length===36`);
    await sleep(300);
    const paint = await evaluate(`(()=>{
      const d=document.querySelector('${dialog}'), sections=[...d.querySelectorAll('.ff-admin-permissions-section')];
      const s=getComputedStyle(d),r=d.getBoundingClientRect();
      return {theme:document.documentElement.dataset.theme,width:innerWidth,dialogWidth:r.width,
        background:s.backgroundColor,shadow:s.boxShadow,scrollWidth:d.scrollWidth,clientWidth:d.clientWidth,
        sections:sections.map(e=>({background:getComputedStyle(e).backgroundColor,shadow:getComputedStyle(e).boxShadow})),
        switches:d.querySelectorAll('[role="switch"]').length};
    })()`);
    assert.ok(paint.dialogWidth <= width, "Dialog must fit viewport");
    assert.ok(paint.scrollWidth <= paint.clientWidth + 1, "No horizontal dialog overflow");
    for (const surface of paint.sections) {
      const rgb = surface.background.match(/\d+/g).slice(0, 3).map(Number);
      assert.ok(Math.max(...rgb) < 100, "Permission groups must stay navy");
      assert.equal(surface.shadow, "none", "No old white glow");
    }
    const before = await evaluate(`(()=>{const s=document.querySelector('${dialog} [role="switch"]');return {state:s.dataset.state,color:getComputedStyle(s).backgroundColor}})()`);
    await evaluate(`document.querySelector('${dialog} [role="switch"]').click()`);
    await sleep(250);
    const after = await evaluate(`(()=>{const s=document.querySelector('${dialog} [role="switch"]');return {state:s.dataset.state,color:getComputedStyle(s).backgroundColor}})()`);
    assert.notEqual(after.state, before.state);
    assert.notEqual(after.color, before.color, "Checked and unchecked paint must differ");
    await evaluate(`document.querySelector('${dialog} [role="switch"]').click()`);
    await sleep(250);
    await evaluate(`document.querySelector('${dialog} [role="switch"]').focus()`);
    const screenshot = await send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
    await writeFile(`generated-artifacts/permissions-ui/${theme}-${width}.jpg`, Buffer.from(screenshot.data, "base64"));
    await evaluate(`document.querySelector('${dialog}').scrollTop=99999`);
    await evaluate(`[...document.querySelectorAll('${dialog} button')].find(e=>e.textContent.trim()==='Cancel').click()`);
    await until(`!document.querySelector('${dialog}')`);
    results.push({ savedPreference: theme, ...paint, stack, switchStatesDistinct: true, cancelledWithoutSaving: true });
  }
  await writeFile("generated-artifacts/permissions-ui/report.json", JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally {
  browser.kill();
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
