// Production-built frontend; normal authentication through the existing
// verification proxy. Never persist credentials, cookies or response records.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const base = process.env.SIGNIN_TEST_URL;
assert(base && process.env.DEV_ADMIN_EMAIL && process.env.DEV_ADMIN_PASSWORD);
const out = "generated-artifacts/gateway";
await mkdir(out, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), "gateway-verify-"));
const host = new URL(base).hostname;
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox",
  "--remote-debugging-pipe", "--no-proxy-server", `--host-resolver-rules=MAP ${host} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${base}`, `--user-data-dir=${profile}`,
  "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let id = 0, sessionId, buffer = "", slow = false;
const pending = new Map(), results = [], exceptions = [], trace = [];
let traceComplete = false;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const send = (method, params = {}, attached = true) => new Promise((resolve, reject) => {
  const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error(`Timed out: ${method}`)); }, 20000);
  pending.set(key, { resolve, reject, timer });
  browser.stdio[3].write(JSON.stringify({ id: key, method, params, ...(attached ? { sessionId } : {}) }) + "\0");
});
browser.stdio[4].setEncoding("utf8");
browser.stdio[4].on("data", chunk => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf("\0")) !== -1;) {
    const event = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    if (event.method === "Tracing.dataCollected") trace.push(...event.params.value);
    if (event.method === "Tracing.tracingComplete") traceComplete = true;
    if (event.method === "Fetch.requestPaused") {
      void (async () => {
        if (slow) await delay(1200); // Test-only network latency, never app code.
        await send("Fetch.continueRequest", { requestId: event.params.requestId });
      })().catch(() => {});
    }
    if (event.method === "Runtime.exceptionThrown") exceptions.push(event.params.exceptionDetails.text);
    const task = pending.get(event.id);
    if (task) { pending.delete(event.id); clearTimeout(task.timer); event.error ? task.reject(Error(event.error.message)) : task.resolve(event.result); }
  }
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  assert(!result.exceptionDetails, result.exceptionDetails?.text);
  return result.result.value;
};
const waitFor = async (expression, message) => {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await evaluate(expression)) return;
    await delay(50);
  }
  throw Error(message);
};
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  ({ sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false));
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/agent-dashboard/financial*", requestStage: "Request" }] });
  for (const mode of (process.env.GATEWAY_MODES?.split(",") ?? ["cold", "warm", "slow", "failed", "reduced", "mobile", "escape", "motion-change"])) {
    slow = ["slow", "escape", "motion-change"].includes(mode);
    await send("Network.clearBrowserCookies");
    await send("Emulation.setDeviceMetricsOverride", { width: mode === "mobile" ? 402 : 1280,
      height: mode === "mobile" ? 874 : 720, deviceScaleFactor: 1, mobile: mode === "mobile" });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: mode === "reduced" ? "reduce" : "no-preference" }] });
    await send("Page.navigate", { url: `${base}/login` });
    await waitFor("!!document.querySelector('#ff-login-email')", "Login did not render");
    await evaluate("localStorage.clear()");
    // A new navigation after clearing cached-session hints exercises login
    // normally; no API, authorization or response body is fabricated.
    await send("Page.navigate", { url: `${base}/login` });
    await waitFor("!!document.querySelector('#ff-login-email')", "Login did not settle");
    assert.equal(await evaluate("document.querySelectorAll('.ff-login-gateway,.ff-login-gateway-auth').length"), 0);
    if (mode === "cold") {
      await delay(200);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(out, "production-idle.png"), Buffer.from(shot.data, "base64"));
    }
    if (process.env.GATEWAY_TRACE === "1") await send("Tracing.start", { categories: "devtools.timeline,blink.user_timing" }, false);
    await evaluate(`(() => {
      window.__gatewayDocument=true; window.__gatewayFrames=[]; window.__gatewayStop=false;window.__gatewayTasks=[];
      new PerformanceObserver(list=>window.__gatewayTasks.push(...list.getEntries().map(e=>({at:e.startTime,ms:e.duration}))))
        .observe({type:"longtask",buffered:false});
      const sample=()=>{if(window.__gatewayStop)return;
        const root=document.querySelector(".ff-login-gateway");
        const dashboard=document.querySelector('[data-testid="agent-dashboard"]');
        window.__gatewayFrames.push({at:performance.now(),path:location.pathname,
          phase:root?.dataset.phase??null,auth:!!document.querySelector(".ff-login-gateway-auth"),
          dashboard:!!dashboard,ready:!!dashboard&&!dashboard.hasAttribute("data-dashboard-loading"),
          inputs:root?.querySelectorAll("input,textarea,select").length??0,
          panels:root?.querySelectorAll(".ff-login-gateway__panel").length??0,
          transforms:root?Array.from(root.querySelectorAll(".ff-login-gateway__panel")).map(e=>getComputedStyle(e).transform):[]});
        requestAnimationFrame(sample)};requestAnimationFrame(sample);
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
      const email=document.querySelector("#ff-login-email"),password=document.querySelector("#ff-login-password");
      set.call(email,${JSON.stringify(mode === "failed" ? "nonexistent-gateway-fixture@example.invalid" : process.env.DEV_ADMIN_EMAIL)});
      email.dispatchEvent(new Event("input",{bubbles:true}));
      set.call(password,${JSON.stringify(mode === "failed" ? "not-a-real-password" : process.env.DEV_ADMIN_PASSWORD)});
      password.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await evaluate('document.querySelector(".ff-login-form").requestSubmit()');
    let captured = false, done = false, interrupted = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      const state = await evaluate(`({phase:document.querySelector(".ff-login-gateway")?.dataset.phase??null,
        failed:!!document.querySelector(".ff-login-error [role=alert],.ff-login-error .ff-neu-notice"),
        errorText:!!document.querySelector(".ff-login-error")?.textContent.trim(),
        intact:!!document.querySelector("#ff-login-password"),path:location.pathname,
        ready:!!document.querySelector('[data-testid="agent-dashboard"]:not([data-dashboard-loading])')})`);
      if (!interrupted && state.phase === "preparing" && ["escape", "motion-change"].includes(mode)) {
        interrupted = true;
        if (mode === "escape") await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        else await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      }
      // Raster screenshots can stall headless Chrome's compositor. Keep
      // optional visual capture separate from the measured timing run.
      if (process.env.GATEWAY_CAPTURE === "1" && state.phase === "exiting" && !captured && mode === "cold") {
        captured = true;
        const shot = await send("Page.captureScreenshot", { format: "png" });
        await writeFile(path.join(out, "production-peel.png"), Buffer.from(shot.data, "base64"));
      }
      if (mode === "failed" ? state.errorText && state.intact : state.path === "/" && state.ready && !state.phase) { done = true; break; }
      await delay(15);
    }
    assert(done, `${mode}: sign-in did not settle`);
    await evaluate("window.__gatewayStop=true");
    const data = await evaluate(`({frames:window.__gatewayFrames,documentRetained:window.__gatewayDocument,
      phase:document.documentElement.dataset.loginGateway??null,
      exitStart:performance.getEntriesByName("staff-login:gateway-exit-start").at(-1)?.startTime,
      exitEnd:performance.getEntriesByName("staff-login:gateway-exit-end").at(-1)?.startTime,
      card:!!document.querySelector("#ff-login-password"),longTasks:window.__gatewayTasks})`);
    await writeFile(path.join(out, `${mode}-diagnostic.json`), JSON.stringify(data));
    if (process.env.GATEWAY_TRACE === "1") {
      await send("Tracing.end", {}, false);
      for (let i = 0; i < 100 && !traceComplete; i++) await delay(50);
      await writeFile(path.join(out, `${mode}-trace.json`), JSON.stringify({ traceEvents: trace }));
      console.log(JSON.stringify(trace.filter(event=>event.ph==="X"&&event.dur>50000)
        .sort((a,b)=>b.dur-a.dur).slice(0,18)
        .map(event=>({name:event.name,ms:Math.round(event.dur/1000),at:Math.round(event.ts/1000)}))));
    }
    assert(data.documentRetained, `${mode}: document reloaded`);
    assert.equal(data.phase, null, `${mode}: leaked document marker`);
    const during = data.frames.filter(frame => frame.phase);
    assert(data.frames.some(frame => frame.auth), `${mode}: authentication feedback missing`);
    assert(during.every(frame => frame.inputs === 0), `${mode}: credentials copied`);
    if (mode === "failed" || mode === "reduced") assert.equal(during.length, 0, `${mode}: unexpected gateway`);
    else {
      assert(during.some(frame => frame.panels === 2), `${mode}: diagonal halves missing`);
      assert(during.filter(frame => frame.phase === "exiting").every(frame => frame.ready), `${mode}: peel before dashboard ready`);
      if (interrupted) assert.equal(during.filter(frame => frame.phase === "exiting").length, 0, `${mode}: cancellation failed`);
      else assert(data.exitEnd - data.exitStart < 400, `${mode}: exit took ${Math.round(data.exitEnd - data.exitStart)}ms`);
    }
    if (mode === "failed") assert(data.card, "Failed authentication removed the card");
    if (mode === "slow") assert(during.filter(frame => frame.phase === "preparing").length > 10, "Slow response was not exercised");
    const result = { mode, documentRetained: data.documentRetained, frames: data.frames.length,
      preparingFrames: during.filter(frame => frame.phase === "preparing").length,
      exitMs: data.exitEnd && data.exitStart ? Math.round(data.exitEnd - data.exitStart) : 0,
      noCredentialControlsCopied: true, interrupted: interrupted || undefined,
      failureCardIntact: mode === "failed" ? data.card : undefined };
    results.push(result);
    await writeFile(path.join(out, `${mode}-frames.json`), JSON.stringify(data.frames));
    console.log(JSON.stringify(result));
  }
  assert.equal(exceptions.length, 0, "Browser JavaScript exceptions");
  await writeFile(path.join(out, "production-results.json"), JSON.stringify({ results, exceptions }, null, 2));
} finally {
  browser.kill("SIGTERM");
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true });
}
