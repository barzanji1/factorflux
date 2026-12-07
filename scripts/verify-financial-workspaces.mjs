import express from "express";
import path from "node:path";
import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {presenceBrowser} from "./test-support/presence-browser.mjs";
import {financialWorkspaceFixtures} from "./test-support/financial-workspace-fixtures.mjs";
const out="generated-artifacts/financial-workspaces";
await mkdir(out,{recursive:true});
process.env.XDG_CONFIG_HOME=path.resolve(out,"chromium-config");
const source=await readFile("scripts/verify-accent-themes.mjs","utf8");
const fixture=source.slice(source.indexOf("function fixtures()"),source.indexOf("\nawait browser.command"));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const routes=["expenses","payouts","sheets"],themes=["arctic-teal","rose-pink","ember-orange","crimson-red"];
const afterOnly=process.argv.includes("--after-only"),scenariosOnly=process.argv.includes("--scenarios-only");
const results=afterOnly? (await readFile(`${out}/first-benchmark.jsonl`,"utf8")).split("\n").filter(l=>l.startsWith('{"condition"')).map(l=>JSON.parse(l)).filter(r=>r.condition==="before"):[],checks=[];
async function open(root,condition,route,scenario="") {
  const app=express();app.use(express.static(root));app.get("*",(_req,res)=>res.sendFile(path.join(root,"index.html")));
  const server=await new Promise(resolve=>{const s=app.listen(0,"0.0.0.0",()=>resolve(s));});
  const origin=`http://${process.env.REPLIT_DEV_DOMAIN}:${server.address().port}`;
  const b=await presenceBrowser({origin});await b.setViewport(1440,1000);
  await b.command("Page.addScriptToEvaluateOnNewDocument",{source:`(${fixture})();(${financialWorkspaceFixtures.toString()})(${JSON.stringify(condition)});`});
  const start=performance.now();await b.navigate(`${origin}/${route}${scenario?`?fixture=${scenario}`:""}`);
  const ready=condition==="before"?`document.querySelector('[data-insights-entity="${route}"]')?.getAttribute('aria-busy')==='false'`:`!!document.querySelector('[data-financial-entity="${route}"] .ff-fw-kpi')`;
  await b.waitFor(scenario==="error"?"[...document.querySelectorAll('[role=alert]')].some(n=>n.textContent.includes('unavailable'))":ready,25000);
  const readyMs=performance.now()-start;
  const close=async()=>{await b.close();await new Promise(r=>server.close(r));};
  return{b,origin,close,readyMs,condition,route};
}
async function click(b,selector) {
  await b.evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n)throw Error('Missing pointer target');n.scrollIntoView({block:'center'});})()`);
  await pause(120);
  let rect=await b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height};})()`);
  assert(rect.width>0&&rect.height>0,`Hidden pointer target ${selector}`);
  await b.command("Input.dispatchMouseEvent",{type:"mouseMoved",x:rect.x,y:rect.y});await pause(160);
  rect=await b.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  for(const type of ["mousePressed","mouseReleased"])await b.command("Input.dispatchMouseEvent",{type,x:rect.x,y:rect.y,button:"left",clickCount:1});
}
async function measure(b) {
  return b.evaluate(`new Promise(resolve=>{
    const scroller=[...document.querySelectorAll('main,section,div')].filter(n=>n.scrollHeight>n.clientHeight+20&&/auto|scroll/.test(getComputedStyle(n).overflowY)).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
    const frames=[],tasks=[];const observer=new PerformanceObserver(l=>tasks.push(...l.getEntries().map(e=>e.duration)));observer.observe({type:'longtask',buffered:false});
    let start,last;const frame=t=>{if(start===undefined){start=last=t;requestAnimationFrame(frame);return;}frames.push(t-last);last=t;
      const p=Math.min((t-start)/1200,1);if(scroller)scroller.scrollTop=(scroller.scrollHeight-scroller.clientHeight)*(0.5-Math.cos(p*2*Math.PI)/2);
      if(p<1){requestAnimationFrame(frame);return;}observer.disconnect();frames.sort((a,b)=>a-b);
      resolve({frameMedian:frames[Math.floor(frames.length*.5)],frameP95:frames[Math.floor(frames.length*.95)],longTasks:tasks.length,longTaskMs:tasks.reduce((a,b)=>a+b,0),scrolled:Boolean(scroller)});};requestAnimationFrame(frame);
  })`);
}
for(let round=0;round<(scenariosOnly?0:3);round++)for(const condition of afterOnly?["after"]:round%2?["after","before"]:["before","after"])for(const route of routes) {
  const root=path.resolve(condition==="before"?`${out}/before/public`:"dist/public"),test=await open(root,condition,route);
  const {b}=test;
  try {
    await pause(180);
    if(round===0) {
      await b.evaluate("document.documentElement.dataset.accentTheme='ember-orange'");
      await writeFile(`${out}/${condition}-${route}-desktop.jpg`,await b.screenshot());
      if(condition==="after") {
        const initialRequests=await b.evaluate("window.__financeRequests");
        const overviewRequests=initialRequests.filter(p=>p.startsWith(`/api/${route}/stats`));
        assert.equal(overviewRequests.length,route==="expenses"?0:1);
        checks.push({route,uniqueOverviewRequest:true});
        for(const theme of themes) {
          await b.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);await pause(40);
          const paint=await b.evaluate(`(()=>{
            const root=document.querySelector('[data-financial-entity]');return{accent:getComputedStyle(root).getPropertyValue('--ff-user-accent-chart').trim(),kpis:root.querySelectorAll('.ff-fw-kpi').length,overflow:document.documentElement.scrollWidth>innerWidth+1};})()`);
          assert(!paint.overflow);checks.push({route,theme,...paint});
          await writeFile(`${out}/after-${route}-${theme}.jpg`,await b.screenshot());
        }
        if(route==="sheets") {
          assert(await b.evaluate("!document.querySelector('.ff-fw-analytics').open"));
          assert(await b.evaluate("document.querySelector('.ff-fw-kpis').nextElementSibling.matches('.ff-fw-cutoff')"));
          await click(b,".ff-fw-analytics summary");await b.waitFor("document.querySelectorAll('.ff-fw-chart').length===2");await pause(100);
          await writeFile(`${out}/after-sheets-analytics.jpg`,await b.screenshot());
          await click(b,".ff-fw-analytics summary");
        }
        if(route==="expenses") {
          const requests=await b.evaluate("window.__financeRequests");
          assert.equal(requests.filter(p=>p.includes("/expenses/stats")).length,0);
          assert.equal(requests.filter(p=>p.startsWith("/api/expenses?")).length,1);
          assert.equal(await b.evaluate("document.querySelectorAll('.ff-fw-kpi').length"),5);
          await b.evaluate("[...document.querySelectorAll('button')].find(n=>n.textContent.includes('Add expense')).setAttribute('data-fixture-action','add')");
          await click(b,"[data-fixture-action=add]");await b.waitFor("!!document.querySelector('[role=dialog]')");
          await b.command("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
          await b.waitFor("!document.querySelector('[role=dialog]')");
        }
        if(route==="payouts") {
          for(const text of ["Rates","New Payout"]) {
            await b.evaluate(`[...document.querySelectorAll('button')].find(n=>n.textContent.includes(${JSON.stringify(text)})).setAttribute('data-fixture-control','current')`);
            await click(b,"[data-fixture-control=current]");await b.waitFor("!!document.querySelector('[role=dialog]')");
            await b.command("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
            await b.waitFor("!document.querySelector('[role=dialog]')");
            await b.evaluate("document.querySelector('[data-fixture-control=current]').removeAttribute('data-fixture-control')");
          }
          checks.push({route,rateAndCreationDialogs:true});
        }
        for(const [w,h,label]of[[1024,768,"tablet"],[390,844,"mobile"]]) {
          await b.setViewport(w,h);await pause(120);
          assert(await b.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),`${route} ${label} overflow`);
          await writeFile(`${out}/after-${route}-${label}.jpg`,await b.screenshot());
        }
        await b.setViewport(1440,1000);
      }
    }
    const render=await measure(b);
    const destination=routes[(routes.indexOf(route)+1)%routes.length];
    await b.evaluate(`document.querySelector('button[aria-label="Pin sidebar expanded"]')?.click()`);
    const selector=`[data-nav-href="/${destination}"],a[href="/${destination}"]`;
    await b.evaluate("window.__navStarted=null;document.addEventListener('pointerdown',()=>window.__navStarted=performance.now(),{once:true,capture:true})");
    await click(b,selector);
    await b.waitFor(`location.pathname==='/${destination}'&&!!document.querySelector('${condition==="after"?`[data-financial-entity="${destination}"] .ff-fw-kpi`:`[data-insights-entity="${destination}"] .insight-stat`}')`);
    const navigationMs=await b.evaluate("new Promise(r=>requestAnimationFrame(()=>r(performance.now()-window.__navStarted)))");
    assert.equal(await b.evaluate("window.__financialWrites.length"),0);
    assert.deepEqual(b.exceptions,[]);
    results.push({condition,route,round,readyMs:test.readyMs,navigationMs,...render});
    await writeFile(`${out}/partial-verification.json`,JSON.stringify({results,checks},null,2));
    console.log(JSON.stringify(results.at(-1)));
  } catch(error) {
    await writeFile(`${out}/failure-${condition}-${route}.jpg`,await b.screenshot());
    console.error({condition,route,round,error:error.message,exceptions:b.exceptions,text:await b.evaluate("document.body.innerText.slice(-1000)")});throw error;
  }finally{await test.close();}
}
for(const route of routes)for(const scenario of ["empty","error"]) {
  console.log(JSON.stringify({scenario,route,started:true}));
  const test=await open(path.resolve("dist/public"),"after",route,scenario);
  try {
    if(scenario==="error")assert.equal(await test.b.evaluate("document.querySelectorAll('.ff-fw-kpi').length"),0);
    else assert(await test.b.evaluate("document.querySelectorAll('.ff-fw-kpi').length>0"));
    assert.deepEqual(test.b.exceptions,[]);
    checks.push({route,scenario,ok:true});
  }finally{await test.close();}
}
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const summary=routes.flatMap(route=>["before","after"].map(condition=>{
  const samples=results.filter(r=>r.route===route&&r.condition===condition);
  return{route,condition,...Object.fromEntries(["readyMs","navigationMs","frameMedian","frameP95","longTasks"].map(key=>[key,median(samples.map(r=>r[key]))]))};
}));
await writeFile(`${out}/verification.json`,JSON.stringify({methodology:"Three interleaved rounds per page/condition; production-built frontend, identical fictional source records, isolated Chromium, 1440×1000 viewport, 1.2-second scroll workload, actual pointer sidebar navigation. Frontend-only: excludes real backend/network/provider latency and physical devices.",results,summary,checks},null,2));
console.log(JSON.stringify({summary,checks:checks.length},null,2));
