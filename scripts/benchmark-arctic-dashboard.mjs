// Real, authorized production-build dashboard. Save paint metrics, not API data
// or credentials. Run before/after under the same viewport/browser conditions.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const phase = process.argv[2];
assert(["before", "after"].includes(phase));
const base = process.env.DASHBOARD_VERIFY_URL;
assert(base && process.env.DEV_ADMIN_EMAIL && process.env.DEV_ADMIN_PASSWORD);
const out = "generated-artifacts/arctic-dashboard";
await mkdir(out, { recursive: true });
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
  await browser.waitFor(`location.pathname==='/'&&!document.querySelector('.ff-login-gateway')&&!!document.querySelector('[data-testid="agent-dashboard"]:not([data-dashboard-loading])')`, 40_000);
  await pause(2200);
  const geometry = () => evaluate(`(()=>{
    const rect=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*10)/10)};
    const paint=s=>{const n=document.querySelector(s);if(!n)return null;const c=getComputedStyle(n);
      return {image:c.backgroundImage,radius:c.borderRadius,shadow:c.boxShadow,blur:c.backdropFilter};};
    return {kpis:[...document.querySelectorAll('.ff-neu-kpi-card')].map(rect),
      charts:[...document.querySelectorAll('.ff-neu-chart-card')].map(rect),
      paint:{search:paint('.ff-neu-top-search'),card:paint('.ff-neu-kpi-card'),chart:paint('.ff-neu-chart-card')},
      viewport:[innerWidth,innerHeight],overflow:document.documentElement.scrollWidth>innerWidth,
      arctic:!!document.querySelector('.ff-arctic-dashboard'),
      continuousAnimations:document.getAnimations().filter(a=>a.effect?.getTiming().iterations===Infinity&&a.playState==='running').length,
      blurred:[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length};
  })()`);
  const desktop = await geometry();
  if (phase === "after" && process.env.DASHBOARD_INSPECT !== "1") {
    for (const surface of ["search", "card", "chart"]) {
      assert.match(desktop.paint[surface].image, /linear-gradient/, `${surface}: legacy flat background overrode glass`);
      assert.notEqual(desktop.paint[surface].shadow, "none", `${surface}: metallic edge paint was overridden`);
    }
  }
  if (process.env.DASHBOARD_INSPECT === "1") console.log(JSON.stringify(await evaluate(`(()=>{
    const target=document.querySelector('.ff-neu-kpi-card'),out=[];
    out.push({ancestors:[...document.querySelectorAll('.ff-neu-top-search')].map(e=>({inArctic:!!e.closest('.ff-arctic-dashboard'),visible:e.getBoundingClientRect().height>0,ancestors:[e.parentElement,e.parentElement.parentElement,e.parentElement.parentElement.parentElement].map(n=>n.className)})),
      inlineCard:target.getAttribute('style'),inlineSearch:document.querySelector('.ff-neu-top-search').getAttribute('style')});
    function walk(rules){for(const r of rules){
      if(r.selectorText){try{if(target.matches(r.selectorText)&&(r.style.background||r.style.boxShadow))out.push({selector:r.selectorText,background:r.style.background,shadow:r.style.boxShadow});}catch{}}
      if(r.cssRules)walk(r.cssRules);
    }}for(const s of document.styleSheets){try{walk(s.cssRules)}catch{}}
    return out;
  })()`)));
  await writeFile(`${out}/${phase}-desktop.jpg`, await browser.screenshot());
  const samples = [];
  const sweep = () => evaluate(`new Promise(resolve=>{
      const scroller=document.querySelector('.ff-neu-page-shell');
      const start=performance.now(),frames=[],longTasks=[],shifts=[];
      let last=start;
      const tasks=new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration)));
      tasks.observe({type:'longtask',buffered:false});
      const layout=new PerformanceObserver(list=>shifts.push(...list.getEntries().filter(e=>!e.hadRecentInput).map(e=>e.value)));
      layout.observe({type:'layout-shift',buffered:false});
      function frame(now){
        frames.push(now-last);last=now;
        const progress=Math.min((now-start)/3000,1);
        scroller.scrollTop=(scroller.scrollHeight-scroller.clientHeight)*(0.5-Math.cos(progress*2*Math.PI)/2);
        if(progress<1){requestAnimationFrame(frame);return;}
        setTimeout(()=>{tasks.disconnect();layout.disconnect();scroller.scrollTop=0;
          frames.sort((a,b)=>a-b);
          resolve({duration:now-start,frames:frames.length,p50:frames[Math.floor(frames.length*.5)],
            p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1),
            over32ms:frames.filter(n=>n>32).length,longTaskCount:longTasks.length,
            longTaskTotal:longTasks.reduce((a,b)=>a+b,0),layoutShift:shifts.reduce((a,b)=>a+b,0)});
        },60);
      }requestAnimationFrame(frame);
    })`);
  for (let round = 0; round < (process.env.DASHBOARD_INSPECT === "1" ? 0 : 3); round++) {
    samples.push(await sweep());
    await pause(250);
  }
  const paired = [];
  if (phase === "after" && process.env.DASHBOARD_INSPECT !== "1") {
    // Same live DOM, data, fonts and browser: alternate skin on/off to separate
    // material cost from initial data/rendering and across-run machine noise.
    for (const glass of [false, true, true, false, false, true]) {
      await evaluate(`document.querySelector('.ff-neu-app-shell.ff-financial-dashboard-shell').classList.toggle('ff-arctic-dashboard',${glass})`);
      await pause(200);
      paired.push({ glass, ...await sweep() });
    }
  }
  // Existing KPI carousel must still scroll; do not click operational links.
  const carousel = await evaluate(`(()=>{
    const cards=[...document.querySelectorAll('.ff-neu-kpi-card')];
    let n=cards[0]?.parentElement;while(n&&n.scrollWidth<=n.clientWidth+4)n=n.parentElement;
    if(!n)return null;
    n.scrollLeft=0;window.__arcticCarousel=n;return {width:n.clientWidth,total:n.scrollWidth};
  })()`);
  assert(carousel && carousel.total > carousel.width, "KPI carousel missing");
  await evaluate("window.__arcticCarousel.scrollLeft=100");
  assert(await evaluate("window.__arcticCarousel.scrollLeft>0"), "KPI carousel no longer scrolls");
  await evaluate("window.__arcticCarousel.scrollLeft=0");
  await browser.setViewport(1024, 694);
  await pause(500);
  const referenceSize = await geometry();
  await writeFile(`${out}/${phase}-reference-size.jpg`, await browser.screenshot());
  await browser.setViewport(390, 844);
  await pause(500);
  const mobile = await geometry();
  assert(!mobile.overflow, "Dashboard overflows mobile viewport");
  await writeFile(`${out}/${phase}-mobile.jpg`, await browser.screenshot());
  // A real neighboring route proves styles do not survive dashboard unmount.
  await browser.setViewport(1440, 1000);
  await evaluate("history.pushState(null,'','/reports');window.dispatchEvent(new PopStateEvent('popstate'))");
  await browser.waitFor("!!document.querySelector('.ff-neu-top-nav')&&!document.querySelector('[data-testid=agent-dashboard]')");
  await pause(800);
  const otherPage = await evaluate(`(()=>{
    const paint=s=>{const n=document.querySelector(s);if(!n)return null;const c=getComputedStyle(n);
      return {background:c.backgroundColor,image:c.backgroundImage,border:c.borderColor,radius:c.borderRadius,shadow:c.boxShadow,blur:c.backdropFilter};};
    return {arctic:!!document.querySelector('.ff-arctic-dashboard'),
      search:paint('.ff-neu-top-search'),toolbar:paint('.ff-neu-top-nav'),main:paint('.ff-neu-page-shell')};
  })()`);
  assert(!otherPage.arctic, "Dashboard styling scope leaked to Reports");
  const result = {phase,conditions:"Production assets; development backend; Chromium headless; 1440x1000; three 3-second scroll sweeps plus alternating same-DOM on/off comparisons; no CPU/network throttle; external HTTPS blocked equally in both runs",desktop,referenceSize,mobile,samples,paired,otherPage,exceptions:browser.exceptions};
  await writeFile(`${out}/${phase}-metrics.json`, JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
