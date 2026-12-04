// Authorized, read-only production-frontend comparison. No API payloads,
// credentials, cookies or profile data are persisted in the benchmark report.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const base = process.env.DASHBOARD_VERIFY_URL;
assert(base && process.env.DEV_ADMIN_EMAIL && process.env.DEV_ADMIN_PASSWORD);
const out = "generated-artifacts/arctic-speed";
await mkdir(out, { recursive: true });
const prototype = execFileSync("git", ["show", "checkpoints/pre-arctic-speed-20261204T223150Z:client/src/pages/dashboard-arctic.css"], { encoding: "utf8" });
const optimized = await readFile("client/src/pages/dashboard-arctic.css", "utf8");
const materials = { original: "", prototype, optimized };
const browser = await presenceBrowser({ origin: base });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = browser.evaluate;
try {
  await browser.setViewport(1440, 1000);
  await browser.navigate(`${base}/login`);
  await browser.waitFor("!!document.querySelector('#ff-login-email')");
  await evaluate(`(()=>{
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    for(const [selector,value] of ${JSON.stringify([["#ff-login-email", process.env.DEV_ADMIN_EMAIL], ["#ff-login-password", process.env.DEV_ADMIN_PASSWORD]])}){
      const node=document.querySelector(selector);set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));
    }})()`);
  await pause(100);
  await evaluate("document.querySelector('.ff-login-submit').click()");
  const ready = "location.pathname==='/'&&!document.querySelector('.ff-login-gateway')&&!!document.querySelector('[data-testid=\"agent-dashboard\"]:not([data-dashboard-loading])')&&document.querySelectorAll('.ff-neu-chart-card .recharts-surface').length>=2";
  await browser.waitFor(ready, 40_000);
  await pause(3500);
  // Remove only the compiled local material layer, leaving all production JS,
  // shared styles, data and route geometry untouched for the three conditions.
  await evaluate(`(()=>{
    for(const sheet of document.styleSheets){
      try { for(let i=sheet.cssRules.length-1;i>=0;i--){
        if(sheet.cssRules[i].name==='ff-arctic-dashboard')sheet.deleteRule(i);
      }} catch(e) { if(e.name!=='SecurityError')throw e; }
    }
    const style=document.createElement('style');style.id='benchmark-material';document.head.append(style);
  })()`);
  const setMaterial = async name => {
    await evaluate(`document.querySelector('#benchmark-material').textContent=${JSON.stringify(materials[name])}`);
    await pause(350);
  };
  const geometry = () => evaluate(`(()=>{
    const paint=s=>{const n=document.querySelector(s),c=getComputedStyle(n);
      return {background:c.backgroundImage,color:c.backgroundColor,shadow:c.boxShadow,filter:c.filter,blur:c.backdropFilter};};
    const all=[...document.querySelectorAll('.ff-arctic-dashboard *')];
    const rect=n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(v=>Math.round(v*10)/10)};
    return {charts:[...document.querySelectorAll('.ff-neu-chart-card')].map(rect),
      kpiSizes:[...document.querySelectorAll('.ff-neu-kpi-set:first-child .ff-neu-kpi-card')].map(n=>rect(n).slice(2)),
      overflow:document.documentElement.scrollWidth>innerWidth,
      paint:{card:paint('.ff-neu-kpi-card'),chart:paint('.ff-neu-chart-card'),search:paint('.ff-neu-top-search')},
      effects:all.filter(n=>{const c=getComputedStyle(n);return c.backdropFilter!=='none'||c.filter!=='none'||c.willChange!=='auto'})
        .map(n=>{const c=getComputedStyle(n);return {class:n.getAttribute('class')?.slice(0,160),blur:c.backdropFilter,filter:c.filter,willChange:c.willChange}})};
  })()`);
  const screenshots = {};
  for (const [width, height, label] of [[1440, 1000, "desktop"], [1024, 694, "reference"], [390, 844, "mobile"]]) {
    await browser.setViewport(width, height);
    screenshots[label] = {};
    for (const material of ["original", "prototype", "optimized"]) {
      await setMaterial(material);
      await evaluate("document.querySelector('.ff-neu-page-shell').scrollTop=0");
      screenshots[label][material] = await geometry();
      assert(!screenshots[label][material].overflow, `${label} ${material}: overflow`);
      if (material !== "original") for (const surface of ["card", "chart", "search"]) {
        assert.match(screenshots[label][material].paint[surface].background, /gradient/, `${material} ${surface}: glass paint was overridden`);
      }
      await writeFile(`${out}/${material}-${label}.jpg`, await browser.screenshot());
    }
    assert.deepEqual(screenshots[label].optimized.charts, screenshots[label].prototype.charts, `${label}: chart geometry changed`);
    assert.deepEqual(screenshots[label].optimized.kpiSizes, screenshots[label].prototype.kpiSizes, `${label}: KPI geometry changed`);
  }
  await browser.setViewport(1440, 1000);
  const samples = [];
  for (const scenario of ["scroll", "carousel", "chart"]) {
    // Rotate ordering to distribute warmup/background work equally.
    for (let round = 0; round < 3; round++) {
      for (const material of [
        ["original", "prototype", "optimized"],
        ["optimized", "original", "prototype"],
        ["prototype", "optimized", "original"],
      ][round]) {
        await setMaterial(material);
        const result = await evaluate(`new Promise(resolve=>{
          const scenario=${JSON.stringify(scenario)},scroller=document.querySelector('.ff-neu-page-shell');
          scroller.scrollTop=0;
          const track=document.querySelector('.ff-neu-kpi-track');
          const firstTransform=track.style.transform;
          const chart=document.querySelector('.ff-neu-chart-card .recharts-wrapper');
          if(scenario==='chart')chart.scrollIntoView({block:'center'});
          const frames=[],longTasks=[],shifts=[];
          const tasks=new PerformanceObserver(l=>longTasks.push(...l.getEntries().map(e=>e.duration)));
          const layout=new PerformanceObserver(l=>shifts.push(...l.getEntries().filter(e=>!e.hadRecentInput).map(e=>e.value)));
          tasks.observe({type:'longtask',buffered:false});layout.observe({type:'layout-shift',buffered:false});
          let start,last,tooltipSeen=false;
          function frame(now){
            if(start===undefined){start=last=now;requestAnimationFrame(frame);return;}
            frames.push(now-last);last=now;
            const p=Math.min((now-start)/2500,1);
            if(scenario==='scroll')scroller.scrollTop=(scroller.scrollHeight-scroller.clientHeight)*(0.5-Math.cos(p*2*Math.PI)/2);
            if(scenario==='chart'){
              const r=chart.getBoundingClientRect();
              chart.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+60+(r.width-100)*p,clientY:r.top+r.height*.5,view:window}));
              tooltipSeen ||= [...document.querySelectorAll('.recharts-tooltip-wrapper')].some(n=>getComputedStyle(n).visibility==='visible');
            }
            if(p<1){requestAnimationFrame(frame);return;}
            setTimeout(()=>{
              tasks.disconnect();layout.disconnect();frames.sort((a,b)=>a-b);
              resolve({duration:now-start,frames:frames.length,intervals:frames,p50:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],
                max:frames.at(-1),over32ms:frames.filter(n=>n>32).length,longTasks:longTasks.length,
                longTaskMs:longTasks.reduce((a,b)=>a+b,0),layoutShift:shifts.reduce((a,b)=>a+b,0),
                carouselMoved:track.style.transform!==firstTransform,tooltipSeen});
              chart.dispatchEvent(new MouseEvent('mouseleave',{bubbles:true}));scroller.scrollTop=0;
            },80);
          }requestAnimationFrame(frame);
        })`);
        if (scenario === "carousel") assert(result.carouselMoved, `${material}: carousel stopped`);
        if (scenario === "chart") assert(result.tooltipSeen, `${material}: tooltip was not exercised`);
        samples.push({ scenario, round, material, ...result });
      }
    }
  }
  // Warm navigation chunks once, then alternate materials with real anchor
  // clicks, route-ready and populated chart endpoints. No mocked network.
  const navigate = async href => {
    const result = await evaluate(`new Promise((resolve,reject)=>{
      const target=${JSON.stringify(href)},start=performance.now();
      const anchor=[...document.querySelectorAll('a[href]')].find(n=>n.getAttribute('href')===target);
      if(!anchor){reject(Error('Navigation anchor missing'));return;}
      let routeMs=null;
      const timer=setTimeout(()=>reject(Error('Route readiness timeout')),15000);
      function frame(){
        if(location.pathname===target&&routeMs===null)routeMs=performance.now()-start;
        const ready=target==='/'?${ready}:
          location.pathname===target&&!document.querySelector('[data-testid="agent-dashboard"]')&&!!document.querySelector('[role="tablist"]');
        if(ready){clearTimeout(timer);resolve({routeMs,readyMs:performance.now()-start});return;}
        requestAnimationFrame(frame);
      }requestAnimationFrame(frame);anchor.click();
    })`);
    return result;
  };
  await navigate("/reports");
  await navigate("/");
  await pause(800);
  const navigation = [];
  for (let round = 0; round < 3; round++) {
    for (const material of [["original", "prototype", "optimized"], ["optimized", "original", "prototype"], ["prototype", "optimized", "original"]][round]) {
      await setMaterial(material);
      const away = await navigate("/reports");
      await pause(150);
      const reports = await evaluate(`(()=>{
        const n=document.querySelector('.ff-neu-top-search'),c=getComputedStyle(n);
        return {marker:!!document.querySelector('.ff-arctic-dashboard'),background:c.backgroundImage,color:c.backgroundColor,shadow:c.boxShadow};
      })()`);
      assert(!reports.marker);
      const back = await navigate("/");
      await pause(300);
      navigation.push({ material, round, away, back, reports });
    }
  }
  const reports = navigation.map(n => n.reports);
  assert(reports.every(r => JSON.stringify(r) === JSON.stringify(reports[0])), "Material leaked to Reports");
  await setMaterial("optimized");
  const interactions = await evaluate(`(()=>{
    const search=document.querySelector('.ff-neu-top-search');
    search.focus();const focusBlur=getComputedStyle(search).backdropFilter;search.blur();
    const track=document.querySelector('.ff-neu-kpi-track'),before=track.style.transform;
    document.querySelector('.ff-neu-kpi-arrow.right').click();
    const arrowMoved=before!==track.style.transform;
    const carousel=document.querySelector('.ff-neu-kpi-carousel'),prior=track.style.transform;
    carousel.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    const keyboardMoved=prior!==track.style.transform;
    return {focusBlur,arrowMoved,keyboardMoved};
  })()`);
  assert.equal(interactions.focusBlur, "none");
  assert(interactions.arrowMoved && interactions.keyboardMoved, "KPI controls stopped responding");
  const summary = {};
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  for (const scenario of ["scroll", "carousel", "chart"]) {
    summary[scenario] = {};
    for (const material of Object.keys(materials)) {
      const runs = samples.filter(s => s.scenario === scenario && s.material === material);
      const intervals = runs.flatMap(r => r.intervals).sort((a, b) => a - b);
      summary[scenario][material] = {
        p50: intervals[Math.floor(intervals.length * .5)], p95: intervals[Math.floor(intervals.length * .95)],
        fps: runs.reduce((s, r) => s + r.frames, 0) * 1000 / runs.reduce((s, r) => s + r.duration, 0),
        longTasks: runs.reduce((s, r) => s + r.longTasks, 0),
        layoutShift: runs.reduce((s, r) => s + r.layoutShift, 0),
      };
    }
  }
  summary.navigation = Object.fromEntries(Object.keys(materials).map(material => {
    const runs = navigation.filter(n => n.material === material);
    return [material, {
      toReportsMs: median(runs.map(n => n.away.readyMs)),
      dashboardRouteMs: median(runs.map(n => n.back.routeMs)),
      toDashboardMs: median(runs.map(n => n.back.readyMs)),
    }];
  }));
  const result = { conditions: "Same production-built JS, same signed-in browser/data/geometry; original/prototype/optimized CSS rotated across three rounds; 2.5-second rAF scroll/carousel/chart-hover samples; warm actual-link navigation; 1440x1000 headless Chromium, no CPU/network throttling; development API; remote HTTPS blocked equally", summary, samples, navigation, screenshots, interactions, exceptions: browser.exceptions };
  // Retain completed measurements even if a subsequent interaction assertion
  // fails; never silently lose or rerun evidence to obtain a favorable sample.
  await writeFile(`${out}/measurements.json`, JSON.stringify(result, null, 2));
  await evaluate("document.querySelector('.ff-action-front-button').click()");
  await browser.waitFor(`!!document.querySelector('.ff-action-card.is-flipped[aria-busy="false"]')`);
  await evaluate("document.querySelector('.ff-action-card.is-flipped .ff-action-close').click()");
  await browser.waitFor(`!document.querySelector('.ff-action-card.is-flipped')&&!!document.querySelector('.ff-action-card[aria-busy="false"]')`);
  interactions.actionCardOpenedAndClosed = true;
  await writeFile(`${out}/measurements.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ summary, effects: screenshots.desktop.optimized.effects, exceptions: browser.exceptions }, null, 2));
} finally {
  await browser.close();
}
