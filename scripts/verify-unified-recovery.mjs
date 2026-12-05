import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const fixture = JSON.parse(await readFile("generated-artifacts/access-browser-fixtures.json", "utf8"));
const base = `http://${process.env.REPLIT_DEV_DOMAIN}:3000`;
const browser = await presenceBrowser({ origin: base });
const evaluate = browser.evaluate;
async function fill(selector, value) {
  await evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,${JSON.stringify(value)});node.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
try {
  await browser.setViewport(390, 844);
  await browser.navigate(`${base}/login`);
  await browser.waitFor("!!document.querySelector('#ff-login-email')");
  await fill("#ff-login-email", fixture.carrierEmail);
  await fill("#ff-login-password", fixture.password);
  await new Promise(resolve => setTimeout(resolve, 80));
  await evaluate("document.querySelector('.ff-login-submit').click()");
  await browser.waitFor("location.pathname==='/portal'&&!!document.querySelector('.cp-header-note')");
  await browser.navigate(`${base}/reset-password#token=${fixture.resetToken}`);
  await browser.waitFor("document.querySelectorAll('input[type=password]').length===2");
  assert.equal(await evaluate("location.hash"), "");
  await fill('input[type="password"]', fixture.newPassword);
  await evaluate(`(()=>{const n=document.querySelectorAll('input[type=password]')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,${JSON.stringify(fixture.newPassword)});n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await new Promise(resolve => setTimeout(resolve, 80));
  await evaluate("document.querySelector('button[type=submit]').click()");
  await browser.waitFor("!!document.querySelector('.ff-entry__success')");
  assert.equal(await evaluate("fetch('/api/auth/session',{credentials:'include'}).then(r=>r.status)"), 401);
  const oldLogin = await evaluate(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({username:${JSON.stringify(fixture.carrierEmail)},password:${JSON.stringify(fixture.password)}})}).then(r=>r.status)`);
  assert.equal(oldLogin, 401);
  await browser.navigate(`${base}/login`);
  await browser.waitFor("!!document.querySelector('#ff-login-email')");
  await fill("#ff-login-email", fixture.carrierEmail);
  await fill("#ff-login-password", fixture.newPassword);
  await new Promise(resolve => setTimeout(resolve, 80));
  await evaluate("document.querySelector('.ff-login-submit').click()");
  await browser.waitFor("location.pathname==='/portal'&&!!document.querySelector('.cp-header-note')");
  await writeFile("generated-artifacts/unified-access/recovery-results.json", JSON.stringify({
    passed: true, checks: ["Mobile reset form submitted", "Bearer fragment removed", "Previous session invalidated", "Old password rejected", "New password signs in to Client Portal"],
  }, null, 2));
  console.log("Web password recovery passed: session invalidation, old-password rejection and new-password login.");
} finally { await browser.close(); }
