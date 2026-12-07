import express from "express";
import path from "node:path";
import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {presenceBrowser} from "./test-support/presence-browser.mjs";
const before=process.argv.includes("--before"),out="generated-artifacts/report-chips";
await mkdir(out,{recursive:true});process.env.XDG_CONFIG_HOME=path.resolve(out,"chromium-config");
const base=await readFile("scripts/verify-accent-themes.mjs","utf8");
const fixtures=base.slice(base.indexOf("function fixtures()"),base.indexOf("\nawait browser.command"));
function reportsFixture(){
  const original=window.fetch;
  window.fetch=async(input,init={})=>{
    const url=new URL(typeof input==="string"?input:input.url,location.href);
    if(url.pathname==="/api/reports/stats")return new Response(JSON.stringify({total:0,open:0,keyMetric:{label:"Records",value:0,format:"number"},breakdown:[],series:[],extraMetrics:[],charts:[]}),{headers:{"Content-Type":"application/json"}});
    return original(input,init);
  };
}
const root=path.resolve(before?`${out}/before/public`:"dist/public"),app=express();
app.use(express.static(root));app.get("*",(_req,res)=>res.sendFile(path.join(root,"index.html")));
const server=await new Promise(resolve=>{const s=app.listen(0,"0.0.0.0",()=>resolve(s));});
const origin=`http://${process.env.REPLIT_DEV_DOMAIN}:${server.address().port}`,browser=await presenceBrowser({origin});
const pause=ms=>new Promise(r=>setTimeout(r,ms)),results=[];
async function key(key,code=key,text){await browser.command("Input.dispatchKeyEvent",{type:"keyDown",key,code,text});await browser.command("Input.dispatchKeyEvent",{type:"keyUp",key,code});}
async function point(index,type="click"){
  await browser.evaluate(`document.querySelectorAll('.ff-reports-page [role=tab]')[${index}].scrollIntoView({block:'center',inline:'nearest'})`);
  const r=await browser.evaluate(`(()=>{const r=document.querySelectorAll('.ff-reports-page [role=tab]')[${index}].getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.command("Input.dispatchMouseEvent",{type:"mouseMoved",...r});
  if(type==="hover")return;
  await browser.command("Input.dispatchMouseEvent",{type:"mousePressed",...r,button:"left",clickCount:1});
  if(type==="pressed")return r;
  await browser.command("Input.dispatchMouseEvent",{type:"mouseReleased",...r,button:"left",clickCount:1});
}
const geometry=()=>browser.evaluate(`(()=>{const list=document.querySelector('.ff-reports-page [role=tablist]'),tabs=[...list.children],r=list.getBoundingClientRect(),s=getComputedStyle(list),last=tabs.at(-1).getBoundingClientRect();return{width:r.width,scrollWidth:list.scrollWidth,clientWidth:list.clientWidth,rightGap:r.right-last.right,padding:[s.paddingTop,s.paddingRight,s.paddingBottom,s.paddingLeft],heights:tabs.map(t=>t.getBoundingClientRect().height),overflow:document.documentElement.scrollWidth>innerWidth,flexWrap:s.flexWrap}})()`);
try{
  await browser.command("Page.addScriptToEvaluateOnNewDocument",{source:`(${fixtures})();(${reportsFixture.toString()})();`});
  await browser.setViewport(1440,1000);await browser.navigate(`${origin}/reports?tab=global&keep=1`);
  await browser.waitFor("document.querySelectorAll('.ff-reports-page [role=tab]').length===10");
  await pause(250);await browser.evaluate("document.querySelector('.ff-reports-page [role=tablist]').scrollIntoView({block:'center'})");
  await writeFile(`${out}/${before?"before":"after"}-desktop.jpg`,await browser.screenshot());
  results.push({desktop:await geometry()});
  if(!before){
    assert(results[0].desktop.rightGap>=6&&results[0].desktop.rightGap<14,"Container does not fit the full chip strip");
    assert.equal(new Set(results[0].desktop.heights).size,1);
    assert.equal(new Set(results[0].desktop.padding).size,1);
    const initial=await geometry();
    const target=await point(2,"hover");await pause(160);
    const hover=await browser.evaluate("(()=>{const s=getComputedStyle(document.querySelectorAll('.ff-reports-page [role=tab]')[2]);return{border:s.borderColor,background:s.backgroundColor}})()");
    const down=await point(2,"pressed");await pause(160);
    const pressed=await browser.evaluate("(()=>{const s=getComputedStyle(document.querySelectorAll('.ff-reports-page [role=tab]')[2]);return{transform:s.transform,shadow:s.boxShadow}})()");
    assert.match(pressed.transform,/0\.97/);assert(pressed.shadow.includes("inset"));
    await writeFile(`${out}/after-pressed.jpg`,await browser.screenshot());
    await browser.command("Input.dispatchMouseEvent",{type:"mouseReleased",...down,button:"left",clickCount:1});
    await browser.waitFor("location.search.includes('tab=agent')&&document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Agent'");
    assert(await browser.evaluate("location.search.includes('keep=1')"));
    await pause(160);assert.equal((await geometry()).width,initial.width);
    await point(9);await browser.waitFor("location.search.includes('tab=monthly')&&document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Monthly'");
    await browser.evaluate("history.back()");await browser.waitFor("location.search.includes('tab=agent')&&document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Agent'");
    await browser.evaluate("history.forward()");await browser.waitFor("location.search.includes('tab=monthly')&&document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Monthly'");
    await browser.command("Page.reload");await browser.waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Monthly'");
    await browser.evaluate("document.querySelector('[role=tab][aria-selected=true]').focus()");await key("Home");await key("Tab");
    const focus=await browser.evaluate("(()=>{const s=getComputedStyle(document.activeElement);return{role:document.activeElement.getAttribute('role'),outline:s.outlineStyle,width:s.outlineWidth}})()");
    await browser.evaluate("document.querySelectorAll('.ff-reports-page [role=tab]')[4].focus()");await key("ArrowRight");
    assert(await browser.evaluate("document.activeElement.getAttribute('role')==='tab'&&document.activeElement.matches(':focus-visible')"));
    assert.notEqual(await browser.evaluate("getComputedStyle(document.activeElement).outlineStyle"),"none");
    await key("End");assert.equal(await browser.evaluate("document.activeElement.textContent.trim()"),"Monthly");
    results.push({hover,pressed,focus,routeHistoryAndReload:true,keyboard:true});
    for(const theme of ["arctic-teal","rose-pink","ember-orange","crimson-red"]){
      await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);await pause(160);
      const color=await browser.evaluate("getComputedStyle(document.querySelector('[role=tab][aria-selected=true]')).color");
      await writeFile(`${out}/after-${theme}.jpg`,await browser.screenshot());results.push({theme,color});
    }
    assert.equal(new Set(results.filter(r=>r.theme).map(r=>r.color)).size,4,"Accent colors do not follow all four themes");
    await browser.command("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    assert.match(await browser.evaluate("getComputedStyle(document.querySelector('[role=tab]')).transitionDuration"),/^0s/);
    results.push({reducedMotion:true});
  }
  for(const width of [768,390]){
    await browser.setViewport(width,900);await pause(200);
    await browser.evaluate("document.querySelector('.ff-reports-page [role=tablist]').scrollIntoView({block:'center'})");
    const g=await geometry();assert(!g.overflow,"Page overflows horizontally");
    if(!before){
      assert(g.scrollWidth>g.clientWidth);assert.equal(g.flexWrap,"nowrap");
      await point(9);await browser.waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()==='Monthly'");
      const visible=await browser.evaluate("(()=>{const n=document.querySelector('[role=tablist]'),t=n.lastElementChild.getBoundingClientRect(),r=n.getBoundingClientRect();return t.right<=r.right&&t.left>=r.left})()");
      assert(visible,"Last chip clipped after horizontal scroll");
    }
    await writeFile(`${out}/${before?"before":"after"}-${width}.jpg`,await browser.screenshot());results.push({width,...g});
  }
  assert.deepEqual(browser.exceptions,[]);await writeFile(`${out}/${before?"before":"after"}-checks.json`,JSON.stringify(results,null,2));console.log(JSON.stringify({before,checks:results},null,2));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
