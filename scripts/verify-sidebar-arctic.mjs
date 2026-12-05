// Real compiled UI; fictional staff/API data, no credentials or backend writes.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const origin = process.env.SIDEBAR_VERIFY_URL || `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const label = process.env.SIDEBAR_VERIFY_LABEL || "before";
assert(["before", "after"].includes(label));
const out = `generated-artifacts/sidebar-arctic/${label}`;
await mkdir(out, { recursive: true });
const source = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const start = source.indexOf("const fixture = ") + "const fixture = ".length;
const end = source.indexOf("\nawait browser.command", start);
assert(start > 15 && end > start);
const fixture = source.slice(start, end).trim().replace(/;$/, "");
const browser = await presenceBrowser({ origin });
function navigationFixtures() {
  const previous = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url,location.origin);
    // Collection pages also request their full-dataset insight contract.
    if (url.pathname.endsWith("/stats")) return new Response(JSON.stringify({
      total:2,open:2,keyMetric:{label:"Fictional carriers",value:2,format:"number"},breakdown:[],series:[],
    }),{headers:{"Content-Type":"application/json"}});
    if (url.pathname === "/api/clients") return new Response(JSON.stringify({
      data:[{id:1080,name:"Fictional Carrier 1080",status:"active"},{id:1081,name:"Fictional Carrier 1081",status:"active"}],total:2,
    }),{headers:{"Content-Type":"application/json"}});
    return previous(input,init);
  };
}
await browser.command("Page.addScriptToEvaluateOnNewDocument", {
  source: `(()=>{const pin=localStorage.getItem('factorflux-sidebar-pinned');(${fixture})();(${navigationFixtures.toString()})();if(pin!==null)localStorage.setItem('factorflux-sidebar-pinned',pin)})()`,
});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const visibleAside = "[...document.querySelectorAll('aside.ff-neu-sidebar')].find(e=>e.getBoundingClientRect().width>0)";
const state = () => browser.evaluate(`(()=>{
  const a=${visibleAside}, nav=a.querySelector('nav'), r=a.getBoundingClientRect();
  const paint=e=>{if(!e)return null;const c=getComputedStyle(e);return{background:c.backgroundImage,color:c.backgroundColor,shadow:c.boxShadow,filter:c.filter,blur:c.backdropFilter,willChange:c.willChange}};
  const geometry=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return{x:r.x,y:r.y,width:r.width,height:r.height,font:c.fontFamily,size:c.fontSize,weight:c.fontWeight,line:c.lineHeight,spacing:c.letterSpacing}};
  return{width:r.width,height:r.height,overflow:document.documentElement.scrollWidth>innerWidth,
    items:[...a.querySelectorAll('[data-nav-href]')].map(e=>({href:e.dataset.navHref,label:e.getAttribute('aria-label'),active:e.getAttribute('aria-current'),...geometry(e)})),
    user:geometry(a.querySelector('.ff-neu-sidebar-user')),
    footer:geometry(a.querySelector('.ff-neu-sidebar-footer')),
    groups:[...a.querySelectorAll('.ff-neu-sidebar-group-toggle')].map(e=>({label:e.getAttribute('aria-label'),open:e.getAttribute('aria-expanded')})),
    paint:{rail:paint(a),user:paint(a.querySelector('.ff-neu-sidebar-user')),active:paint(a.querySelector('[aria-current=page]')),ordinary:paint(a.querySelector('[data-nav-href]:not([aria-current])')),footer:paint(a.querySelector('.ff-neu-pin-button'))},
    navScroll:nav.scrollHeight>nav.clientHeight};
})()`);
async function pointer(x, y) {
  await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await pause(250);
}
async function click(selector, root = visibleAside) {
  const box = await browser.evaluate(`(()=>{const e=(${root}).querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing control '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", ...box, button: "left", clickCount: 1 });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", ...box, button: "left", clickCount: 1 });
  await pause(300);
}
async function frames(scenario) {
  const reading = browser.evaluate(`new Promise(resolve=>{
    const n=(${visibleAside}).querySelector('nav'), frames=[];let last;
    const step=t=>{if(last!==undefined)frames.push(t-last);last=t;
      ${scenario === "scroll" ? "n.scrollTop=(n.scrollHeight-n.clientHeight)*(0.5-Math.cos(frames.length/120*Math.PI*4)/2);" : ""}
      if(frames.length<120)return requestAnimationFrame(step);
      n.scrollTop=0;frames.sort((a,b)=>a-b);resolve({p50:frames[60],p95:frames[114],max:frames.at(-1),over32ms:frames.filter(n=>n>32).length});
    };requestAnimationFrame(step);
  })`);
  if (scenario === "hover") for (let i = 0; i < 6; i++) await pointer(i % 2 ? 700 : 20, 25);
  return reading;
}
const results = { label, views: {}, frames: [] };
try {
  for (const [name, width, height] of [["desktop",1440,1000],["tablet",820,1180],["mobile",390,844]]) {
    await browser.setViewport(width, height);
    await browser.navigate(`${origin}/clients/1080`);
    await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')", 45000);
    await browser.evaluate("localStorage.removeItem('factorflux-sidebar-pinned');document.activeElement?.blur()");
    if (name !== "mobile") {
      await pointer(width - 40, 25);
      const collapsed = await state();
      assert.equal(collapsed.width, 52);
      results.views[`${name}-collapsed`] = collapsed;
      await writeFile(`${out}/${name}-collapsed.jpg`, await browser.screenshot());
      await pointer(20, 25);
      await browser.waitFor(`(${visibleAside}).getBoundingClientRect().width===220`);
      await click('[aria-label="Pin sidebar expanded"]');
      await browser.evaluate("document.activeElement.blur()");
      await pointer(width - 40, 25);
      assert.equal((await state()).width, 220, "Pinning must hold expanded width");
    } else {
      await click('[aria-label="Open navigation"]', "document");
      await browser.waitFor(`!!(${visibleAside})`);
      await pause(300);
      assert.equal((await state()).width, 248);
    }
    await browser.evaluate(`(${visibleAside}).querySelector('nav').scrollTop=0`);
    const snapshot = await state();
    assert.equal(snapshot.overflow, false, `${name}: horizontal overflow`);
    assert(snapshot.items.find(i => i.href === "/clients" && i.active === "page"));
    results.views[`${name}-expanded`] = snapshot;
    await writeFile(`${out}/${name}-expanded.jpg`, await browser.screenshot());
    // A real group toggle must retain all original destinations after reopening.
    await click('.ff-neu-sidebar-group-toggle');
    assert.equal((await state()).groups[0].open, "false");
    await click('.ff-neu-sidebar-group-toggle');
    assert.equal((await state()).items.length, snapshot.items.length);
    const originalTheme = await browser.evaluate(`(${visibleAside}).querySelector('[role=switch]').getAttribute('aria-checked')`);
    await click('[role=switch]');
    assert.notEqual(await browser.evaluate(`(${visibleAside}).querySelector('[role=switch]').getAttribute('aria-checked')`),originalTheme);
    await click('[role=switch]');
    assert.equal(await browser.evaluate(`(${visibleAside}).querySelector('[role=switch]').getAttribute('aria-checked')`),originalTheme);
    await click('[data-nav-href="/clients"]');
    await browser.waitFor("location.pathname==='/clients'");
    await pause(700);
    if (name === "mobile") assert.equal(await browser.evaluate(`!!(${visibleAside})`), false, "Navigation must close the drawer");
    await browser.evaluate("history.back()");
    await browser.waitFor("location.pathname==='/clients/1080'&&!!document.querySelector('.carrier-neu-tabs')");
    // Reload the profile to also verify the stored pin, not only mounted state.
    await browser.navigate(`${origin}/clients/1080`);
    await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')",45000);
    if (name !== "mobile") {
      assert.equal((await state()).width, 220, "Pinned state must survive navigation");
      await click('[aria-label="Unpin sidebar"]');
      await browser.evaluate("document.activeElement.blur()");
      await pointer(width - 40, 25);
      assert.equal((await state()).width, 52);
      // Focus expansion is an accessibility behavior, not hover-only.
      await browser.evaluate(`(${visibleAside}).querySelector('.ff-neu-sidebar-group-toggle').focus()`);
      await pause(250);
      assert.equal((await state()).width, 220);
      await browser.evaluate("document.activeElement.blur()");
      await pointer(width - 40, 25);
    }
  }
  await browser.setViewport(1440,1000);
  await browser.navigate(`${origin}/clients/1080`);
  await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')");
  await pointer(1400,25);
  for (let round=0;round<3;round++) for (const scenario of ["scroll","hover"]) {
    results.frames.push({round,scenario,...await frames(scenario)});
  }
  results.runtimeErrors = browser.exceptions;
  assert.deepEqual(results.runtimeErrors, []);
  if (label === "after") {
    const before = JSON.parse(await readFile("generated-artifacts/sidebar-arctic/before/results.json","utf8"));
    for (const [view, snapshot] of Object.entries(results.views)) {
      const original = before.views[view];
      for (const key of ["width","height","items","user","footer","groups","overflow"]) assert.deepEqual(snapshot[key],original[key],`${view}: changed ${key}`);
      for (const material of Object.values(snapshot.paint)) {
        assert.equal(material.blur,"none");
        assert.equal(material.filter,"none");
        assert.equal(material.willChange,"auto");
      }
      for (const surface of ["rail","user","active"]) assert.match(snapshot.paint[surface].background,/gradient/,`${view}: ${surface} material missing`);
      assert.equal(snapshot.paint.ordinary.background,"none",`${view}: ordinary items must remain flat`);
    }
  }
  await writeFile(`${out}/results.json`,JSON.stringify(results,null,2));
  console.log(JSON.stringify({label,views:Object.keys(results.views).length,frames:results.frames,runtimeErrors:results.runtimeErrors}));
} finally { await browser.close(); }
