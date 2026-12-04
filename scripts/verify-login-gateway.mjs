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
let holdFinancial = false, heldFinancial = [];
const pending = new Map(), results = [], exceptions = [], trace = [];
let apiRequests = [];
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
    if (event.method === "Network.requestWillBeSent" && new URL(event.params.request.url).pathname.startsWith("/api/")) {
      apiRequests.push(new URL(event.params.request.url).pathname);
    }
    if (event.method === "Tracing.dataCollected") trace.push(...event.params.value);
    if (event.method === "Tracing.tracingComplete") traceComplete = true;
    if (event.method === "Fetch.requestPaused") {
      void (async () => {
        if (holdFinancial) { heldFinancial.push(event.params.requestId); return; }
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
    holdFinancial = mode === "blocked-analytics";
    heldFinancial = [];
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
    apiRequests = [];
    assert.equal(await evaluate("document.querySelectorAll('.ff-login-gateway,[data-logo-authenticating]').length"), 0);
    if (mode === "expired-session") {
      await evaluate('localStorage.setItem("isAuthenticated","true");localStorage.setItem("user",JSON.stringify({id:"expired-fixture",role:"admin"}))');
      await send("Page.navigate", { url: `${base}/` });
      await waitFor('location.pathname==="/login"&&!!document.querySelector("#ff-login-email")', "An expired session did not return safely to login");
      assert.equal(apiRequests.filter(url=>url==="/api/auth/verify").length, 1);
      assert.equal(apiRequests.filter(url=>url.startsWith("/api/agent-dashboard/")||url.startsWith("/api/chat/")).length, 0);
      results.push({mode,unverifiedDataRequests:0,returnedToLogin:true});
      console.log(JSON.stringify(results.at(-1)));
      continue;
    }
    if (mode === "cold") {
      await delay(200);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(out, "production-idle.png"), Buffer.from(shot.data, "base64"));
    }
    if (process.env.GATEWAY_TRACE === "1") {
      trace.length = 0;
      traceComplete = false;
      await send("Tracing.start", { categories: "devtools.timeline,blink.user_timing" }, false);
    }
    await evaluate(`(() => {
      window.__gatewayDocument=true; window.__gatewayFrames=[]; window.__gatewayStop=false;window.__gatewayTasks=[];
      window.__gatewayLayout=[];
      new PerformanceObserver(list=>window.__gatewayLayout.push(...list.getEntries().map(e=>({at:e.startTime,value:e.value,
        sources:e.sources?.map(s=>({tag:s.node?.nodeName,className:typeof s.node?.className==="string"?s.node.className:"",
          previous:s.previousRect.toJSON(),current:s.currentRect.toJSON()}))}))))
        .observe({type:"layout-shift",buffered:false});
      window.__gatewayShell=null;window.__gatewayShellRemounts=0;
      new PerformanceObserver(list=>window.__gatewayTasks.push(...list.getEntries().map(e=>({at:e.startTime,ms:e.duration}))))
        .observe({type:"longtask",buffered:false});
      const sample=()=>{if(window.__gatewayStop)return;
        const root=document.querySelector(".ff-login-gateway");
        const dashboard=document.querySelector('[data-testid="agent-dashboard"]');
        const shell=document.querySelector("[data-staff-frame]");
        if(shell&&location.pathname==="/"){
          if(window.__gatewayShell&&window.__gatewayShell!==shell)window.__gatewayShellRemounts++;
          window.__gatewayShell=shell;
        }
        const background=root?Number(getComputedStyle(root).opacity):0;
        const turning=document.querySelector('.ff-login-card[data-logo-authenticating="true"] .ff-login-logo-turntable > span');
        const nav=document.querySelector(innerWidth<768?'button[aria-label="Open navigation"]':'.ff-neu-sidebar-nav button[aria-label="Invoices"]');
        const rect=nav?.getBoundingClientRect();
        const hit=rect&&document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        window.__gatewayFrames.push({at:performance.now(),path:location.pathname,
          phase:root?.dataset.phase??null,auth:!!turning,
          logoAnimation:turning?getComputedStyle(turning).animationName:"none",
          logoTransform:turning?getComputedStyle(turning).transform:"none",
          dashboard:!!dashboard,ready:!!dashboard&&!dashboard.hasAttribute("data-dashboard-loading"),
          shellReady:!!dashboard&&dashboard.hasAttribute("data-login-gateway-ready")&&!!document.querySelector(".ff-neu-sidebar-nav"),
          background,interactive:!!dashboard&&background<1&&root?.dataset.phase!=="preparing"&&!!nav&&!nav.disabled&&!!rect?.width&&(nav===hit||nav.contains(hit)),
          inputs:root?.querySelectorAll("input,textarea,select").length??0,
          panels:root?.querySelectorAll(".ff-login-gateway__panel").length??0,
          cards:root?.querySelectorAll(".ff-login-gateway__card").length??0,
          blocking:root?getComputedStyle(root).pointerEvents!=="none":false,
          blank:!root&&!document.querySelector(".ff-login-card")&&!dashboard,
          transforms:root?Array.from(root.querySelectorAll(".ff-login-gateway__card")).map(e=>getComputedStyle(e).transform):[]});
        requestAnimationFrame(sample)};requestAnimationFrame(sample);
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
      const email=document.querySelector("#ff-login-email"),password=document.querySelector("#ff-login-password");
      set.call(email,${JSON.stringify(mode === "failed" ? "nonexistent-gateway-fixture@example.invalid" : process.env.DEV_ADMIN_EMAIL)});
      email.dispatchEvent(new Event("input",{bubbles:true}));
      set.call(password,${JSON.stringify(mode === "failed" ? "not-a-real-password" : process.env.DEV_ADMIN_PASSWORD)});
      password.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await evaluate('window.__gatewayClick=performance.now();document.querySelector(".ff-login-form").requestSubmit()');
    if (mode === "duplicate") await evaluate('document.querySelector(".ff-login-form").requestSubmit();document.querySelector(".ff-login-form").requestSubmit()');
    let captured = false, logoCaptured = false, done = false, interrupted = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      const state = await evaluate(`({phase:document.querySelector(".ff-login-gateway")?.dataset.phase??null,
        failed:!!document.querySelector(".ff-login-error [role=alert],.ff-login-error .ff-neu-notice"),
        errorText:!!document.querySelector(".ff-login-error")?.textContent.trim(),
        intact:!!document.querySelector("#ff-login-password"),path:location.pathname,
        ready:!!document.querySelector('[data-testid="agent-dashboard"]:not([data-dashboard-loading])')})`);
      if (process.env.GATEWAY_CAPTURE_LOGO === "1" && mode === "cold" && !logoCaptured && state.path === "/login") {
        const clip = await evaluate(`(()=>{const logo=document.querySelector('.ff-login-card[data-logo-authenticating="true"] .ff-login-logo-stage');
          const turn=logo?.querySelector('.ff-login-logo-turntable > span')?.getAnimations().find(a=>a.animationName==='ff-login-logo-turn');
          if(!logo||!(turn?.currentTime>150))return null;
          const r=logo.getBoundingClientRect();return {x:r.x-6,y:r.y-6,width:r.width+12,height:r.height+12,scale:3}})()`);
        if (clip) {
          logoCaptured = true;
          // Capture only the logo, never entered credentials or form controls.
          const shot = await send("Page.captureScreenshot", { format: "png", clip });
          await writeFile(path.join(out, "production-rotating-logo.png"), Buffer.from(shot.data, "base64"));
        }
      }
      if (holdFinancial && state.path === "/" && !state.phase) {
        assert.equal(state.ready, false, "Blocked analytics incorrectly claimed data readiness");
        assert(heldFinancial.length > 0, "Financial request was not held");
        holdFinancial = false;
        for (const requestId of heldFinancial) await send("Fetch.continueRequest", { requestId });
      }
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
        await writeFile(path.join(out, "production-dissolve.png"), Buffer.from(shot.data, "base64"));
      }
      if (mode === "failed" ? state.errorText && state.intact : state.path === "/" && state.ready && !state.phase) { done = true; break; }
      await delay(15);
    }
    assert(done, `${mode}: sign-in did not settle`);
    if (process.env.AUTH_REPORT === "after" && mode !== "failed") {
      await waitFor(`(() => {const charts=document.querySelector('[data-testid="financial-overview"]');
        return !!charts&&Array.from(charts.querySelectorAll(".recharts-responsive-container")).every(chart=>chart.querySelector("svg.recharts-surface"));})()`,
      `${mode}: independent financial charts did not render`);
    }
    await evaluate("window.__gatewayStop=true");
    const data = await evaluate(`({frames:window.__gatewayFrames,documentRetained:window.__gatewayDocument,
      phase:document.documentElement.dataset.loginGateway??null,
      exitStart:performance.getEntriesByName("staff-login:gateway-exit-start").at(-1)?.startTime,
      exitEnd:performance.getEntriesByName("staff-login:gateway-exit-end").at(-1)?.startTime,
      card:!!document.querySelector("#ff-login-password"),longTasks:window.__gatewayTasks,layout:window.__gatewayLayout,shellRemounts:window.__gatewayShellRemounts,
      click:window.__gatewayClick,authenticated:performance.getEntriesByName("staff-login:authentication-finished").at(-1)?.startTime,
      credentialAck:performance.getEntriesByName(location.origin+"/api/auth/login","resource").at(-1)?.responseEnd})`);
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
    assert.equal(data.shellRemounts, 0, `${mode}: shell remounted`);
    assert.equal(data.phase, null, `${mode}: leaked document marker`);
    const during = data.frames.filter(frame => frame.phase);
    assert.equal(apiRequests.filter(url=>url==="/api/auth/login").length, 1, `${mode}: duplicate sign-in request`);
    assert.equal(apiRequests.filter(url=>url==="/api/auth/permissions"||url==="/api/auth/verify").length, 0, `${mode}: redundant sign-in session requests`);
    assert(data.frames.every(frame=>frame.panels===0), `${mode}: removed diagonal panels returned`);
    assert(data.frames.every(frame=>!frame.blocking), `${mode}: animation blocked dashboard pointer input`);
    assert(data.frames.every(frame=>!frame.blank), `${mode}: blank frame during entry`);
    assert(mode === "failed" || data.frames.some(frame => frame.auth), `${mode}: authentication feedback missing`);
    assert(during.every(frame => frame.inputs === 0), `${mode}: credentials copied`);
    if (mode === "failed") assert.equal(during.length, 0, `${mode}: unexpected success dissolve`);
    else {
      assert(during.some(frame => frame.cards === 1), `${mode}: intact card missing during handoff`);
      assert(during.filter(frame => frame.phase === "exiting").every(frame => frame.shellReady), `${mode}: dissolve before dashboard shell ready`);
      // A fast shell can start its peel between the test's last observation
      // and the user interruption. It must stop promptly, not never start.
      if (interrupted && data.exitStart !== undefined) assert(data.exitEnd-data.exitStart<400, `${mode}: interruption did not stop the dissolve`);
      else if (mode !== "reduced" && !interrupted && process.env.AUTH_REPORT !== "before") assert(data.exitEnd - data.exitStart < 400, `${mode}: exit took ${Math.round(data.exitEnd - data.exitStart)}ms`);
    }
    if (mode === "reduced") assert(data.frames.every(frame=>frame.logoAnimation==="none"&&frame.phase!=="exiting"), "Reduced motion animated the logo or dissolve");
    else assert(data.frames.some(frame=>frame.logoAnimation==="ff-login-logo-turn"), `${mode}: logo did not rotate`);
    if (mode === "failed") assert(data.card, "Failed authentication removed the card");
    if (process.env.AUTH_REPORT === "after") {
      assert.equal(apiRequests.filter(url=>url==="/api/auth/login").length, 1, `${mode}: duplicate sign-in request`);
      assert.equal(apiRequests.filter(url=>url==="/api/auth/permissions"||url==="/api/auth/verify").length, 0, `${mode}: redundant sign-in session requests`);
      if (mode !== "failed") for(const section of ["followups","financial"])
        assert.equal(apiRequests.filter(url=>url===`/api/agent-dashboard/${section}`).length, 1, `${mode}: duplicate ${section} request`);
    }
    if (mode === "slow" && process.env.AUTH_REPORT === "before") assert(during.filter(frame => frame.phase === "preparing").length > 10, "Slow response was not exercised");
    const result = { mode, documentRetained: data.documentRetained, frames: data.frames.length,
      layoutShiftAfterPaint:data.layout.filter(shift=>shift.at>(data.frames.find(frame=>frame.dashboard&&frame.background<1&&frame.phase!=="preparing")?.at??Infinity)).reduce((sum,shift)=>sum+shift.value,0),
      feedbackMs:Math.round((data.frames.find(frame=>frame.auth)?.at??data.click)-data.click),
      clickToCredentialAckMs:Math.round((data.credentialAck??data.click)-data.click),
      clickToAuthenticatedMs:Math.round((data.authenticated??data.click)-data.click),
      dashboardFirstPaintMs:data.frames.find(frame=>frame.dashboard&&frame.background<1&&frame.phase!=="preparing")?.at-data.click,
      interactiveMs:data.frames.find(frame=>frame.interactive)?.at-data.click,
      apiRequests,
      preparingFrames: during.filter(frame => frame.phase === "preparing").length,
      exitMs: data.exitEnd && data.exitStart ? Math.round(data.exitEnd - data.exitStart) : 0,
      noCredentialControlsCopied: true, interrupted: interrupted || undefined,
      shellRemounts:data.shellRemounts,
      failureCardIntact: mode === "failed" ? data.card : undefined };
    results.push(result);
    await writeFile(path.join(out, `${mode}-frames.json`), JSON.stringify(data.frames));
    console.log(JSON.stringify(result));
    if (mode === "warm" && process.env.AUTH_REPORT === "after") {
      const shot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(out, "auth-dashboard-after.png"), Buffer.from(shot.data, "base64"));
      apiRequests = [];
      await send("Page.reload");
      await waitFor('!!document.querySelector(\'[data-testid="agent-dashboard"]:not([data-dashboard-loading])\')',
        "Remembered session did not restore");
      assert.equal(apiRequests.filter(url=>url==="/api/auth/verify").length, 1);
      assert.equal(apiRequests.filter(url=>url==="/api/auth/permissions"||url==="/api/auth/login").length, 0);
      results.push({mode:"remembered-session",verifyRequests:1,redundantPermissionRequests:0});
      console.log(JSON.stringify(results.at(-1)));
    }
  }
  assert.equal(exceptions.length, 0, "Browser JavaScript exceptions");
  await writeFile(path.join(out, process.env.AUTH_REPORT_FILE || (process.env.AUTH_REPORT ? `auth-${process.env.AUTH_REPORT}-results.json` : "production-results.json")), JSON.stringify({ results, exceptions }, null, 2));
} finally {
  browser.kill("SIGTERM");
  await new Promise(resolve => browser.once("exit", resolve));
  await rm(profile, { recursive: true, force: true });
}
