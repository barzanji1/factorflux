// Same compiled UI/fictional financial dataset/browser conditions before & after.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const phase = process.argv[2];
const screenshotsOnly = process.argv.includes("--screenshots-only");
assert(["before", "after"].includes(phase));
const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const out = "generated-artifacts/dashboard-financial";
await mkdir(out, { recursive: true });
const source = await readFile("scripts/verify-accent-themes.mjs", "utf8");
const fixture = source.slice(source.indexOf("function fixtures() {"), source.indexOf("\nawait browser.command"));
assert(fixture.startsWith("function fixtures()"));
function financialFixture() {
  const previous = window.fetch.bind(window);
  const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
  const collected = [70000, 40000, 80000, 20000, 50000, 65000], funded = [50000, 40000, 60000, 25000, 30000, 45000];
  const agingAmounts = [10000, 35000, 30000, 15000, 10000], counts = [2, 9, 7, 5, 3];
  const analytics = {
    period: { start: "2026-07-01T00:00:00.000Z", end: "2026-12-05T12:00:00.000Z", timezone: "UTC", includesPartialMonth: true },
    totals: { invoiced: 407000, collected: 325000, confirmedAdvances: 250000, netReceivableCashFlow: 75000 },
    comparison: { currentMonth: "2026-11", previousMonth: "2026-10", currentCollected: 50000, previousCollected: 20000, collectedChangePercent: 150, currentInvoiced: 60000, previousInvoiced: 30000, invoicedChangePercent: 100 },
    collections: { applicationCount: 26, legacyClosedWithoutCashCount: 2, note: "Posted cash applications only; invoice statuses are not cash receipts." },
    portfolio: { total: 100000, invoiceCount: 26, segments: ["Dry van", "Reefer", "Flatbed", "Other"].map((label, i) => ({ key: label, label, amount: [40000, 30000, 20000, 10000][i], count: [10, 8, 6, 2][i], percent: [40, 30, 20, 10][i] })) },
    aging: { total: 100000, basis: "America/Denver funding calendar days; open funded AR, excluding chargebacks and write-offs.", buckets: ["Current", "1–30 days", "31–60 days", "61–90 days", "90+ days"].map((label, i) => ({ key: String(i), label, amount: agingAmounts[i], count: counts[i], percent: agingAmounts[i] / 1000 })) },
    cashFlow: months.map((month, i) => ({ month, collected: collected[i], confirmedAdvances: funded[i], net: collected[i] - funded[i] })),
    capital: { capacity: null, deployed: null, utilizationPercent: null, note: "A verified firm-capital capacity and deployed-capital source is not configured." },
  };
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    const response = await previous(input, init);
    if (url.pathname !== "/api/agent-dashboard/financial") return response;
    const data = await response.json();
    if (window.__emptyFinancial) {
      data.months = data.months.map(point => ({ ...point, invoiced: 0, collected: 0 }));
      data.analytics = { ...analytics, totals: { invoiced: 0, collected: 0, confirmedAdvances: 0, netReceivableCashFlow: 0 },
        comparison: { ...analytics.comparison, currentCollected: 0, previousCollected: 0, collectedChangePercent: null, currentInvoiced: 0, previousInvoiced: 0, invoicedChangePercent: null },
        collections: { applicationCount: 0, legacyClosedWithoutCashCount: 4, note: "4 closed-status invoices have no posted cash records. Status changes do not establish payment amounts or dates." },
        portfolio: { total: 0, invoiceCount: 0, segments: [] }, aging: { ...analytics.aging, total: 0, buckets: [] },
        cashFlow: months.map(month => ({ month, collected: 0, confirmedAdvances: 0, net: 0 })) };
    } else data.analytics = analytics;
    if (window.__capitalFinancial) data.analytics = { ...data.analytics, capital: window.__capitalFinancial };
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  };
}
const browser = await presenceBrowser({ origin });
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `${fixture};fixtures();(${financialFixture.toString()})();` });
const evaluate = browser.evaluate;
const screenshot = async name => writeFile(`${out}/${phase}-${name}.jpg`, await browser.screenshot());
const result = screenshotsOnly ? JSON.parse(await readFile(`${out}/${phase}.json`, "utf8")) : { phase, fixtures: true, runs: [] };
try {
  await browser.setViewport(1440, 1000);
  await browser.navigate(`${origin}/`);
  await browser.waitFor("!!document.querySelector('[data-testid=financial-overview] .recharts-surface')");
  await evaluate("new Promise(r=>setTimeout(r,1000))");
  result.desktop = await evaluate(`(()=>{const overview=document.querySelector('[data-testid=financial-overview]');return {
    overflow:document.documentElement.scrollWidth>innerWidth,overviewHeight:overview.getBoundingClientRect().height,
    charts:overview.querySelectorAll('.ff-neu-chart-card').length,blurred:[...overview.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length,
    kpis:[...document.querySelectorAll('.ff-neu-kpi-card')].map(e=>{const r=e.getBoundingClientRect();return [r.width,r.height]}),
    carousel:!!document.querySelector('.ff-neu-kpi-carousel'),nav:!!document.querySelector('.ff-neu-sidebar')};})()`);
  assert.equal(result.desktop.overflow, false); assert.equal(result.desktop.blurred, 0);
  await screenshot("desktop");
  for (let round = 0; !screenshotsOnly && round < 3; round++) {
    result.runs.push(await evaluate(`new Promise(resolve=>{
      const scroll=document.querySelector('.ff-neu-page-shell'),frames=[],longTasks=[];let warm=0,last;
      const observer=new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration)));observer.observe({type:'longtask'});
      function frame(now){if(last&&warm++>=30)frames.push(now-last);last=now;
        if(scroll)scroll.scrollTop=(scroll.scrollHeight-scroll.clientHeight)*(.5-Math.cos(warm/90*Math.PI*2)/2);
        const charts=[...document.querySelectorAll('.recharts-surface')],chart=charts[warm%Math.max(1,charts.length)];
        if(chart){const r=chart.getBoundingClientRect();chart.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.x+r.width*.6,clientY:r.y+r.height*.5}));}
        if(frames.length<180)return requestAnimationFrame(frame);
        observer.disconnect();if(scroll)scroll.scrollTop=0;frames.sort((a,b)=>a-b);
        resolve({median:frames[90],p95:frames[171],fps:1000/(frames.reduce((a,b)=>a+b,0)/frames.length),longTasks:longTasks.length});
      }requestAnimationFrame(frame);
    })`));
  }
  await evaluate(`document.querySelectorAll('.recharts-wrapper').forEach(chart=>chart.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body})))`);
  await evaluate("new Promise(r=>setTimeout(r,150))");
  await browser.setViewport(1440, 1450); await evaluate("new Promise(r=>setTimeout(r,250))"); await screenshot("overview");
  if (phase === "after") {
    for (const theme of ["rose-pink", "ember-orange", "crimson-red"]) {
      await evaluate(`document.documentElement.dataset.accentTheme='${theme}'`);
      await screenshot(theme);
    }
    await evaluate("document.documentElement.dataset.accentTheme='arctic-teal'");
  }
  await browser.setViewport(820, 1180); await evaluate("new Promise(r=>setTimeout(r,250))"); await screenshot("tablet");
  await browser.setViewport(390, 1000); await evaluate("new Promise(r=>setTimeout(r,250))");
  result.mobile = await evaluate("({overflow:document.documentElement.scrollWidth>innerWidth,charts:document.querySelectorAll('[data-testid=financial-overview] .ff-neu-chart-card').length})");
  assert.equal(result.mobile.overflow, false); await screenshot("mobile");
  if (phase === "after") {
    assert.equal(result.desktop.charts,6);
    const baseline=JSON.parse(await readFile(`${out}/before.json`,"utf8"));
    assert.equal(baseline.desktop.kpis.length,result.desktop.kpis.length);
    assert(result.desktop.kpis.every((box,i)=>box.every((size,j)=>Math.abs(size-baseline.desktop.kpis[i][j])<.01)));
    await browser.setViewport(390, 1180);
    await evaluate("const overview=document.querySelector('[data-testid=financial-overview]'),scroll=document.querySelector('.ff-neu-page-shell');scroll.scrollTop+=overview.getBoundingClientRect().top-300");
    await evaluate("new Promise(r=>setTimeout(r,150))");await screenshot("mobile-financial");
    await browser.setViewport(1440, 1100);
    const hover = async selector => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      const point=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return{x:r.x+r.width*.5,y:r.y+r.height*.5}})()`);
      await browser.command("Input.dispatchMouseEvent",{type:"mouseMoved",...point});
    };
    await hover(".ff-fin-collections .recharts-bar-rectangle rect");
    await browser.waitFor("document.querySelector('.ff-fin-collections .ff-fin-tooltip')?.textContent.includes('$70,000.00')");
    await hover(".ff-fin-invoiced .recharts-wrapper");
    await browser.waitFor("document.querySelector('.ff-fin-invoiced .ff-fin-tooltip')?.textContent.includes('Invoiced:')");
    await hover(".ff-fin-cash-chart .recharts-wrapper");
    await browser.waitFor("document.querySelector('.ff-fin-cash-chart .ff-fin-tooltip')?.textContent.includes('Net receivable cash flow:')");
    await evaluate("document.querySelector('.ff-fin-donut-wrap').scrollIntoView({block:'center'})");
    const piePoint=await evaluate(`(()=>{const p=document.querySelector('.ff-fin-donut-wrap .recharts-sector'),s=p.ownerSVGElement.getBoundingClientRect(),v=p.getPointAtLength(p.getTotalLength()*.18),q=new DOMPoint(v.x,v.y).matrixTransform(p.getScreenCTM());return{x:q.x*.92+(s.x+s.width*.5)*.08,y:q.y*.92+(s.y+s.height*.46)*.08}})()`);
    await browser.command("Input.dispatchMouseEvent",{type:"mouseMoved",...piePoint});
    await browser.waitFor("document.querySelector('.ff-fin-donut-wrap .ff-fin-tooltip')?.textContent.includes('$40,000.00') && document.querySelector('.ff-fin-donut-wrap .ff-fin-tooltip')?.textContent.includes('40.0%')");
    result.pointerTooltips = true;
    await evaluate("window.__emptyFinancial=true;window.dispatchEvent(new Event('focus'))");
    // Reuse actual refresh control, not a private React state override.
    await evaluate("document.querySelector('.ff-neu-dashboard-refresh').click()");
    await browser.waitFor("document.querySelector('[data-testid=financial-overview]').textContent.includes('4 closed')");
    await screenshot("empty");
    assert(!await evaluate("document.querySelector('[data-testid=financial-overview]').innerText.includes('NaN')"));
  }
  if (phase === "after") {
    for (const [capacity, deployed, percent] of [[100000,125000,125],[0,0,0],[100000,25000,90]]) {
      await browser.waitFor("!document.querySelector('.ff-neu-dashboard-refresh').disabled");
      const note = `Fictional boundary test only: ${capacity}/${percent}.`;
      await evaluate(`window.__emptyFinancial=false;window.__capitalFinancial=${JSON.stringify({capacity,deployed,utilizationPercent:percent,note})};document.querySelector('.ff-neu-dashboard-refresh').click()`);
      const expected = capacity > 0 && percent === 125
        ? "document.querySelector('.ff-fin-gauge')?.textContent.includes('125.0%')"
        : "!!document.querySelector('.ff-fin-gauge[aria-label^=\"Capital utilization unavailable\"]')";
      await browser.waitFor(`(${expected}) && document.querySelector('[data-testid=financial-overview]').textContent.includes(${JSON.stringify(note)})`);
    }
    result.capitalBoundaryGuards = true;
  }
  assert.equal(browser.exceptions.length, 0, JSON.stringify(browser.exceptions));
  result.exceptions = browser.exceptions;
  await writeFile(`${out}/${phase}.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  await writeFile(`${out}/${phase}-failure.json`, JSON.stringify({ error: String(error), exceptions: browser.exceptions, text: await evaluate("document.body.innerText") }, null, 2));
  await screenshot("failure"); throw error;
} finally { await browser.close(); }
