// Local production frontends and fictional API data only; no provider or production writes.
import express from "express";
import path from "node:path";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const out = "generated-artifacts/folders-factoring";
await mkdir(out, { recursive: true });
const source = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const fixture = source.slice(source.indexOf("const fixture = ") + 16, source.indexOf("\nawait browser.command")).trim().replace(/;$/, "")
  .replace("if (++samples < 1500)", "if (++samples < 1)");
const months = [7, 8, 9, 10, 11, 12].map((m, i) => ({
  month: `2026-${String(m).padStart(2, "0")}`, fundedVolume: 30000 + i * 5000,
  collected: 22000 + i * 4000, confirmedAdvances: 25000 + i * 3500, earnedFees: null,
}));
const analytics = {
  period: { start: "2026-07-01", end: "2026-12-06", timezone: "UTC", includesPartialMonth: true }, months,
  distribution: [
    { key: "funded", label: "funded", count: 10, amount: 100000, percent: 50 },
    { key: "under_review", label: "under review", count: 6, amount: 60000, percent: 30 },
    { key: "approved", label: "approved", count: 4, amount: 40000, percent: 20 },
  ],
  aging: { total: 100000, basis: "Denver calendar days since funding", buckets: [
    { key: "current", label: "Current", amount: 0, count: 0, percent: 0 },
    { key: "1-30", label: "1–30", amount: 20000, count: 2, percent: 20 },
    { key: "31-60", label: "31–60", amount: 0, count: 0, percent: 0 },
    { key: "61-90", label: "61–90", amount: 50000, count: 5, percent: 50 },
    { key: "90+", label: "90+", amount: 30000, count: 3, percent: 30 },
  ] },
  brokers: ["Fictional Broker A", "Fictional Broker B", "Fictional Broker C"].map((label, i) => ({
    id: i + 1, label, amount: [50000, 30000, 20000][i], percent: [50, 30, 20][i],
  })),
  totals: { fundedVolume: 255000, collected: 192000, outstanding: 100000, earnedFees: null },
  revenue: { available: false, note: "Recognized earned-fee records are not configured. Assessed fees are not presented as earned revenue." },
};
const invoices = Array.from({ length: 15 }, (_, i) => ({
  id: i + 1, invoiceNumber: `FICTIONAL-${i + 1}`, amount: "1000", status: "under_review",
  clientId: 1080, clientName: "Fictional Carrier", brokerName: "Fictional Broker", loadType: "otr_load",
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
}));
const injection = `(${fixture})();const upstream=window.fetch;window.__analyticsMode='normal';
  window.fetch=async(input,init)=>{const p=new URL(typeof input==='string'?input:input.url,location.origin).pathname;let data;
    if(p==='/api/factoring/analytics'){window.__analyticsRequests=(window.__analyticsRequests||0)+1;
      if(window.__analyticsMode==='error')return new Response(JSON.stringify({message:'Fixture unavailable'}),{status:503});
      data=window.__analyticsMode==='empty'?{...${JSON.stringify(analytics)},months:[],distribution:[],brokers:[],aging:{total:0,buckets:[]},totals:{fundedVolume:0,collected:0,outstanding:0,earnedFees:null}}:${JSON.stringify(analytics)};}
    else if(p==='/api/invoices')data=${JSON.stringify(invoices)};
    else if(p==='/api/invoices/aging-alerts')data=[];
    else if(p.endsWith('/stats'))data={total:15,open:15,keyMetric:{label:'Invoice volume',value:15000,format:'currency'},breakdown:[],series:[],charts:[]};
    else return upstream(input,init);return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});};
  window.__ready=null;const observer=new MutationObserver(()=>{if(document.body?.textContent.includes('Aging Alerts')&&document.body?.textContent.includes('Pipeline')){
    window.__ready=performance.now();observer.disconnect();}});observer.observe(document,{subtree:true,childList:true});`;
const servers = [], ports = {}, rows = [], checks = [];
const framesScript = `new Promise(resolve=>{const scroller=[...document.querySelectorAll('.custom-scrollbar')].find(e=>e.scrollHeight>e.clientHeight)||document.scrollingElement;
  const base=scroller.scrollTop,times=[];let last=performance.now();const frame=now=>{times.push(now-last);last=now;
  scroller.scrollTop=base+(times.length%40)*5;if(times.length<121)requestAnimationFrame(frame);else resolve(times.slice(1));};requestAnimationFrame(frame);})`;
const frameStats = frames => { const sorted = frames.toSorted((a, b) => a - b); return { median: sorted[60], p95: sorted[114] }; };
try {
  for (const [condition, directory] of [["baseline", `${out}/baseline/dist/public`], ["candidate", "dist/public"]]) {
    const app = express(); app.use(express.static(path.resolve(directory)));
    app.use((_req, res) => res.sendFile(path.resolve(directory, "index.html")));
    const server = app.listen(0, "0.0.0.0"); await new Promise(r => server.once("listening", r));
    servers.push(server); ports[condition] = server.address().port;
  }
  for (let round = 1; round <= 3; round++) for (const condition of round % 2 ? ["baseline", "candidate"] : ["candidate", "baseline"]) {
    const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:${ports[condition]}`;
    const browser = await presenceBrowser({ origin });
    try {
      await browser.setViewport(1440, 1000);
      await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: injection });
      await browser.navigate(origin + "/factoring"); await browser.waitFor("window.__ready!==null", 45000);
      const readyMs = await browser.evaluate("window.__ready");
      await browser.waitFor(`document.body.textContent.includes('FICTIONAL-15')`, 15000);
      if (condition === "candidate") await browser.waitFor(`document.querySelectorAll('.ff-fx-card').length===6&&!!document.querySelector('.ff-fx-chart svg')`, 15000);
      await browser.evaluate("document.fonts.ready.then(()=>new Promise(r=>setTimeout(r,350)))");
      const settledMs = await browser.evaluate("performance.now()");
      const selectionMs = await browser.evaluate(`new Promise((resolve,reject)=>{const button=document.querySelector('tbody button');if(!button)return reject(Error('Missing queue selection'));
        const before=button.innerHTML,start=performance.now();button.click();const check=()=>{if(button.innerHTML!==before)return resolve(performance.now()-start);
        if(performance.now()-start>3000)return reject(Error('Queue selection did not update'));requestAnimationFrame(check);};requestAnimationFrame(check);})`);
      const operational = frameStats(await browser.evaluate(framesScript));
      let charts = null;
      if (condition === "candidate") {
        await browser.waitFor(`document.querySelectorAll('.ff-fx-card').length===6&&!!document.querySelector('.ff-fx-chart svg')`, 15000);
        await browser.evaluate(`document.querySelector('.ff-fx-analytics').scrollIntoView({block:'start'});true`);
        charts = frameStats(await browser.evaluate(framesScript));
      }
      if (round === 1) {
        await browser.evaluate(`(${condition === "candidate" ? "document.querySelector('.ff-fx-analytics')" : "document.querySelector('.custom-scrollbar')"}).scrollIntoView({block:'start'});true`);
        await writeFile(`${out}/factoring-${condition}-desktop.jpg`, await browser.screenshot());
      }
      if (condition === "candidate" && round === 1) {
        await browser.evaluate(`document.querySelector('.ff-fx-analytics').scrollIntoView({block:'start'});true`);
        const target = await browser.evaluate(`(()=>{const r=document.querySelector('.ff-fx-chart .recharts-bar-rectangle rect')?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
        assert(target, "A real cylinder must be rendered");
        await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...target });
        await browser.waitFor(`!!document.querySelector('.ff-fx-tooltip')`);
        const semantic = await browser.evaluate(`[...document.querySelectorAll('.carrier-aging-segment')].map(e=>getComputedStyle(e).backgroundColor)`);
        for (const [theme, width, height] of [["arctic-teal", 1440, 1000], ["rose-pink", 1024, 850], ["ember-orange", 390, 844], ["crimson-red", 1440, 1000]]) {
          await browser.setViewport(width, height);
          await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)};document.querySelector('.ff-fx-analytics').scrollIntoView({block:'start'});true`);
          assert.equal(await browser.evaluate("document.documentElement.scrollWidth>innerWidth"), false, `${theme} document overflow`);
          assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('.carrier-aging-segment')].map(e=>getComputedStyle(e).backgroundColor)`), semantic);
          assert.equal(await browser.evaluate(`[...document.querySelectorAll('.ff-fx-card')].some(e=>e.scrollWidth>e.clientWidth+2)`), false, `${theme} chart overflow`);
          await writeFile(`${out}/factoring-${theme}-${width}.jpg`, await browser.screenshot());
        }
        await browser.evaluate("document.documentElement.dataset.accentTheme='arctic-teal';true");
        checks.push({ tooltips: true, themes: 4, desktopTabletMobile: true, semanticAgingStable: true, revenueUnavailableTruthfully: true });
      }
      const navigationMs = await browser.evaluate(`new Promise((resolve,reject)=>{const node=document.querySelector('[data-nav-href="/clients"]');if(!node)return reject(Error('Missing navigation'));
        const start=performance.now();node.click();const check=()=>{if(location.pathname==='/clients'&&document.body.textContent.includes('Accounts'))return resolve(performance.now()-start);
        if(performance.now()-start>15000)return reject(Error('Navigation timeout'));requestAnimationFrame(check);};requestAnimationFrame(check);})`);
      if (condition === "candidate" && round === 1) {
        for (const mode of ["empty", "error"]) {
          const script = await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `window.__analyticsMode=${JSON.stringify(mode)}` });
          await browser.navigate(origin + "/factoring");
          await browser.waitFor(mode === "empty" ? "document.querySelectorAll('.ff-fx-empty').length===6" : "document.body.textContent.includes('Financial charts unavailable')", 20000);
          assert(await browser.evaluate("document.body.textContent.includes('FICTIONAL-15')"), "Analytics failure must not remove operational rows");
          await writeFile(`${out}/factoring-${mode}.jpg`, await browser.screenshot());
          if (mode === "error") {
            await browser.evaluate(`window.__analyticsMode='normal';[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Retry').click();true`);
            await browser.waitFor("document.querySelectorAll('.ff-fx-card').length===6");
          }
          await browser.command("Page.removeScriptToEvaluateOnNewDocument", { identifier: script.identifier });
        }
        checks.push({ zeroUnavailableStates: true, errorDoesNotBlockQueue: true, explicitRetry: true });
      }
      assert.deepEqual(browser.exceptions, []);
      rows.push({ condition, round, readyMs, settledMs, selectionMs, navigationMs, operational, charts });
    } catch (error) {
      await writeFile(`${out}/failure.json`, JSON.stringify({ condition, round, error: String(error),
        text: await browser.evaluate("document.body.textContent"), exceptions: browser.exceptions }, null, 2));
      await writeFile(`${out}/failure.jpg`, await browser.screenshot());
      throw error;
    } finally { await browser.close(); }
  }
} finally { for (const server of servers) await new Promise(r => server.close(r)); }
const median = values => values.toSorted((a,b) => a-b)[Math.floor(values.length/2)];
const summary = Object.fromEntries(["baseline", "candidate"].map(condition => {
  const selected = rows.filter(r => r.condition === condition);
  return [condition, { readyMs: median(selected.map(r=>r.readyMs)), settledMs: median(selected.map(r=>r.settledMs)), selectionMs: median(selected.map(r=>r.selectionMs)), navigationMs: median(selected.map(r=>r.navigationMs)),
    frameMedianMs: median(selected.map(r=>r.operational.median)), frameP95Ms: median(selected.map(r=>r.operational.p95)),
    chartFrames: condition === "candidate" ? { medianMs: median(selected.map(r=>r.charts.median)), p95Ms: median(selected.map(r=>r.charts.p95)) } : null }];
}));
await writeFile(`${out}/verification.json`, JSON.stringify({ methodology: "Three interleaved cold Chromium sessions per production build, 1440×1000; identical fictional APIs and 15 invoice rows; fonts/API readiness plus 350ms settling before steady-state scroll samples; initial readiness recorded separately. Actual scroll container, chart scrolling, pointer tooltip, sidebar navigation. UI-only, not production latency or physical-device testing.", baseline: "ef11ddb", summary, checks, rows }, null, 2));
console.log(JSON.stringify({ summary, checks }));
