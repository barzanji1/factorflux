// Compiled application + fictional browser API fixtures. Never calls a provider.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const origin = process.env.SMS_UI_ORIGIN || `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const label = process.env.SMS_UI_LABEL || "after";
const out = `generated-artifacts/sms/${label}`;
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin });
const source = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const start = source.indexOf("const fixture = ") + "const fixture = ".length;
const end = source.indexOf("\nawait browser.command", start);
const fixture = source.slice(start, end).trim().replace(/;$/, "");
function smsFixture() {
  const previous = window.fetch.bind(window);
  window.__smsCalls = [];
  window.__smsLive = false;
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin), path = url.pathname;
    const method = init.method || "GET";
    const json = data => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
    if (/^\/api\/brokers\/\d+$/.test(path)) return json({ id: 200, name: "Fictional Broker", contactPerson: "Fictional Contact", email: "broker@example.invalid", phone: "+13035550101", status: "active", paymentTerms: "net30", creditLimit: 10000 });
    if (/^\/api\/brokers\/\d+\/financial-summary$/.test(path)) return json({ totalInvoiced: 0, openAr: 0, averageDaysToPay: null, chargebackCount: 0, creditGrade: null, months: [], creditHistory: [], aging: [] });
    if (path.endsWith("/credit")) return json({ current: null, history: [] });
    if (!path.startsWith("/api/sms/")) return previous(input, init);
    const body = init.body ? JSON.parse(init.body) : null;
    window.__smsCalls.push({ path, method, body });
    if (path === "/api/sms/review") return json({ items: [{ id: "00000000-0000-4000-8000-000000000003", phone: "+13035550101", body: "Fictional unassigned inbound reply", created_at: "2026-12-01T12:00:00Z", candidates: [{ entityType: "carrier", entityId: 1080, entityName: "Fictional Carrier", contactKey: "primary", contactName: "Fictional Contact", phone: "+13035550101" }] }], total: 1, page: 1, pageSize: 15 });
    if (path.endsWith("/prepare")) return json({ confirmationToken: "00000000-0000-4000-8000-000000000001", recipient: { name: "Fictional Contact", phone: "+13035550101" }, body: body.body, segments: { encoding: "GSM-7", units: body.body.length, segments: 1 }, expiresAt: new Date(Date.now() + 300000).toISOString() });
    if (path.endsWith("/send")) return json({ message: { id: "00000000-0000-4000-8000-000000000001", status: "queued" } });
    if (method === "POST") return json({ saved: true });
    const page = Number(url.searchParams.get("page") || 1);
    return json({
      contacts: [{ key: "primary", name: "Fictional Contact", phone: "+13035550101", primary: true, consent: "granted", suppressed: false }],
      completedPayouts: [{ id: 1, invoiceId: 1, invoiceNumber: "FIXTURE-1" }],
      items: [{ id: `00000000-0000-4000-8000-${String(page + 1).padStart(12, "0")}`, body: `Fictional ${page === 1 ? "inbound reply" : "older outbound message"}`, direction: page === 1 ? "inbound" : "outbound", status: page === 1 ? "received" : "delivered", contact_name: "Fictional Contact", phone: "+13035550101", actor_id: page === 1 ? null : "fictional-staff", created_at: page === 1 ? "2026-12-01T12:00:00Z" : "2026-11-30T12:00:00Z" }],
      total: 16, page, pageSize: 15, canManageConsent: true,
      config: { liveEnabled: window.__smsLive, message: "Fixture transport only. No live SMS will be sent." },
    });
  };
}
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture})();(${smsFixture.toString()})();` });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function click(text, dialog = true) {
  const box = await browser.evaluate(`(() => {const scope=${dialog ? "document.querySelector('[role=dialog]')" : "document"};const e=[...scope.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,disabled:e.disabled}})()`);
  assert(!box.disabled, `${text} should be enabled`);
  await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await pause(160);
}
const frames = () => browser.evaluate(`new Promise(resolve=>{const frames=[];let last;let n=0;const e=document.querySelector('main')||document.querySelector('.custom-scrollbar')||document.scrollingElement; const tick=t=>{if(last!==undefined)frames.push(t-last);last=t;e.scrollTop=(Math.sin(n/10)+1)*150;if(++n<100)requestAnimationFrame(tick);else{e.scrollTop=0;frames.sort((a,b)=>a-b);resolve({median:frames[49],p95:frames[94]})}};requestAnimationFrame(tick)})`);
const results = { label, views: [], errors: [] };
try {
  for (const [size, width, height] of [["desktop", 1440, 1000], ["tablet", 820, 1180], ["mobile", 390, 844]]) {
    await browser.setViewport(width, height);
    for (const [entity, path] of [["carrier", "/clients/1080"], ["broker", "/brokers/200"]]) {
      const begin = performance.now();
      await browser.navigate(origin + path);
      await browser.waitFor(entity === "carrier" ? "!!document.querySelector('.carrier-neu-tabs')" : "document.body.textContent.includes('Fictional Broker')", 45000);
      const readyMs = performance.now() - begin;
      await pause(250);
      assert.equal(await browser.evaluate("window.__smsCalls.length"), 0, "No SMS API traffic before user opens a workflow");
      const frameStats = await frames();
      await writeFile(`${out}/${entity}-${size}-profile.jpg`, await browser.screenshot());
      if (label === "before" || process.env.SMS_UI_PROFILE_ONLY === "1") { results.views.push({ entity, size, readyMs, ...frameStats }); continue; }
      const dialogBegin = performance.now();
      await click("Send SMS", false);
      await browser.waitFor("!!document.querySelector('#sms-body')", 15000); await pause(250);
      const dialogReadyMs = performance.now() - dialogBegin;
      const dialogFrames = await browser.evaluate(`new Promise(resolve=>{const values=[];let last,n=0;const e=document.querySelector('[data-sms-history]')||document.querySelector('[role=dialog]');const tick=t=>{if(last!==undefined)values.push(t-last);last=t;e.scrollTop=(Math.sin(n/10)+1)*150;if(++n<100)requestAnimationFrame(tick);else{e.scrollTop=e.scrollHeight;values.sort((a,b)=>a-b);resolve({median:values[49],p95:values[94]})}};requestAnimationFrame(tick)})`);
      const state = await browser.evaluate(`(()=>{const d=document.querySelector('[role=dialog]'),r=d.getBoundingClientRect();return{overflow:r.left<0||r.right>innerWidth+1,color:getComputedStyle(d).backgroundColor,text:d.textContent,primary:document.querySelector('#sms-contact')?.textContent}})()`);
      assert(!state.overflow, `${entity} ${size} dialog fits viewport`);
      const conversation = await browser.evaluate("!!document.querySelector('[data-sms-history]')");
      assert.match(state.text, conversation ? /Messaging: Unavailable/ : /Live SMS is disabled/);
      assert.match(state.primary, /Fictional Contact/);
      assert.match(state.text, /Fictional inbound reply/);
      await writeFile(`${out}/${entity}-${size}-sms.jpg`, await browser.screenshot());
      await click(conversation ? "Load older messages" : "Next");
      await browser.waitFor("document.querySelector('[role=dialog]').textContent.includes('older outbound message')");
      if (!conversation) {
        await click("Previous");
        await browser.waitFor("document.querySelector('[role=dialog]').textContent.includes('inbound reply')");
      } else {
        assert(await browser.evaluate("document.querySelector('[role=dialog]').textContent.includes('inbound reply')"), "Older history appends without dropping newest messages");
      }
      await browser.evaluate("window.__smsLive=true");
      await click("Refresh");
      await browser.waitFor(conversation ? "document.querySelector('[role=dialog]').textContent.includes('Messaging: Enabled by configuration')" : "!document.querySelector('[role=dialog]').textContent.includes('Live SMS is disabled.')");
      await browser.evaluate("document.querySelector('#sms-body').focus()");
      await browser.command("Input.insertText", { text: "TPF: Fictional browser test only. Reply STOP to opt out." });
      await click(conversation ? "Send Message" : "Prepare for review");
      await browser.waitFor("document.body.textContent.includes('Final review')");
      if (entity === "carrier" && size === "desktop") {
        if (conversation) await click("Edit message");
        await browser.evaluate("document.querySelector('#sms-body').focus()");
        await browser.command("Input.insertText", { text: " Edited" });
        await browser.waitFor("!document.body.textContent.includes('Final review')");
        await browser.evaluate("document.querySelector('#sms-body').focus();document.querySelector('#sms-body').select()");
        await browser.command("Input.insertText", { text: "TPF: Edited fictional browser test. Reply STOP to opt out." });
        await click(conversation ? "Send Message" : "Prepare for review");
        await browser.waitFor("document.body.textContent.includes('Final review')");
      }
      await click("Confirm and send");
      await browser.waitFor("document.body.textContent.includes('queued')&&!document.body.textContent.includes('Final review')");
      const calls = await browser.evaluate("window.__smsCalls");
      assert.equal(calls.filter(c => c.path.endsWith("/send")).length, 1);
      assert.equal(calls.find(c => c.path.endsWith("/prepare")).body.contactKey, "primary");
      await click("Close"); await browser.waitFor("!document.querySelector('[role=dialog]')");
      results.views.push({ entity, size, readyMs, ...frameStats, dialogReadyMs, dialogFrames, composer: true, confirmation: true, pagination: true, mockSends: 1, overflow: false });
    }
    if (label !== "before" && process.env.SMS_UI_PROFILE_ONLY !== "1") {
      await browser.navigate(origin + "/sms-review");
      await browser.waitFor("document.body.textContent.includes('Fictional unassigned inbound reply')", 20000);
      await writeFile(`${out}/review-${size}.jpg`, await browser.screenshot());
      if (size === "desktop") {
        await browser.evaluate("document.querySelector('[aria-label=\"Verified contact candidate\"]').click()");
        await browser.waitFor("!!document.querySelector('[role=option]')");
        const option = await browser.evaluate("(()=>{const e=document.querySelector('[role=option]'),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
        await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...option });
        await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", ...option, button: "left", clickCount: 1 });
        await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", ...option, button: "left", clickCount: 1 });
        await browser.waitFor("!document.querySelector('[role=option]')");
        await browser.evaluate("document.querySelector('input[id^=\"sms-review-note-\"]').focus()");
        await browser.command("Input.insertText", { text: "Fictional contact identity verified for this record" });
        await click("Associate message", false);
        const associations = await browser.evaluate("window.__smsCalls.filter(c=>c.path.endsWith('/associate'))");
        assert.equal(associations.length, 1);
        assert.equal(associations[0].body.entityId, 1080);
      }
    }
  }
  results.errors = browser.exceptions;
  assert.deepEqual(results.errors, []);
  await writeFile(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} catch (error) {
  await writeFile(`${out}/failure.jpg`, await browser.screenshot());
  console.error({ runtimeErrors: browser.exceptions, state: await browser.evaluate("({text:document.querySelector('[role=dialog]')?.textContent||document.body.textContent.slice(-2000),calls:window.__smsCalls,errors:window.__fixtureRequests?.slice(-8)})") });
  throw error;
} finally { await browser.close(); }
