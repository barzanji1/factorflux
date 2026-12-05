// Interleaved local production-frontend runs against the SAME Preview backend.
// This measures frontend overhead, not production-network or native-device speed.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const fixtures = JSON.parse(await readFile("generated-artifacts/access-browser-fixtures.json", "utf8"));
const host = new URL(`https://${process.env.REPLIT_DEV_DOMAIN}`).hostname;
const out = "generated-artifacts/unified-access/benchmark";
await mkdir(out, { recursive: true });
const rows = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
for (let round = 0; round < 5; round++) {
  for (const condition of round % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"]) {
    const base = `http://${host}:${condition === "baseline" ? 3001 : 3000}`;
    const browser = await presenceBrowser({ origin: base });
    const evaluate = browser.evaluate;
    try {
      await browser.setViewport(1440, 1000);
      await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.__entryMetrics={requests:[],shifts:0};
        const originalFetch=window.fetch.bind(window);
        window.fetch=async(...args)=>{const started=performance.now();const response=await originalFetch(...args);
          if(String(args[0]).split('?')[0]==='/api/auth/login')window.__entryMetrics.authApiMs=performance.now()-started;
          return response;};
        const observer=new MutationObserver(()=>{if(document.querySelector('#ff-login-email')){
          window.__entryMetrics.loginFormMs=performance.now();observer.disconnect();}});
        observer.observe(document,{childList:true,subtree:true});
        new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.__entryMetrics.shifts+=e.value;}).observe({type:'layout-shift',buffered:true});
      ` });
      await browser.navigate(`${base}/login`);
      await browser.waitFor("!!document.querySelector('#ff-login-email')");
      if (!round) await writeFile(`${out}/${condition}-login.jpg`, await browser.screenshot());
      await evaluate(`(()=>{
        const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
        for(const [selector,value] of ${JSON.stringify([["#ff-login-email", fixtures.email], ["#ff-login-password", fixtures.password]])}){
          const node=document.querySelector(selector);setter.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));
        }})()`);
      await pause(80);
      const login = await evaluate(`new Promise((resolve,reject)=>{
        const started=performance.now();document.querySelector('.ff-login-submit').click();
        const sample=()=>{if(location.pathname==='/'&&!document.querySelector('.ff-login-gateway')&&document.querySelector('[data-testid="agent-dashboard"]:not([data-dashboard-loading])')){
          resolve({loginToDashboardMs:performance.now()-started,authApiMs:window.__entryMetrics.authApiMs,formReadyMs:window.__entryMetrics.loginFormMs,shifts:window.__entryMetrics.shifts});return;
        }if(performance.now()-started>30000){reject(Error('Login deadline exceeded'));return;}requestAnimationFrame(sample);};requestAnimationFrame(sample);})`);
      await pause(700);
      const frames = await evaluate(`new Promise(resolve=>{
        const times=[];let last=performance.now();const sample=now=>{times.push(now-last);last=now;if(times.length<121)requestAnimationFrame(sample);else resolve(times.slice(1));};requestAnimationFrame(sample);})`);
      const resources = await evaluate(`performance.getEntriesByType('resource').filter(r=>new URL(r.name).origin===location.origin&&/\\.(?:js|css)(?:$|\\?)/.test(r.name)).reduce((a,r)=>({requests:a.requests+1,decodedBytes:a.decodedBytes+r.decodedBodySize}),{requests:0,decodedBytes:0})`);
      if (!round) await writeFile(`${out}/${condition}-dashboard.jpg`, await browser.screenshot());
      const navigation = await evaluate(`new Promise((resolve,reject)=>{
        const node=document.querySelector('a[href="/reports"]');if(!node){reject(Error('Missing reports navigation'));return;}
        const started=performance.now();node.click();const sample=()=>{if(location.pathname==='/reports'&&[...document.querySelectorAll('h1')].some(n=>n.textContent.trim()==='Reports')){
          resolve(performance.now()-started);return;}if(performance.now()-started>30000){reject(Error('Navigation deadline exceeded'));return;}requestAnimationFrame(sample);};requestAnimationFrame(sample);})`);
      const sorted = frames.toSorted((a, b) => a - b);
      rows.push({ condition, round, ...login, navigationMs: navigation, frameMedianMs: sorted[60], frameP95Ms: sorted[114], resources });
    } finally { await browser.close(); }
  }
}
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const summary = Object.fromEntries(["baseline", "candidate"].map(condition => {
  const subset = rows.filter(row => row.condition === condition);
  return [condition, {
    ...Object.fromEntries(["formReadyMs", "authApiMs", "loginToDashboardMs", "navigationMs", "frameMedianMs", "frameP95Ms"].map(key => [key, Number(median(subset.map(row => row[key])).toFixed(2))])),
    loginP95Ms: Math.max(...subset.map(row => row.loginToDashboardMs)),
    navigationP95Ms: Math.max(...subset.map(row => row.navigationMs)),
  }];
}));
await writeFile(`${out}/results.json`, JSON.stringify({ environment: "Local compiled frontend; identical live Preview backend and fictional staff; five interleaved cold Chromium profiles per condition; blocked third-party requests; not a full-stack or physical-device benchmark.", rows, summary }, null, 2));
assert(rows.length === 10);
console.log(JSON.stringify(summary));
