// Real UI, fictional API fixtures only. Never creates a real invoice.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:5000`;
const out = "generated-artifacts/load-type-selector";
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin });
const source = await readFile("scripts/verify-accent-themes.mjs", "utf8");
const fixture = source.slice(source.indexOf("function fixtures()"), source.indexOf('\nawait browser.command("Page.addScript'));
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `${fixture};fixtures();
  const priorFetch=window.fetch;
  window.__invoicePayloads=[];
  window.fetch=(input,init={})=>{
    const p=new URL(typeof input==='string'?input:input.url,location.origin).pathname;
    const json=(v,status=200)=>Promise.resolve(new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}}));
    if(p.endsWith('/stats'))return json({message:'No fictional stats configured'},503);
    if(p==='/api/clients')return json([{id:9981,name:'Fictional Carrier',status:'active',cargoType:'otr_load'}]);
    if(p==='/api/clients/9981')return json({id:9981,name:'Fictional Carrier',status:'active',cargoType:'otr_load'});
    if(p==='/api/brokers')return json([{id:9982,name:'Fictional Broker',status:'active'}]);
    if(p==='/api/brokers/9982')return json({id:9982,name:'Fictional Broker',status:'active'});
    if(p==='/api/invoices/preflight')return json({alerts:[]});
    if(p==='/api/invoices/with-documents'){
      window.__invoicePayloads.push(JSON.parse(init.body.get('metadata')));
      return json({message:'Fictional transport captured; no invoice was written'},422);
    }
    return priorFetch(input,init);
  };` });
const evaluate = browser.evaluate;
async function click(selector) {
  const box = await evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) throw Error('Missing control');
    e.scrollIntoView({block:'center'});
    const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...box });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...box });
}
try {
  await browser.setViewport(1440, 1000);
  await browser.navigate(`${origin}/invoices`);
  await browser.waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Create Invoice')`);
  await browser.waitFor(`(() => {const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Create Invoice');if(!b)return false;b.setAttribute('data-test-open','true');return true;})()`);
  await click('[data-test-open="true"]');
  await browser.waitFor(`!!document.querySelector('[aria-label="Load type"]')`);
  const group = '[aria-label="Load type"]';
  const result = [];
  for (let index = 1; index <= 4; index++) {
    await click(`${group} > button:nth-child(${index})`);
    await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await new Promise(resolve => setTimeout(resolve, 200));
    const state = await evaluate(`([...document.querySelectorAll('${group} > button')].map(b=>({
      label:b.textContent.trim(),selected:b.getAttribute('aria-pressed'),
      background:getComputedStyle(b).backgroundColor,color:getComputedStyle(b).color,
      border:getComputedStyle(b).border,shadow:getComputedStyle(b).boxShadow
    })))`);
    result.push(state);
    if (!process.argv.includes("--observe")) {
      assert.equal(state[index-1].selected, "true");
      assert.equal(state.filter(s=>s.selected==="true").length, 1);
      assert.notEqual(state[index-1].background, state[index % 4].background, "Selected chip must be visibly distinct");
    }
  }
  if (!process.argv.includes("--observe")) {
    // Enter/Space use native button semantics; held pointer has tactile feedback.
    await evaluate(`document.querySelector('${group} > button:nth-child(1)').focus()`);
    await browser.command("Input.dispatchKeyEvent", {type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await browser.command("Input.dispatchKeyEvent", {type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await browser.waitFor(`document.querySelector('${group} > button:nth-child(1)').getAttribute('aria-pressed')==='true'`);
    const box = await evaluate(`(() => {const r=document.querySelector('${group} > button').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await browser.command("Input.dispatchMouseEvent", {type:"mousePressed",button:"left",clickCount:1,...box});
    assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('${group} > button')).transform`), "none");
    await browser.command("Input.dispatchMouseEvent", {type:"mouseReleased",button:"left",clickCount:1,...box});
    // A manual choice must survive selecting a carrier with a different default.
    await click(`${group} > button:nth-child(2)`);
    await click('input[placeholder="Search carriers..."]');
    await browser.waitFor(`!![...document.querySelectorAll('.ff-create-invoice-search-popup button')].find(b=>b.textContent.includes('Fictional Carrier'))`);
    await click('.ff-create-invoice-search-popup button');
    assert.equal(await evaluate(`document.querySelector('${group} > button:nth-child(2)').getAttribute('aria-pressed')`), "true");
    await click('input[placeholder="Search brokers..."]');
    await browser.waitFor(`!!document.querySelector('.ff-create-invoice-search-popup button')`);
    await click('.ff-create-invoice-search-popup button');
    await evaluate(`(() => {
      const set=(id,value)=>{const e=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));};
      set('loadNumber','FICTIONAL-LOAD-SELECTOR');set('rateAmount','100');
      for(const label of ['Upload Rate Confirmation, required','Upload Bill of Lading, required']){
        const input=document.querySelector('[aria-label="'+label+'"] input[type=file]');
        const dt=new DataTransfer();dt.items.add(new File(['%PDF-1.4\\n%%EOF'],'fictional.pdf',{type:'application/pdf'}));
        input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      }
    })()`);
    await browser.waitFor(`!document.querySelector('[role=dialog] button[type=submit]').disabled`);
    for (const [index, type] of ["otr_load","dump_truck_ticket","hotshot","other"].entries()) {
      await click(`${group} > button:nth-child(${index+1})`);
      await click('[role=dialog] button[type=submit]');
      await browser.waitFor(`window.__invoicePayloads.length===${index+1}`);
      assert.equal(await evaluate(`window.__invoicePayloads[${index}].loadType`), type);
      await browser.waitFor(`!document.querySelector('[role=dialog] button[type=submit]').disabled`);
    }
    for (const width of [820,390]) {
      await browser.setViewport(width, 950);
      await click(`${group} > button:nth-child(2)`);
      assert.equal(await evaluate(`document.querySelector('${group} > button:nth-child(2)').getAttribute('aria-pressed')`),"true");
      assert.equal(await evaluate(`(() => {const r=document.querySelector('${group}').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})()`),true);
    }
  }
  await writeFile(`${out}/${process.argv.includes("--observe") ? "before" : "after"}.json`, JSON.stringify({result,exceptions:browser.exceptions}, null, 2));
  await writeFile(`${out}/${process.argv.includes("--observe") ? "before" : "after"}.jpg`, await browser.screenshot());
  console.log(JSON.stringify(result, null, 2));
  assert.deepEqual(browser.exceptions, []);
} catch (error) {
  await browser.command("DOM.enable");
  await browser.command("CSS.enable");
  const doc = await browser.command("DOM.getDocument", {depth:0});
  const element = await browser.command("DOM.querySelector", {nodeId:doc.root.nodeId,selector:'[aria-label="Load type"] > button'});
  if (element.nodeId) {
    const rules=await browser.command("CSS.getMatchedStylesForNode",{nodeId:element.nodeId});
    console.error(JSON.stringify(rules.matchedCSSRules.map(r=>({selector:r.rule.selectorList.text, declarations:r.rule.style.cssProperties.filter(p=>['background','background-color','color'].includes(p.name)).map(p=>({name:p.name,value:p.value,important:p.important}))})).filter(r=>r.declarations.length),null,2));
  }
  console.error(await evaluate(`({url:location.href,text:document.body.innerText.slice(0,1600),errors:${JSON.stringify(browser.exceptions)}})`));
  throw error;
} finally {
  await browser.close();
}
