// Real compiled frontends, isolated fictional APIs, same Chromium/viewport/workload.
// This is not a network, Claude, backend, live messaging, or physical-device benchmark.
import express from "express";
import path from "node:path";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
import { communicationsFixture } from "./test-support/arctic-communications-fixture.mjs";
const out = "generated-artifacts/chat-earl";
await mkdir(out, { recursive: true });
process.env.XDG_CONFIG_HOME = path.resolve(out, "chromium-config");
const existingFixtureSource = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const baseFixture = existingFixtureSource.slice(existingFixtureSource.indexOf("const fixture = ") + 16,
  existingFixtureSource.indexOf("\nawait browser.command")).trim().replace(/;$/, "").replace("if (++samples < 1500)", "if (++samples < 1)");
const captureOnly = process.argv.includes("--before");
const conditions = captureOnly ? ["baseline"] : ["baseline", "candidate"];
const servers = {}, rows = [], screenshots = [];
const routes = [{ name: "chat", path: "/chat", ready: "!!document.querySelector('.ff-team-chat textarea')&&document.body.textContent.includes('Fictional operations update 48')" },
  { name: "earl", path: "/ai-assistant", ready: "!!document.querySelector('.ff-earl-chat textarea')" }];
const pause = ms => new Promise(r => setTimeout(r, ms));
async function makeBrowser(condition, route) {
  const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:${servers[condition].address().port}`;
  const browser = await presenceBrowser({ origin });
  await browser.setViewport(1440, 1000);
  await browser.command("Emulation.setTimezoneOverride", { timezoneId: "America/Denver" });
  await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${baseFixture})();(${communicationsFixture.toString()})();
    window.__routeReady=null;const observer=new MutationObserver(()=>{if(${route.ready}){
      window.__routeReady=performance.now();observer.disconnect();}});observer.observe(document,{childList:true,subtree:true});` });
  await browser.navigate(origin + route.path);
  try {
    await browser.waitFor("window.__routeReady!==null", 30000);
  } catch (error) {
    console.error(JSON.stringify({ condition, route: route.name, exceptions: browser.exceptions,
      page: await browser.evaluate("({path:location.pathname,text:document.body.innerText.slice(0,1200),requests:window.__communicationsRequests,ready:window.__routeReady})") }));
    await writeFile(`${out}/fixture-failure.jpg`, await browser.screenshot());
    await browser.close(); throw error;
  }
  return browser;
}
try {
  for (const condition of conditions) {
    const directory = condition === "baseline" ? `${out}/baseline/dist/public` : "dist/public";
    const root = path.resolve(directory), app = express();
    app.use(express.static(root)); app.get("*", (_req, res) => res.sendFile(path.join(root, "index.html")));
    servers[condition] = app.listen(0, "0.0.0.0");
    await new Promise(r => servers[condition].once("listening", r));
  }
  for (const condition of conditions) for (const route of routes) {
    const browser = await makeBrowser(condition, route);
    try {
      for (const [width, height, label] of [[1440, 1000, "desktop"], [1024, 768, "tablet"], [390, 844, "mobile"]]) {
        await browser.setViewport(width, height); await pause(200);
        await browser.evaluate(`(()=>{
          const root=document.querySelector('.ff-team-chat');
          if(!root)return;for(const n of root.querySelectorAll('*')){
            if(n.scrollHeight>n.clientHeight+40&&/auto|scroll/.test(getComputedStyle(n).overflowY)){
              n.style.scrollBehavior='auto';n.scrollTop=n.scrollHeight;}}
        })()`);
        await pause(100);
        const image = `${out}/${condition}-${route.name}-${label}.jpg`;
        await writeFile(image, await browser.screenshot()); screenshots.push(image);
        assert.equal(await browser.evaluate("document.documentElement.scrollWidth>innerWidth"), false, `${condition} ${route.name} ${label}: page overflow`);
      }
      if (condition === "candidate") {
        await browser.setViewport(1440, 1000);
        for (const theme of ["arctic-teal", "rose-pink", "ember-orange", "crimson-red"]) {
          await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`); await pause(100);
          const image = `${out}/${condition}-${route.name}-${theme}.jpg`;
          await writeFile(image, await browser.screenshot()); screenshots.push(image);
        }
      }
      assert.deepEqual(browser.exceptions, [], `${condition} ${route.name}: browser errors`);
    } finally { await browser.close(); }
  }
  if (!captureOnly) for (let round = 0; round < 3; round++) {
    for (const condition of round % 2 ? ["candidate", "baseline"] : conditions) for (const route of routes) {
      const browser = await makeBrowser(condition, route);
      try {
        const readyMs = await browser.evaluate("window.__routeReady");
        if (route.name === "earl") {
          await browser.evaluate(`(()=>{
            const input=document.querySelector('.ff-earl-chat textarea');
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Show verification fixture');
            input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await pause(50);
          await browser.evaluate(`document.querySelector('.ff-earl-chat textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
          await browser.waitFor("document.body.textContent.includes('Fictional verification response')");
        }
        const frameData = await browser.evaluate(`new Promise(resolve=>{
          const root=document.querySelector('${route.name === "chat" ? ".ff-team-chat" : ".ff-earl-chat"}');
          const scroller=[...root.querySelectorAll('*')].filter(n=>n.scrollHeight>n.clientHeight+40&&/auto|scroll/.test(getComputedStyle(n).overflowY))
            .sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
          const frames=[],longTasks=[],tasks=new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration)));
          tasks.observe({type:'longtask',buffered:false});let last,start,moved=false;
          const frame=now=>{if(start===undefined){start=last=now;requestAnimationFrame(frame);return;}
            frames.push(now-last);last=now;const progress=Math.min((now-start)/1800,1);
            if(scroller){scroller.scrollTop=(scroller.scrollHeight-scroller.clientHeight)*(0.5-Math.cos(progress*2*Math.PI)/2);moved||=scroller.scrollTop>10;}
            if(progress<1){requestAnimationFrame(frame);return;}tasks.disconnect();frames.sort((a,b)=>a-b);
            resolve({median:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1),
              frames:frames.length,moved,longTasks:longTasks.length,longTaskMs:longTasks.reduce((a,b)=>a+b,0)});};requestAnimationFrame(frame);})`);
        assert(frameData.moved, `${condition} ${route.name}: scroll scenario did not move`);
        const typing = await browser.evaluate(`new Promise(resolve=>{
          const input=document.querySelector('${route.name === "chat" ? ".ff-team-chat" : ".ff-earl-chat"} textarea');
          const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
          const frames=[];let last,count=0;
          const frame=now=>{if(last!==undefined)frames.push(now-last);last=now;
            setter.call(input,'Fictional local draft '+'.'.repeat(count));input.dispatchEvent(new Event('input',{bubbles:true}));
            if(++count<62){requestAnimationFrame(frame);return;}
            frames.sort((a,b)=>a-b);resolve({median:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)]});};
          requestAnimationFrame(frame);})`);
        const destination = routes.find(r => r.name !== route.name);
        const navigationMs = await browser.evaluate(`new Promise((resolve,reject)=>{
          const link=document.querySelector('[data-nav-href="${destination.path}"]')||document.querySelector('a[href="${destination.path}"]');
          if(!link){reject(Error('Missing real sidebar destination'));return;}const start=performance.now();link.click();
          const frame=()=>{if(${destination.ready}){resolve(performance.now()-start);return;}
            if(performance.now()-start>15000){reject(Error('Navigation deadline'));return;}requestAnimationFrame(frame);};requestAnimationFrame(frame);})`);
        const diagnostics = await browser.evaluate(`({requests:window.__communicationsRequests.length,
          expensiveEffects:[...document.querySelectorAll('.ff-team-chat *, .ff-earl-chat *')].filter(n=>{
            const c=getComputedStyle(n);return c.backdropFilter!=='none'||c.filter!=='none'}).length})`);
        assert.deepEqual(browser.exceptions, []);
        rows.push({ condition, route: route.name, round, readyMs, navigationMs, ...frameData, typingMedianMs: typing.median,
          typingP95Ms: typing.p95, ...diagnostics });
      } finally { await browser.close(); }
    }
  }
} finally { for (const server of Object.values(servers)) await new Promise(r => server.close(r)); }
const median = xs => xs.toSorted((a,b) => a-b)[Math.floor(xs.length/2)];
const summary = {};
for (const route of routes) for (const condition of conditions) {
  const samples = rows.filter(r => r.route === route.name && r.condition === condition);
  if (samples.length) summary[`${route.name}-${condition}`] = Object.fromEntries(
    ["readyMs", "navigationMs", "median", "p95", "typingMedianMs", "typingP95Ms", "longTasks", "requests"]
      .map(key => [key, +median(samples.map(s => s[key])).toFixed(2)]));
}
await writeFile(`${out}/${captureOnly ? "before-capture" : "performance"}.json`, JSON.stringify({
  methodology: "Three interleaved rounds per route/condition; cold isolated Chromium profiles, identical fictional API data, 1440x1000 viewport, 1.8-second real scroll workload and actual sidebar navigation. Production client builds; no backend, Claude, real network latency, or physical-device measurement.",
  baselineCheckpoint: "21b007d", rows, summary, screenshots,
}, null, 2));
console.log(JSON.stringify({ summary, screenshots }));
