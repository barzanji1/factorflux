import express from "express";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const out = "generated-artifacts/ui-regressions";
await mkdir(out, { recursive: true });
process.env.XDG_CONFIG_HOME = path.resolve(out, "chromium-config");
const source = await readFile("scripts/verify-accent-themes.mjs", "utf8");
const fixtures = source.slice(source.indexOf("function fixtures()"), source.indexOf("\nawait browser.command"));
function invoiceFixture() {
  const fallback = window.fetch.bind(window), status = new URLSearchParams(location.search).get("status") || "funded";
  window.fetch = async (input, init = {}) => {
    const p = new URL(typeof input === "string" ? input : input.url, location.origin).pathname;
    const json = value => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (p === "/api/invoices/150611/detail") return json({
      id:150611,loadNumber:"150611",loadType:"OTR",status,displayStatus:status,amount:"250.00",
      createdAt:"2026-10-12T12:00:00Z",submittedAt:"2026-10-12T12:00:00Z",
      clientId:901,client:{id:901,name:"Fictional Carrier"},broker:{id:902,name:"Fictional Broker"},
      payout:{advanceAmount:"187.50",feeAmount:"12.50",reserveAmount:"50.00"},documents:[],collections:[],activity:[],
      chargeback:{status:"not_scheduled",chargebackDate:null,history:[]},cash:{applications:[]},
    });
    if (p.endsWith("/ocr-alerts")) return json({alerts:[]});
    if (p.endsWith("/chargeback/lifecycle")) return json(null);
    if (p.endsWith("/document-status")) return json({complete:true,documents:[],requirements:[],missingTypes:[]});
    return fallback(input, init);
  };
}
const beforeOnly = process.argv.includes("--before"), preview = process.argv.includes("--preview"), results = [];
for (const condition of beforeOnly ? ["before"] : ["after"]) {
  const app = express(), root = path.resolve(condition === "before" ? `${out}/before/public` : "dist/public");
  if(preview) {
    const html=(await readFile(path.join(root,"index.html"),"utf8")).replace("<head>",`<head><script>(${fixtures})();(${invoiceFixture.toString()})();</script>`);
    app.all("/api/*",(_req,res)=>res.sendStatus(410));
    app.get(["/","/invoices/:id"],(_req,res)=>res.type("html").send(html));
  }
  app.use(express.static(root)); app.get("*", (_req,res)=>res.sendFile(path.join(root,"index.html")));
  const server = await new Promise(resolve=>{const s=app.listen(preview?8099:0,"0.0.0.0",()=>resolve(s));});
  if(preview){console.log("Fictional-data screenshot fixture on 8099; API access fails closed.");await new Promise(()=>{});}
  const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:${server.address().port}`;
  const browser = await presenceBrowser({origin});
  async function key(key,code,value) {
    for(const type of ["keyDown","keyUp"]) await browser.command("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode:value});
  }
  async function move(x,y) { await browser.command("Input.dispatchMouseEvent",{type:"mouseMoved",x,y}); }
  try {
    await browser.setViewport(1440,1000);
    await browser.command("Page.addScriptToEvaluateOnNewDocument",{source:`(${fixtures})();(${invoiceFixture.toString()})();`});
    await browser.navigate(origin+"/");
    await browser.waitFor("!!document.querySelector('.ff-financial-dashboard-shell')");
    await browser.waitFor("[...document.querySelectorAll('button[aria-haspopup=\"menu\"]')].some(n=>n.innerText.includes('Morgan'))");
    await browser.evaluate("[...document.querySelectorAll('button[aria-haspopup=\"menu\"]')].find(n=>n.innerText.includes('Morgan')).focus()");
    await key("ArrowDown","ArrowDown",40);
    await browser.waitFor("!!document.querySelector('[role=\"menu\"]')");
    await new Promise(r=>setTimeout(r,300));
    const themes = beforeOnly ? ["ember-orange"] : ["arctic-teal","rose-pink","ember-orange","crimson-red"];
    for(const theme of themes) {
      await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);
      await browser.evaluate(`(()=>{window.__chrome=[];window.__sampling=true;const sample=()=>{
        const n=document.querySelector('[role=menu]');if(!n||!window.__sampling)return;
        const c=getComputedStyle(n),r=n.getBoundingClientRect();
        window.__chrome.push(JSON.stringify([c.borderColor,c.borderWidth,c.outlineStyle,c.outlineWidth,c.outlineColor,c.boxShadow,r.x,r.y,r.width,r.height]));
        requestAnimationFrame(sample)};sample();})()`);
      for(let repeat=0;repeat<12;repeat++) {
        for(const item of ["Profile","Settings","Sign Out","gap"]) {
          const point=await browser.evaluate(`(()=>{
            const menu=document.querySelector('[role=menu]');
            const n=${item==="gap" ? "menu" : `[...menu.querySelectorAll('[role=menuitem]')].find(n=>n.textContent.trim()===${JSON.stringify(item)})`};
            const r=n.getBoundingClientRect();return {x:r.x+20,y:r.y+${item==="gap"?"12":"r.height/2"}};})()`);
          await move(point.x,point.y);
          await new Promise(r=>setTimeout(r,18));
        }
      }
      const sample=await browser.evaluate("window.__sampling=false;({frames:window.__chrome.length,states:[...new Set(window.__chrome)]})");
      results.push({component:"admin-menu",theme,...sample});
      await writeFile(`${out}/${condition}-menu-${theme}.jpg`,await browser.screenshot());
      if(!beforeOnly) {
        assert.equal(sample.states.length,1,"Dropdown outer chrome changed during repeated hover");
        await key("ArrowDown","ArrowDown",40);
        assert(await browser.evaluate("getComputedStyle(document.activeElement).outlineStyle!=='none' && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2"),"Keyboard focus indicator missing");
      }
    }
    await key("Escape","Escape",27);
    const states=beforeOnly?["funded"]:["draft","submitted","in_review","approved","funded","paid","settled","rejected","docs_pending","on_hold"];
    for(const status of states) {
      await browser.navigate(origin+`/invoices/150611?status=${status}`);
      await browser.waitFor("[...document.querySelectorAll('span')].some(n=>n.textContent==='Current workflow')");
      await new Promise(r=>setTimeout(r,120));
      const semanticColors = [];
      for(const theme of beforeOnly?["ember-orange"]:["arctic-teal","rose-pink","ember-orange","crimson-red"]) {
        await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);
        const snapshot=await browser.evaluate(`(()=>{
          const n=document.querySelector('[data-ff-surface=workflow]')||[...document.querySelectorAll('span')].find(n=>n.textContent==='Current workflow').parentElement;
          const c=getComputedStyle(n),status=n.querySelector('[data-workflow-status]');return{background:c.backgroundColor,color:c.color,status:n.textContent,statusColor:status?getComputedStyle(status).color:null,overflow:document.documentElement.scrollWidth>innerWidth+1};})()`);
        results.push({component:"workflow",status,theme,...snapshot});
        if(!beforeOnly) {
          const rgb=snapshot.background.match(/[\d.]+/g).map(Number);
          assert(rgb.slice(0,3).every(n=>n<100),"Workflow surface remains light");
          assert.equal(snapshot.overflow,false);
          semanticColors.push(snapshot.statusColor);
        }
      }
      if(!beforeOnly) assert.equal(new Set(semanticColors).size,1,"Theme changed a semantic workflow color");
      if(status==="funded") {
        await browser.evaluate("document.documentElement.dataset.accentTheme='ember-orange'");
        await writeFile(`${out}/${condition}-invoice-desktop.jpg`,await browser.screenshot());
      }
    }
    if(!beforeOnly) {
      for(const [width,height]of[[1024,768],[390,844]]) {
        await browser.setViewport(width,height);
        await browser.navigate(origin+"/invoices/150611");
        await browser.waitFor("!!document.querySelector('[data-ff-surface=workflow]')");
        assert(await browser.evaluate("document.documentElement.scrollWidth<=innerWidth+1"));
        await writeFile(`${out}/after-invoice-${width}.jpg`,await browser.screenshot());
      }
      assert.deepEqual(browser.exceptions,[]);
    }
    console.log(JSON.stringify({condition,results},null,2));
    await writeFile(`${out}/${condition}-verification.json`,JSON.stringify({condition,results,exceptions:browser.exceptions},null,2));
  } catch(error) {
    await writeFile(`${out}/${condition}-failure.jpg`,await browser.screenshot());
    console.error(error.message,JSON.stringify(browser.exceptions));
    console.error(await browser.evaluate("document.body.innerText.slice(-1200)")); process.exitCode=1;
  } finally { await browser.close(); await new Promise(r=>server.close(r)); }
}
