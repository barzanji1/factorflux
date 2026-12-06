import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const label = process.env.AGING_UI_LABEL || "after";
const out = `generated-artifacts/carrier-aging/${label}`;
await mkdir(out, { recursive: true });
const text = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const fixture = text.slice(text.indexOf("const fixture = ") + 16, text.indexOf("\nawait browser.command")).trim().replace(/;$/, "");
function agingFixture() {
  const previous = window.fetch;
  window.__agingCase = "two";
  window.__agingRequests = [];
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    const response = await previous(input, init);
    if (!url.pathname.endsWith("/financial-summary")) return response;
    window.__agingRequests.push(url.pathname);
    const data = await response.json();
    const amounts = { two: [0, 0, 0, 48000, 32000], five: [1000, 2000, 3000, 4000, 5000], narrow: [.01, 0, 0, 49999.99, 50000], zero: [0, 0, 0, 0, 0], empty: [] }[window.__agingCase];
    data.aging = amounts.map((amount, i) => ({ bucket: ["Current", "1–30", "31–60", "61–90", "90+"][i], amount }));
    data.openAr = amounts.reduce((a, b) => a + b, 0);
    return Response.json(data);
  };
}
const browser = await presenceBrowser({ origin: `http://${process.env.REPLIT_DEV_DOMAIN}:5000` });
const results = { label, views: [], themes: [], cases: [], errors: [] };
const rect = "()=>{const h=[...document.querySelectorAll('h3')].find(e=>e.textContent==='Aging Snapshot');const e=h.parentElement.parentElement;e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}}";
async function capture(name) {
  await browser.evaluate(`(${rect})()`);
  await browser.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const clip = await browser.evaluate(`(${rect})()`);
  const shot = await browser.command("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
  await writeFile(`${out}/${name}.png`, Buffer.from(shot.data, "base64"));
  return clip;
}
try {
  await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture})();(${agingFixture.toString()})();` });
  for (const [size, width, height] of [["desktop",1440,1000],["tablet",820,1180],["mobile",390,844]]) {
    await browser.setViewport(width,height);
    await browser.navigate(`http://${process.env.REPLIT_DEV_DOMAIN}:5000/clients/1080`);
    await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')",45000);
    await browser.waitFor("document.body.textContent.includes('$48,000.00')");
    const box = await capture(size);
    const requests = await browser.evaluate("window.__agingRequests.length");
    assert.equal(requests,1, "Exactly one existing financial-summary request");
    const card = await browser.evaluate(`(()=>{const h=[...document.querySelectorAll('h3')].find(e=>e.textContent==='Aging Snapshot'),e=h.parentElement.parentElement;return{text:e.textContent,width:e.clientWidth,scrollWidth:e.scrollWidth}})()`);
    assert(card.scrollWidth <= card.width+1);
    if(label !== "before") {
      assert(card.text.includes("$80,000.00"));
      assert(card.text.includes("60.00%") && card.text.includes("40.00%"));
    }
    if (label !== "before") {
      const baseline=JSON.parse(await readFile("generated-artifacts/carrier-aging/before/results.json","utf8")).views.find(v=>v.size===size);
      assert(Math.abs(box.width-baseline.width)<1 && Math.abs(box.height-baseline.height)<1, "Existing outer card dimensions must remain unchanged");
    }
    results.views.push({size,...box,requests});
    if (size === "desktop") {
      for (const theme of ["arctic-teal","rose-pink","ember-orange","crimson-red"]) {
        await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);
        await capture(theme);
        results.themes.push({theme,colors:await browser.evaluate(`(()=>{const h=[...document.querySelectorAll('h3')].find(e=>e.textContent==='Aging Snapshot'),e=h.parentElement.parentElement;return[...e.querySelectorAll('[data-aging-segment],stop')].map(s=>{const c=getComputedStyle(s);return{background:c.backgroundImage,color:c.backgroundColor,fill:c.fill,stop:c.stopColor}})})()`)});
      }
    }
  }
  if (label !== "before") {
    assert(results.themes.every(t=>JSON.stringify(t.colors)===JSON.stringify(results.themes[0].colors)));
    assert(results.themes.every(t=>t.colors.length>0),"Theme comparison must inspect real segments");
    await browser.setViewport(320,740);
    for (const name of ["five","narrow","zero","empty"]) {
      await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `window.__agingCase=${JSON.stringify(name)}` });
      await browser.navigate(`http://${process.env.REPLIT_DEV_DOMAIN}:5000/clients/1080`);
      await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')",45000);
      await browser.waitFor(name==="zero"||name==="empty" ? "document.body.textContent.includes('No open funded receivables.')" : `document.body.textContent.includes(${JSON.stringify(name==="five"?"$15,000.00":"$100,000.00")})`);
      const box=await capture(name);
      const values=await browser.evaluate(`(()=>{const h=[...document.querySelectorAll('h3')].find(e=>e.textContent==='Aging Snapshot'),e=h.parentElement.parentElement;return{text:e.textContent,width:e.clientWidth,scrollWidth:e.scrollWidth,segments:e.querySelectorAll('[data-aging-segment]').length,visiblePercentages:[...e.querySelectorAll('.carrier-aging-percentage')].map(s=>s.textContent)}})()`);
      assert(values.scrollWidth<=values.width+1);
      if(name==="narrow") assert(!values.visiblePercentages.includes("0.00%"),"Tiny segment must not show a misleading rounded-zero percentage");
      results.cases.push({name,height:box.height,...values});
    }
    assert(results.cases.every(c=>Math.abs(c.height-results.cases.find(c=>c.name==="zero").height)<1),"All balance combinations preserve the empty chart's original footprint");
  }
  results.errors=browser.exceptions;
  assert.deepEqual(results.errors,[]);
  await writeFile(`${out}/results.json`,JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
} finally { await browser.close(); }
