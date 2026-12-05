// Real Chromium, fictional Preview fixtures, no email/provider calls.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const fixtures = JSON.parse(await readFile("generated-artifacts/access-browser-fixtures.json", "utf8"));
const base = process.env.ACCESS_VERIFY_URL || `http://${new URL(`https://${process.env.REPLIT_DEV_DOMAIN}`).hostname}:5000`;
const out = "generated-artifacts/unified-access";
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin: base });
const results = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (name, detail) => results.push({ name, detail, passed: true });
const evaluate = browser.evaluate;
async function fill(selector, value) {
  await evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(node,${JSON.stringify(value)});node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function login(email) {
  await browser.navigate(`${base}/login`);
  await browser.waitFor("!!document.querySelector('#ff-login-email')");
  await evaluate("(()=>{window.__accessRequests=[];const original=window.fetch;window.fetch=async(...args)=>{try{const r=await original(...args);window.__accessRequests.push({path:String(args[0]).split('?')[0],status:r.status});return r;}catch(e){window.__accessRequests.push({path:String(args[0]).split('?')[0],error:e.name});throw e;}};})()");
  await fill("#ff-login-email", email);
  await fill("#ff-login-password", fixtures.password);
  await pause(80);
  await evaluate("document.querySelector('.ff-login-submit').click()");
}
try {
  await browser.setViewport(1440, 1000);
  await login(fixtures.email);
  await browser.waitFor("location.pathname==='/'&&!!document.querySelector('[data-testid=\"agent-dashboard\"]:not([data-dashboard-loading])')", 40000);
  await pause(300);
  check("staff-login", "Existing login, diamond handoff and Agent Dashboard rendered.");
  await browser.navigate(`${base}/clients/${fixtures.carrierId}`);
  await browser.waitFor("[...document.querySelectorAll('button')].some(n=>n.textContent.toLowerCase().includes('invite user'))");
  await evaluate("[...document.querySelectorAll('button')].find(n=>n.textContent.toLowerCase().includes('invite user')).click()");
  await browser.waitFor("document.body.innerText.includes('Pending')||document.body.innerText.includes('pending')");
  assert(await evaluate(`document.body.innerText.includes(${JSON.stringify(fixtures.carrierEmail)})`));
  check("staff-invitation-management", "Profile invitation action loaded the company-bound invitation.");
  await writeFile(`${out}/staff-invitation-manager.jpg`, await browser.screenshot());
  await evaluate("fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(()=>{localStorage.clear();return true;})");
  for (const role of ["carrier", "broker"]) {
    await browser.navigate(`${base}/activate#token=${fixtures[`${role}Token`]}`);
    await browser.waitFor("!!document.querySelector('input[autocomplete=\"name\"]')");
    assert.equal(await evaluate("location.hash"), "");
    await fill('input[autocomplete="name"]', `Fictional ${role} Representative`);
    const passwords = "document.querySelectorAll('input[type=\"password\"]')";
    await fill('input[type="password"]', fixtures.password);
    await evaluate(`(()=>{const node=${passwords}[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,${JSON.stringify(fixtures.password)});node.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await pause(80);
    await writeFile(`${out}/${role}-activation.jpg`, await browser.screenshot());
    await evaluate("document.querySelector('button[type=\"submit\"]').click()");
    await browser.waitFor("document.body.innerText.includes('Account activated')");
    await login(fixtures[`${role}Email`]);
    await browser.waitFor(role === "carrier" ? "location.pathname==='/portal'&&!!document.querySelector('.cp-header-note')"
      : "location.pathname==='/broker/activity'&&document.body.innerText.includes('Broker Activity')", 40000);
    await pause(200);
    assert.equal(await evaluate("!!document.querySelector('[data-testid=\"agent-dashboard\"]')"), false);
    const probe = await evaluate("fetch('/api/admin/users',{credentials:'include'}).then(r=>r.status)");
    assert([401, 403].includes(probe));
    check(`${role}-login`, "Activation, server-directed landing and staff API rejection passed.");
    await browser.navigate(`${base}/reports`);
    await browser.waitFor(role === "carrier" ? "location.pathname==='/portal'&&!!document.querySelector('.cp-header-note')"
      : "location.pathname==='/broker/activity'&&document.body.innerText.includes('Broker Activity')", 30000);
    check(`${role}-direct-url`, "Unauthorized staff URL returned to the designated portal.");
    await browser.navigate(`${base}${role === "carrier" ? "/portal" : "/broker/activity"}`);
    await browser.waitFor("document.body.innerText.length>100");
    await writeFile(`${out}/${role}-landing.jpg`, await browser.screenshot());
    await evaluate("fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(()=>{localStorage.clear();return true;})");
  }
  await browser.setViewport(390, 844);
  await browser.navigate(`${base}/forgot-password`);
  await browser.waitFor("document.body.innerText.includes('Recover your access')");
  assert.equal(await evaluate("document.documentElement.scrollWidth>innerWidth"), false);
  await writeFile(`${out}/recovery-mobile.jpg`, await browser.screenshot());
  check("mobile-recovery", "390px recovery layout fits without horizontal overflow.");
  await browser.setViewport(820, 1180);
  await browser.navigate(`${base}/register`);
  await browser.waitFor("document.body.innerText.toLowerCase().includes('invitation')");
  assert.equal(await evaluate("document.documentElement.scrollWidth>innerWidth"), false);
  check("tablet-invite-only", "Tablet registration is invitation-only and fits the viewport.");
  for (const staff of fixtures.staffAccounts ?? []) {
    if (staff.role === "admin") continue;
    await login(staff.email);
    await browser.waitFor("location.pathname==='/'&&!!document.querySelector('[data-testid=\"agent-dashboard\"]:not([data-dashboard-loading])')", 40000);
    check(`${staff.role}-login`, "Existing staff destination and dashboard permissions were retained.");
    await evaluate("fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(()=>{localStorage.clear();return true;})");
  }
  const runtimeErrors = browser.exceptions.filter(error => !/favicon|Failed to load resource|Sentry|net::ERR_BLOCKED_BY_CLIENT/.test(error));
  assert.deepEqual(runtimeErrors, []);
  await writeFile(`${out}/results.json`, JSON.stringify({ results, runtimeErrors }, null, 2));
  console.log(JSON.stringify({ passed: results.length, runtimeErrors: runtimeErrors.length, report: `${out}/results.json` }));
} catch (error) {
  await writeFile(`${out}/failure.jpg`, await browser.screenshot()).catch(() => {});
  console.error(JSON.stringify(await evaluate("({path:location.pathname,heading:document.querySelector('h1')?.textContent,error:document.querySelector('.ff-login-error')?.textContent,errors:document.querySelector('[role=alert]')?.textContent})").catch(() => ({}))));
  console.error(JSON.stringify(browser.exceptions));
  console.error(JSON.stringify(await evaluate("window.__accessRequests")));
  console.error(JSON.stringify({ passed: results.map(result => result.name) }));
  throw error;
} finally {
  await browser.close();
}
