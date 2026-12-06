// Compiled frontend, fictional in-browser APIs only. Never contacts Twilio.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const out = "generated-artifacts/sms/conversation-checks";
await mkdir(out, { recursive: true });
const source = await readFile("scripts/verify-sms-ui.mjs", "utf8");
const sourceFixture = await readFile("scripts/verify-carrier-profile-theme.mjs", "utf8");
const fixture = sourceFixture.slice(sourceFixture.indexOf("const fixture = ") + "const fixture = ".length, sourceFixture.indexOf("\nawait browser.command")).trim().replace(/;$/, "");
const sms = source.slice(source.indexOf("function smsFixture()"), source.indexOf('\nawait browser.command("Page.addScript'));
function denseFixture() {
  const previous = window.fetch;
  window.__smsLive = false;
  window.__smsMode = "dense";
  window.fetch = async (input, init) => {
    const response = await previous(input, init);
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!/^\/api\/sms\/(carrier|broker)\/\d+$/.test(url.pathname) || init?.method === "POST") return response;
    const data = await response.json();
    const page = Number(url.searchParams.get("page") || 1);
    data.config.readiness = {
      connection: { state: "configured_unverified", label: "Credentials configured · connection unverified" },
      sender: { state: "configured_unverified", label: "Sender configured · provider readiness unverified" },
      approval: { state: "not_confirmed", label: "Messaging approval not confirmed" }, webhooksEnabled: false,
    };
    data.config.message = "Live SMS is disabled. History remains available.";
    if (window.__smsMode === "error") return Response.json({ message: "Fictional history unavailable" }, { status: 503 });
    if (window.__smsMode === "noConsent") data.contacts[0].consent = "revoked";
    if (window.__smsMode === "suppressed") data.contacts[0].suppressed = true;
    if (window.__smsMode === "empty") { data.items = []; data.total = 0; }
    else {
      data.items = Array.from({ length: 15 }, (_, index) => {
        const n = 45 - (page - 1) * 15 - index;
        return {
          id: `fictional-${n}`, body: `${n} · Fictional ${n % 2 ? "carrier reply" : "staff update"} about secure document review. No actual SMS.`,
          direction: n % 2 ? "inbound" : "outbound", status: n % 2 ? "received" : n === 44 ? "failed" : "delivered",
          contact_name: "Fictional Contact", phone: "+13035550101", actor_id: n % 2 ? null : "fictional-staff",
          created_at: new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString(),
        };
      });
      data.total = 45;
    }
    return Response.json(data);
  };
}
const browser = await presenceBrowser({ origin });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function click(text) {
  const expression = `(()=>{const e=[...document.querySelector('[role=dialog]').querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e||e.disabled)throw Error('Missing/disabled button');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`;
  const point = await browser.evaluate(expression);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await browser.command("Input.dispatchMouseEvent", { type, ...point, ...(type !== "mouseMoved" ? { button: "left", clickCount: 1 } : {}) });
  await pause(180);
}
const results = { themes: [], scroll: {}, cases: [], keyboard: {}, errors: [] };
try {
  await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture})();${sms};smsFixture();(${denseFixture.toString()})();` });
  await browser.setViewport(1440, 1000);
  await browser.navigate(origin + "/clients/1080");
  await browser.waitFor("!!document.querySelector('.carrier-neu-tabs')", 45000);
  await browser.evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Send SMS').click()");
  await browser.waitFor("document.querySelectorAll('[data-sms-history] article[data-direction]').length===15");
  for (const theme of ["arctic-teal", "rose-pink", "ember-orange", "crimson-red"]) {
    await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);
    await pause(100);
    const values = await browser.evaluate(`(()=>{const h=document.querySelector('[data-sms-history]');h.scrollTop=h.scrollHeight;const e=document.querySelector('[data-direction=outbound] .sms-bubble');return{accent:getComputedStyle(document.documentElement).getPropertyValue('--ff-user-accent').trim(),bubble:getComputedStyle(e).backgroundColor,error:getComputedStyle(document.querySelector('[data-status=failed] .sms-status')).color,blur:[...document.querySelector('[role=dialog]').querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length}})()`);
    assert.equal(values.blur, 0);
    results.themes.push({ theme, ...values });
    await writeFile(`${out}/${theme}.jpg`, await browser.screenshot());
  }
  assert.equal(new Set(results.themes.map(t => t.bubble)).size, 4, "Outgoing bubbles follow all four themes");
  assert.equal(new Set(results.themes.map(t => t.error)).size, 1, "Errors remain semantic");
  const initial = await browser.evaluate(`(()=>{const h=document.querySelector('[data-sms-history]');return{top:h.scrollTop,bottom:h.scrollHeight-h.clientHeight}})()`);
  assert(Math.abs(initial.top - initial.bottom) < 2, "Initially follows latest message");
  await browser.evaluate(`(()=>{const h=document.querySelector('[data-sms-history]');h.scrollTop=80;h.dispatchEvent(new Event('scroll'));})()`);
  const readingTop = await browser.evaluate("document.querySelector('[data-sms-history]').scrollTop");
  await click("Refresh");
  await browser.waitFor("document.querySelectorAll('[data-sms-history] article[data-direction]').length===15");
  await pause(200);
  assert(Math.abs(await browser.evaluate("document.querySelector('[data-sms-history]').scrollTop") - readingTop) < 2, "Refresh does not jump away from older messages");
  // Load older is above the visible scroll range. Preserve the reader's visible
  // message offset, not the position before the deliberate scroll to the control.
  await browser.evaluate(`(()=>{const h=document.querySelector('[data-sms-history]');h.scrollTop=0;h.dispatchEvent(new Event('scroll'));})()`);
  const anchor = await browser.evaluate(`(()=>{const e=document.querySelector('[data-sms-history] [data-direction]');return{id:e.textContent,top:e.getBoundingClientRect().top}})()`);
  await click("Load older messages");
  await browser.waitFor("document.querySelectorAll('[data-sms-history] article[data-direction]').length===30");
  const offset = await browser.evaluate(`(()=>{const e=[...document.querySelectorAll('[data-sms-history] [data-direction]')].find(e=>e.textContent===${JSON.stringify(anchor.id)});return e.getBoundingClientRect().top})()`);
  assert(Math.abs(offset - anchor.top) < 3, "Prepending older records preserves the visible anchor");
  results.scroll = { initialLatest: true, refreshPreserved: true, olderAnchorDelta: offset - anchor.top, loaded: 30 };
  await browser.evaluate("window.__smsMode='noConsent';window.__smsLive=true");
  await click("Refresh"); await browser.waitFor("document.querySelector('[role=dialog]').textContent.includes('Consent: revoked')");
  assert(await browser.evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Send Message').disabled"));
  results.cases.push("revoked consent blocked");
  await browser.evaluate("window.__smsMode='suppressed'");
  await click("Refresh"); await browser.waitFor("document.querySelector('[role=dialog]').textContent.includes('suppressed')");
  results.cases.push("suppressed contact warning");
  await browser.evaluate("window.__smsMode='empty'");
  await click("Refresh"); await browser.waitFor("document.querySelector('[role=dialog]').textContent.includes('No SMS history yet')");
  results.cases.push("empty history");
  await browser.evaluate("window.__smsMode='error'");
  await click("Refresh"); await browser.waitFor("document.querySelector('[role=alert]')?.textContent.includes('Fictional history unavailable')");
  results.cases.push("history failure retry");
  await browser.evaluate("window.__smsMode='dense'");
  await click("Retry loading history"); await browser.waitFor("document.querySelectorAll('[data-sms-history] article[data-direction]').length>=15");
  await click("Consent controls");
  assert.equal(await browser.evaluate("document.querySelector('[aria-label=\"Consent evidence form\"] input[type=checkbox]').checked"), false);
  assert(await browser.evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Save evidence').disabled"));
  for (const [id, value] of [["sms-consent-source", "Fictional signed form"], ["sms-disclosure-version", "fictional-v1"], ["sms-consent-evidence", "Fictional customer explicitly consented in this isolated browser fixture."]]) {
    await browser.evaluate(`document.getElementById(${JSON.stringify(id)}).focus()`);
    await browser.command("Input.insertText", { text: value });
  }
  await browser.evaluate("document.querySelector('[aria-label=\"Consent evidence form\"] input[type=checkbox]').click()");
  await click("Save evidence");
  await browser.waitFor("!document.querySelector('[aria-label=\"Consent evidence form\"]')");
  assert.equal(await browser.evaluate("window.__smsCalls.find(c=>c.path.endsWith('/consent')).body.affirmed"), true);
  results.cases.push("explicit consent evidence retained");
  await click("Inbound review");
  await browser.waitFor("document.querySelector('[aria-label=\"Restricted inbound SMS review\"]').textContent.includes('Fictional unassigned inbound reply')");
  await browser.evaluate("document.querySelector('input[id^=\"review-note-\"]').focus()");
  await browser.command("Input.insertText", { text: "Fictional verified contact association for this isolated fixture" });
  await click("Associate");
  assert.equal(await browser.evaluate("window.__smsCalls.filter(c=>c.path.endsWith('/associate')).length"), 1);
  results.cases.push("restricted inbound association retained");
  await click("Close review");
  await browser.setViewport(390, 500); await pause(200);
  const keyboard = await browser.evaluate(`(()=>{document.querySelector('#sms-body').focus();const d=document.querySelector('[role=dialog]').getBoundingClientRect(),c=document.querySelector('[data-sms-composer]').getBoundingClientRect();return{dialogBottom:d.bottom,composerBottom:c.bottom,composerTop:c.top,height:innerHeight}})()`);
  assert(keyboard.composerBottom <= keyboard.height + 1 && keyboard.composerTop >= 0, "Composer fits reduced keyboard-like viewport");
  results.keyboard = keyboard;
  await writeFile(`${out}/mobile-keyboard.jpg`, await browser.screenshot());
  await browser.setViewport(390, 844); await pause(100);
  const visualKeyboard = await browser.evaluate(`(()=>{const v=window.visualViewport;Object.defineProperty(v,'height',{value:440,configurable:true});v.dispatchEvent(new Event('resize'));return new Promise(resolve=>requestAnimationFrame(()=>{const r=document.querySelector('[data-sms-composer]').getBoundingClientRect();resolve({available:440,top:r.top,bottom:r.bottom})}))})()`);
  assert(visualKeyboard.bottom <= 440 && visualKeyboard.top >= 0, `Visual viewport shrink keeps composer above keyboard: ${JSON.stringify(visualKeyboard)}`);
  results.keyboard.visualViewportSimulation = visualKeyboard;
  await browser.command("Input.insertText", { text: "Fictional draft must not survive reopening" });
  await click("Close"); await browser.waitFor("!document.querySelector('[role=dialog]')");
  await browser.evaluate("[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Send SMS').click()");
  await browser.waitFor("!!document.querySelector('#sms-body')");
  assert.equal(await browser.evaluate("document.querySelector('#sms-body').value"), "");
  results.cases.push("reopen resets draft");
  assert.equal(await browser.evaluate("window.__smsCalls.filter(c=>c.path.endsWith('/send')).length"), 0);
  results.errors = browser.exceptions;
  assert.deepEqual(results.errors, []);
  await writeFile(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} catch (error) {
  await writeFile(`${out}/failure.jpg`, await browser.screenshot());
  console.error(await browser.evaluate("(()=>{const d=document.querySelector('[role=dialog]'),s=d&&getComputedStyle(d);return{dialog:d&&{style:d.getAttribute('style'),height:s.height,minHeight:s.minHeight,maxHeight:s.maxHeight,top:s.top,transform:s.transform},calls:window.__smsCalls,exceptions:window.__smsMode}})()"));
  throw error;
} finally { await browser.close(); }
