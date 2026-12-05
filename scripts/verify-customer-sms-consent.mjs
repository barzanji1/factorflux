// Real compiled UI, intercepted fictional APIs only. No database/provider calls.
import assert from "node:assert/strict";
import { mkdir, writeFile, copyFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const origin = process.env.CONSENT_UI_ORIGIN || `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const out = "generated-artifacts/customer-sms-consent";
await mkdir(out, { recursive: true });
await mkdir("client/public/sms-consent-examples", { recursive: true });
await mkdir("dist/public/sms-consent-examples", { recursive: true });
const browser = await presenceBrowser({ origin });
const results = [];
function fixtures() {
  localStorage.clear(); sessionStorage.clear();
  const query = new URLSearchParams(location.search), role = query.get("fixtureRole") || "carrier";
  const phone = "+13035550121";
  const profile = { id: 11, carrierId: 101, companyName: `Fictional ${role === "broker" ? "Broker" : "Carrier"} LLC`, contactName: "Jordan Morgan", email: "jordan@example.invalid", phone, mcNumber: "000000" };
  const account = { id: 11, companyName: profile.companyName, contactName: profile.contactName, email: profile.email, phone };
  window.__consentCalls = [];
  window.__prefs = { phone, consent: false, status: "not_granted", consentedAt: null, withdrawnAt: null, source: "invitation_activation", disclosureVersion: "tpf-account-sms-2026-12-05" };
  const original = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!url.pathname.startsWith("/api/")) {
      if (url.origin !== location.origin) throw new Error("External requests disabled in fictional fixtures");
      return original(input, init);
    }
    const method = init.method || "GET", body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    window.__consentCalls.push({ path: url.pathname, method, body, headers: init.headers });
    const json = data => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
    if (url.pathname === "/api/auth/invitation") return json({ email: profile.email, role, companyName: profile.companyName, expiresAt: "2026-12-15T12:00:00.000Z" });
    if (url.pathname === "/api/auth/activate") return json({ success: true, message: "Account activated. Sign in with your invited email and password.", sms: { ...body.sms, message: body.sms.consent ? "Your SMS consent has been saved. This does not send a text or change your account services." : "SMS is off. Your account services remain available." } });
    if (url.pathname === "/api/auth/session") return json({ role, landingPage: role === "carrier" ? "/portal" : "/broker/activity" });
    if (url.pathname === "/api/client/profile") return json(profile);
    if (url.pathname === "/api/broker/me") return json({ user: account, csrfToken: "fictional-csrf" });
    if (url.pathname.endsWith("/sms-preferences")) {
      if (method === "POST") { window.__prefs = { ...window.__prefs, ...body, consentedAt: body.consent ? "2026-12-05T22:00:00.000Z" : null, withdrawnAt: body.consent ? null : "2026-12-05T22:01:00.000Z", source: "customer_preferences" }; }
      return json({ ...window.__prefs, message: window.__prefs.consent ? "Your SMS consent has been saved. No text was sent." : "SMS is off. Your account services remain available." });
    }
    if (url.pathname === "/api/broker/invoices") return json({ items: [], page: 1, pageSize: 15, total: 0 });
    if (url.pathname === "/api/client/notifications") return json({ items: [], page: 1, pageSize: 15, total: 0, unread: 0 });
    return json({});
  };
}
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixtures.toString()})();` });
async function fill(selector, value) {
  await browser.evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,${JSON.stringify(value)});n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
async function capture(file, full = false) {
  if (!full) { await writeFile(file, await browser.screenshot()); return; }
  const { cssContentSize } = await browser.command("Page.getLayoutMetrics");
  const shot = await browser.command("Page.captureScreenshot", { format: "jpeg", quality: 80, captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: cssContentSize.width, height: Math.min(cssContentSize.height, 2800), scale: 1 } });
  await writeFile(file, Buffer.from(shot.data, "base64"));
}
try {
  for (const [size, width, height] of [["desktop", 1100, 1350], ["tablet", 820, 1180], ["mobile", 390, 1100]]) {
    await browser.setViewport(width, height);
    for (const role of ["carrier", "broker"]) {
      await browser.navigate(`${origin}/activate?fixtureRole=${role}#token=${"f".repeat(43)}`);
      await browser.waitFor("!!document.querySelector('#activation-sms-sms-consent')");
      assert.equal(await browser.evaluate("document.querySelector('#activation-sms-sms-consent').checked"), false);
      await fill("input[autocomplete=name]", "Jordan Morgan");
      await fill("#activation-sms-mobile", "+1 (303) 555-0121");
      await fill("input[type=password]", "Fictional-only-password-299!");
      await fill("input[type=password][autocomplete=new-password]:last-of-type", "Fictional-only-password-299!").catch(() => {});
      await browser.evaluate("(()=>{const n=document.querySelectorAll('input[type=password]')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'Fictional-only-password-299!');n.dispatchEvent(new Event('input',{bubbles:true}));})()");
      await capture(`${out}/${role}-form-${size}.jpg`, true);
      if (size === "desktop") {
        await copyFile(`${out}/${role}-form-${size}.jpg`, `client/public/sms-consent-examples/${role}-form.jpg`);
        await copyFile(`${out}/${role}-form-${size}.jpg`, `dist/public/sms-consent-examples/${role}-form.jpg`);
      }
      await browser.evaluate("document.querySelector('#activation-sms-sms-consent').click()");
      await browser.evaluate("document.querySelector('button[type=submit]').click()");
      await browser.waitFor("!!document.querySelector('.ff-entry__success')");
      assert.equal(await browser.evaluate("window.__consentCalls.find(c=>c.path==='/api/auth/activate').body.sms.consent"), true);
      await capture(`${out}/${role}-confirmation-${size}.jpg`, true);
      if (size === "desktop") {
        await copyFile(`${out}/${role}-confirmation-${size}.jpg`, `client/public/sms-consent-examples/${role}-confirmation.jpg`);
        await copyFile(`${out}/${role}-confirmation-${size}.jpg`, `dist/public/sms-consent-examples/${role}-confirmation.jpg`);
      }
      assert.equal(await browser.evaluate("document.documentElement.scrollWidth>innerWidth"), false);
      results.push({ size, role, formUnchecked: true, actualActivationForm: true, fictionalConfirmation: true, overflow: false });
      await browser.navigate(`${origin}${role === "carrier" ? "/portal/profile" : "/broker/preferences"}?fixtureRole=${role}`);
      await browser.waitFor("!!document.querySelector('#sms-preferences-mobile')");
      assert.equal(await browser.evaluate("document.querySelector('#sms-preferences-sms-consent').checked"), false);
      await browser.evaluate("document.querySelector('#sms-preferences-sms-consent').click();document.querySelector('.sms-preferences__save').click()");
      await browser.waitFor("document.querySelector('.sms-preferences__success')?.textContent.includes('saved')");
      await capture(`${out}/${role}-preferences-${size}.jpg`, true);
      await fill("#sms-preferences-mobile", "+13035550122");
      assert.equal(await browser.evaluate("document.querySelector('#sms-preferences-sms-consent').checked"), false);
      await browser.evaluate("document.querySelector('.sms-preferences__save').click()");
      await browser.waitFor("document.querySelector('.sms-preferences__success')?.textContent.includes('SMS is off')");
      const calls = await browser.evaluate("window.__consentCalls.filter(c=>c.path.endsWith('/sms-preferences')&&c.method==='POST')");
      assert.equal(calls.length, 2); assert.equal(calls[0].body.consent, true); assert.equal(calls[1].body.consent, false);
      if (role === "broker") assert.equal(calls[0].headers["X-Broker-CSRF"], "fictional-csrf");
      assert.equal(await browser.evaluate("document.documentElement.scrollWidth>innerWidth"), false);
    }
  }
  // Real invitation UI still activates with an omitted mobile number and consent.
  await browser.navigate(`${origin}/activate#token=${"g".repeat(43)}`);
  await browser.waitFor("!!document.querySelector('#activation-sms-sms-consent')");
  await fill("input[autocomplete=name]", "Fictional Non-SMS Customer");
  await browser.evaluate("for(const n of document.querySelectorAll('input[type=password]')){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'Fictional-only-password-299!');n.dispatchEvent(new Event('input',{bubbles:true}));}");
  await browser.evaluate("document.querySelector('button[type=submit]').click()");
  await browser.waitFor("!!document.querySelector('.ff-entry__success')");
  assert.deepEqual(await browser.evaluate("window.__consentCalls.find(c=>c.path==='/api/auth/activate').body.sms"), { phone: "", consent: false, disclosureVersion: "tpf-account-sms-2026-12-05" });
  for (const path of ["/sms-consent", "/privacy", "/sms-terms", "/register"]) {
    await browser.navigate(origin + path);
    await browser.waitFor("!!document.querySelector('main h1')");
    const text = await browser.evaluate("document.body.textContent");
    if (path === "/register") assert(text.includes("invitation-only"));
    else assert(text.includes("Trucking Pros Financial"));
    assert.equal(await browser.evaluate("document.documentElement.scrollWidth>innerWidth"), false);
    if (path === "/sms-consent") {
      assert.equal(await browser.evaluate("document.querySelectorAll('form').length"), 0);
      assert.equal(await browser.evaluate("document.querySelectorAll('.sms-public img').length"), 4);
    }
    assert.equal(await browser.evaluate("window.__consentCalls.some(c=>c.path==='/api/auth/session')"), false);
    await capture(`${out}/public-${path.slice(1)}-mobile.jpg`, true);
  }
  assert.deepEqual(browser.exceptions, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ results, optionalSubmissionPassed: true, publicRoutesPassed: true, actualProviderCalls: 0, browserExceptions: browser.exceptions }, null, 2));
  console.log(JSON.stringify({ views: results.length, preferenceFlows: 6, publicRoutes: 4, providerCalls: 0, exceptions: browser.exceptions }));
} finally { await browser.close(); }
