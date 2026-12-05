// Real compiled frontend; all APIs mocked before startup, no customer/provider writes.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const origin = process.env.CARRIER_THEME_URL || `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const out = "generated-artifacts/carrier-legal";
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin });
await browser.command("Emulation.setTimezoneOverride", { timezoneId: "America/Denver" });
const themeSource = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const start = themeSource.indexOf("const fixture = ") + "const fixture = ".length;
const end = themeSource.indexOf("\nawait browser.command", start);
assert(start > 15 && end > start, "Existing isolated carrier fixture must be available");
const profileFixture = themeSource.slice(start, end).trim().replace(/;$/, "");
function legalFixture() {
  const previous = window.fetch.bind(window);
  window.__legalRecords = [];
  window.__legalEvents = [];
  window.__legalCalls = [];
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (url.pathname.endsWith("/documents")) return new Response(JSON.stringify([{ id: 90, originalName: "Fictional SOS evidence.pdf", filename: "fixture.pdf", documentCategory: "Other Documents" }]), { headers: { "Content-Type": "application/json" } });
    if (!url.pathname.includes("/legal-reviews")) return previous(input, init);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    window.__legalCalls.push({ path: url.pathname, method, body });
    let result;
    if (method === "POST") {
      const record = { ...body.record, id: crypto.randomUUID(), version: 1, status: "draft", provenance: "manual", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), createdBy: "fixture", updatedBy: "fixture" };
      window.__legalRecords.push(record); window.__legalEvents.push({ id: window.__legalEvents.length + 1, action: "created", actorId: "fixture", actorName: "Fictional Reviewer", createdAt: record.createdAt, record: structuredClone(record) }); result = { record };
    } else if (method === "PATCH") {
      const record = window.__legalRecords.find(r => url.pathname.endsWith(`/${r.id}`));
      if (body.record) Object.assign(record, body.record);
      if (body.action === "review") record.status = "reviewed";
      record.version++; window.__legalEvents.push({ id: window.__legalEvents.length + 1, action: body.action, actorId: "fixture", actorName: "Fictional Reviewer", createdAt: new Date().toISOString(), record: structuredClone(record) }); result = { record };
    } else if (url.pathname.endsWith("/history")) {
      const items = window.__legalEvents.filter(e => e.record.id === url.pathname.split("/").at(-2)).reverse();
      result = { items, total: items.length, page: 1, pageSize: 15 };
    }
    else result = { items: window.__legalRecords.filter(r => r.kind === url.searchParams.get("kind")), total: window.__legalRecords.filter(r => r.kind === url.searchParams.get("kind")).length,
      page: 1, pageSize: 15, canApprove: true, legacy: {}, provider: { searchAvailable: false, filingAvailable: false, directoryUrl: "https://www.nass.org/business-services/ucc-filings", message: "No external search or filing provider is connected. Manual evidence is not independently verified." } };
    return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
  };
}
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${profileFixture})();(${legalFixture.toString()})();` });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function click(text, dialog = true) {
  const box = await browser.evaluate(`(() => { const scope=${dialog ? "document.querySelector('[role=dialog]')" : "document"};const e=[...scope.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}); if(!e)throw new Error('Button not found: '+${JSON.stringify(text)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", ...box, button: "left", clickCount: 1 });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", ...box, button: "left", clickCount: 1 });
  await pause(100);
}
async function fill(label, value) {
  await browser.evaluate(`(() => {const labels=[...document.querySelectorAll('[role=dialog] label')];const l=labels.find(e=>e.textContent.includes(${JSON.stringify(label)}));const e=(l?.htmlFor?document.getElementById(l.htmlFor):null)||l?.parentElement.querySelector('input:not([type=file]),select,textarea');if(!e)throw new Error('Field not found: '+${JSON.stringify(label)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
}
const checks = [];
try {
  for (const [width, height, size] of [[1440,1000,"desktop"],[820,1180,"tablet"],[390,844,"mobile"]]) {
    await browser.setViewport(width, height);
    await browser.navigate(`${origin}/${size === "tablet" ? "carriers/1081" : "clients/1080"}`);
    await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')", 45000);
    assert.equal(await browser.evaluate("window.__legalCalls.length"), 0, "Profiles must not fetch legal data before opening");
    for (const [kind, title] of [["ucc","Review UCC"],["corporate","Review Corp"]]) {
      await click(title, false);
      await browser.waitFor("!!document.querySelector('[role=dialog]')&&document.body.textContent.includes('No external search or filing provider is connected')", 15000);
      // Let the existing dialog entrance transform settle before pointer clicks.
      await pause(300);
      const state = await browser.evaluate(`(() => {const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect();return{buttons:[...d.querySelectorAll('button')].map(b=>b.textContent.trim()),overflow:r.width>innerWidth+1||r.left<0,body:d.textContent};})()`);
      assert.equal(state.overflow, false, `${size} ${kind} dialog must fit the viewport`);
      await click(state.buttons.find(b=>/New/.test(b)));
      await browser.waitFor("!!document.querySelector('[role=dialog] form')", 10000);
      await fill("Legal", `Fictional ${kind} verification`);
      await fill("Jurisdiction", "CO");
      await fill("Observed", "2026-01-01");
      await click("Create record");
      await browser.waitFor(`window.__legalRecords.some(r=>r.kind===${JSON.stringify(kind)})`, 10000);
      await browser.waitFor(`!![...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Edit draft')`, 10000);
      await click("Edit draft");
      await fill("Legal", `Fictional ${kind} edited`);
      await click("Save draft");
      await browser.waitFor(`window.__legalRecords.some(r=>r.kind===${JSON.stringify(kind)}&&r.legalName.endsWith('edited'))`, 10000);
      const payload = await browser.evaluate("window.__legalCalls.filter(c=>c.method==='PATCH').at(-1).body.record");
      assert.equal(Object.hasOwn(payload, "status"), false, "Draft editing must exclude server-owned metadata");
      assert.equal(await browser.evaluate("document.querySelector('[role=dialog]').textContent.includes(new Date('2026-01-01').toLocaleDateString(undefined,{dateStyle:'medium',timeZone:'UTC'}))"), true, "Legal dates must not shift in Denver time");
      await browser.evaluate("[...document.querySelectorAll('[role=dialog], [role=dialog] *')].forEach(e=>{if(e.scrollTop)e.scrollTop=0})");
      await pause(100);
      await writeFile(`${out}/${size}-${kind}.jpg`, await browser.screenshot());
      checks.push({ size, kind, create: true, edit: true, fitsViewport: true, lazyLoad: true });
      await click("Close");
      await browser.waitFor("!document.querySelector('[role=dialog]')");
    }
  }
  assert.deepEqual(browser.exceptions, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ checks, runtimeErrors: browser.exceptions }, null, 2));
  console.log(JSON.stringify({ checks: checks.length, createdAndEdited: checks.length, runtimeErrors: browser.exceptions }));
} catch (error) {
  await writeFile(`${out}/failure.jpg`, await browser.screenshot());
  console.error(JSON.stringify(await browser.evaluate("({body:document.querySelector('[role=dialog]')?.textContent,labels:[...document.querySelectorAll('[role=dialog] label')].map(e=>e.textContent),calls:window.__legalCalls})")));
  throw error;
} finally { await browser.close(); }
