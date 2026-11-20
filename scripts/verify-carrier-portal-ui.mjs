// Compiled frontend + normal client/staff login. Fictional fixtures only.
// No email, live push, financial invoice, or payment is created.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import pg from "pg";
import bcrypt from "bcryptjs";
import PDFDocument from "pdfkit";

const origin = process.env.SIGNIN_TEST_URL;
assert.ok(origin, "Run via scripts/verify-production-performance.ts");
const output = "generated-artifacts/carrier-portal-verification";
await mkdir(output, { recursive: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || process.env.NEON_DATABASE_URL });
const suffix = randomUUID().slice(0, 8), email = `mobile-${suffix}@example.test`, password = `Mobile-test-${randomUUID()}`;
const staffId = `mobile-staff-${suffix}`, staffEmail = `${staffId}@example.test`;
const company = `Fictional Mobile Carrier ${suffix}`, brokerName = `Fictional Mobile Broker ${suffix}`;
let carrierId, portalId, brokerId, branchId, bankId, submissionId;
const profile = await mkdtemp(`${tmpdir()}/carrier-portal-`);
const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-proxy-server",
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank"],
{ stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
let seq = 0, session, buffer = "";
const pending = new Map(), errors = [], apiErrors = [];
browser.stdio[4].on("data", chunk => {
  buffer += chunk.toString(); let end;
  while ((end = buffer.indexOf("\0")) >= 0) {
    const raw = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    if (!raw) continue;
    const value = JSON.parse(raw), waiter = pending.get(value.id);
    if (value.method === "Runtime.exceptionThrown") errors.push("Uncaught browser exception");
    if (value.method === "Network.responseReceived" && value.params.response.url.includes("/api/client/") && value.params.response.status >= 400)
      apiErrors.push({ path: new URL(value.params.response.url).pathname, status: value.params.response.status });
    if (waiter) { pending.delete(value.id); clearTimeout(waiter.timer); value.error ? waiter.reject(Error(value.error.message)) : waiter.resolve(value.result); }
  }
});
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++seq, timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) }) + "\0");
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw Error("Browser evaluation failed");
  return r.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function screenshot(name) {
  await writeFile(`${output}/${name}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
}
async function until(expression) {
  const start = Date.now();
  while (Date.now() - start < 30000) { if (await evaluate(expression)) return; await sleep(100); }
  await screenshot("failure"); throw Error(`Timed out: ${expression}`);
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
  const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
}
async function clickText(text, tag = "button") {
  await evaluate(`(()=>{document.querySelector('[data-test-click]')?.removeAttribute('data-test-click');const e=[...document.querySelectorAll(${JSON.stringify(tag)})].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing action');e.dataset.testClick='1';})()`);
  await click("[data-test-click]");
}
async function fill(selector, text) {
  await click(selector);
  await send("Input.insertText", { text });
}
async function field(label, text) {
  const selector = await evaluate(`(()=>{const l=[...document.querySelectorAll('label')].find(e=>e.textContent.trim()===${JSON.stringify(label)});const input=l?.parentElement.querySelector('input,select,textarea');if(!input)throw Error('Missing field');input.dataset.testField='${label.replace(/[^a-z]/gi, "")}';return '[data-test-field="'+input.dataset.testField+'"]';})()`);
  await fill(selector, text);
}
async function select(label, value) {
  await evaluate(`(()=>{const l=[...document.querySelectorAll('label')].find(e=>e.textContent.trim()===${JSON.stringify(label)});const e=l.parentElement.querySelector('select');e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
}
async function go(path) { await send("Page.navigate", { url: origin + path }); }
async function pdf(name) {
  const file = `${output}/${name}.pdf`, doc = new PDFDocument(), stream = createWriteStream(file);
  doc.pipe(stream); doc.fontSize(16).text(`Fictional ${name} for isolated mobile portal verification.`);
  doc.end(); await new Promise((resolve, reject) => { stream.on("finish", resolve); stream.on("error", reject); });
  return `${process.cwd()}/${file}`;
}
const report = { compiledProductionFrontend: true, realClientLogin: true, realS3Upload: false };
try {
  const hash = await bcrypt.hash(password, 12);
  carrierId = (await pool.query("INSERT INTO clients(name,email,mc_number) VALUES($1,$2,'999999999') RETURNING id", [company,email])).rows[0].id;
  portalId = (await pool.query(`INSERT INTO carrier_portal_users(email,password_hash,carrier_id,company_name,status,client_email_verified_at)
    VALUES($1,$2,$3,$4,'active',now()) RETURNING id`, [email,hash,carrierId,company])).rows[0].id;
  brokerId = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone) VALUES($1,'Fictional Contact',$2,'5550101111') RETURNING id", [brokerName,`broker-${suffix}@example.test`])).rows[0].id;
  branchId = (await pool.query("INSERT INTO broker_branches(broker_id,branch_name) VALUES($1,'Fictional Mobile Branch') RETURNING id", [brokerId])).rows[0].id;
  bankId = (await pool.query("INSERT INTO client_vault(client_id,data_type,label,encrypted_data) VALUES($1,'bank_account','Fictional Mobile Bank','fixture-never-decrypted') RETURNING id", [carrierId])).rows[0].id;
  for (let i=0;i<17;i++) {
    const result = await pool.query(`INSERT INTO carrier_submissions(portal_user_id,carrier_id,invoice_number,load_number,broker_id,broker_name,amount,funding_status,step_2_reviewed_at)
      VALUES($1,$2,$3,$4,$5,$6,1000,$7::text::client_funding_status,CASE WHEN $7::text='under_review' THEN now() ELSE NULL END) RETURNING id`,
    [portalId,carrierId,`MOBILE-${suffix}-${i}`,`LOAD-${suffix}-${i}`,brokerId,brokerName,i===0?"under_review":"received"]);
    if(i===0)submissionId=result.rows[0].id;
  }
  await pool.query(`INSERT INTO client_notifications(event_key,portal_user_id,carrier_id,submission_id,title,body)
    VALUES($1,$2,$3,$4,'Trucking Pros Financial','Fictional review update')`, [`mobile-ui/${suffix}`,portalId,carrierId,submissionId]);
  await pool.query(`INSERT INTO users(id,email,password,auth_type,role,first_name,last_name,verified,is_test_account)
    VALUES($1,$2,$3,'local','admin','Fictional','Mobile Tester',true,true)`, [staffId,staffEmail,hash]);

  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 402,height:874,deviceScaleFactor:1,mobile:true });
  await go("/portal/sign-in"); await until("!!document.querySelector('input[type=email]')");
  await field("Email address",email); await field("Password",password); await clickText("Sign in securely");
  // Includes icon text only via DOM textContent; wait for actual data.
  await until("location.pathname==='/portal'&&document.body.textContent.includes('17')&&!!document.querySelector('.cp-stat-grid')");
  assert.equal(await evaluate("!!document.querySelector('aside')"), false);
  assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"Carrier navigation\"] a').length"),5);
  report.carrierIsolatedFromStaffShell = true;
  await screenshot("dashboard-mobile");
  await click('a[href="/portal/tracker"]');
  await until("document.querySelectorAll('.cp-submission-row').length===15");
  await clickText("Next"); await until("document.querySelectorAll('.cp-submission-row').length===2");
  report.pagination = true;
  assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"),true,"Mobile portal must not overflow horizontally");
  await screenshot("tracker-mobile");
  await click('a[href="/portal/notifications"]');
  await until("!!document.querySelector('.cp-notice-row.unread')");
  await click(".cp-notice-row");
  await until(`location.pathname==='/portal/submissions/${submissionId}'&&!!document.querySelector('.cp-timeline')`);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM client_notifications WHERE portal_user_id=$1 AND read_at IS NOT NULL",[portalId])).rows[0].n,1);
  await field("Send a message","Fictional mobile client question"); await clickText("Send message");
  await until("!!document.querySelector('.cp-note.client')");
  report.notificationReadAndDeepLink = true; report.clientNotes = true;
  await screenshot("detail-mobile");
  await click('a[href="/portal/submit"]');
  await until("!!document.querySelector('input[aria-label=\"Search brokers\"]')");
  await field("Invoice number",`UPLOAD-${suffix}`); await field("Load / reference number",`UPLOAD-LOAD-${suffix}`);
  await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(e=>e.textContent==='Invoice date');const e=l.parentElement.querySelector('input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(e,'2026-11-19');e.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await select("Load type",await evaluate("document.querySelectorAll('select')[0].options[1].value"));
  await field("Invoice amount","1250.50");
  await fill('input[aria-label="Search brokers"]',brokerName);
  await until(`!![...document.querySelectorAll('button')].find(b=>b.textContent.includes(${JSON.stringify(brokerName)}))`);
  await evaluate(`(()=>{document.querySelector('[data-test-broker]')?.removeAttribute('data-test-broker');[...document.querySelectorAll('button')].find(b=>b.textContent.includes(${JSON.stringify(brokerName)})).dataset.testBroker='1';})()`);
  await click("[data-test-broker]");
  await until(`!![...document.querySelectorAll('option')].find(o=>o.value==='${branchId}')`);
  await select("Broker branch",branchId);
  await field("Broker code","STANDARD"); await field("Driver name","Fictional Driver");
  await select("Carrier bank account",bankId);
  const files=[await pdf("rate-confirmation"),await pdf("bol")];
  for(let i=0;i<files.length;i++){
    const dom=await send("DOM.getDocument");
    const inputs=await send("DOM.querySelectorAll",{nodeId:dom.root.nodeId,selector:'input[type="file"]'});
    await send("DOM.setFileInputFiles",{nodeId:inputs.nodeIds[i],files:[files[i]]});
  }
  await click('input[type="checkbox"][required]');
  await clickText("Submit for review");
  await until("document.body.textContent.includes('Submission received')||!!document.querySelector('.cp-alert')||!!document.querySelector('.cp-error')");
  if(await evaluate("!!document.querySelector('.cp-alert')&&document.querySelectorAll('.cp-alert input[type=checkbox]').length>0")){
    const count=await evaluate("document.querySelectorAll('.cp-alert input[type=checkbox]').length");
    for(let i=0;i<count;i++)await click(`.cp-alert input[type=checkbox]:not(:checked)`);
    await clickText("Submit for review");
  }
  await until("document.body.textContent.includes('Submission received')");
  const created = (await pool.query("SELECT id FROM carrier_submissions WHERE portal_user_id=$1 AND invoice_number=$2",[portalId,`UPLOAD-${suffix}`])).rows;
  assert.equal(created.length,1);
  assert.equal((await pool.query("SELECT invoice_date::text AS date FROM carrier_submissions WHERE id=$1",[created[0].id])).rows[0].date,"2026-11-19");
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM carrier_submission_documents WHERE submission_id=$1",[created[0].id])).rows[0].n,2);
  report.realS3Upload = true;
  await screenshot("upload-success-mobile");
  await clickText("View tracker","a");await until("document.querySelectorAll('.cp-filebox').length>=2");
  await go("/invoices");
  await until("location.pathname==='/portal'&&!!document.querySelector('.cp-stat-grid')");
  report.carrierStaffRouteGuard = true;
  await click('a[href="/portal/profile"]');await until("document.body.textContent.includes('Carrier profile')");
  assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(email)})`),true);
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await screenshot("profile-desktop");
  await clickText("Sign out");await until("location.pathname==='/portal/sign-in'");
  assert.equal(await evaluate("localStorage.getItem('ff-client-session')"),null);
  await clickText("Use existing carrier portal","a");await until("location.search.includes('legacy=1')&&!!document.querySelector('form')");
  assert.equal(await evaluate("!!document.querySelector('.client-portal')"),false);
  report.legacyPortalPreserved = true;
  await go("/login");await until("!!document.querySelector('#ff-login-email')");
  await fill("#ff-login-email",staffEmail);await fill("#ff-login-password",password);await click(".ff-login-submit");
  await until("location.pathname==='/'&&!!document.querySelector('aside')");
  assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Carrier navigation\"]')"),false);
  report.staffDashboardPreserved=true;
  await screenshot("staff-dashboard-desktop");
  assert.deepEqual(errors,[]);
  report.uncaughtBrowserExceptions=errors.length;
  report.apiErrors=apiErrors;
  assert.ok(apiErrors.every(e=>e.status===409),"Only an explicit intake preflight conflict is allowed");
  await writeFile(`${output}/report.json`,JSON.stringify(report,null,2));
  console.log("Carrier portal production frontend verification passed:",JSON.stringify(report));
} finally {
  const keys=portalId?(await pool.query(`SELECT d.s3_key FROM carrier_submission_documents d JOIN carrier_submissions s ON s.id=d.submission_id WHERE s.portal_user_id=$1
    UNION SELECT s3_key FROM client_upload_intents WHERE portal_user_id=$1`,[portalId])).rows.map(r=>r.s3_key):[];
  if(portalId){
    await pool.query("DELETE FROM client_notifications WHERE portal_user_id=$1",[portalId]);
    await pool.query("DELETE FROM client_push_deliveries WHERE portal_user_id=$1",[portalId]);
    await pool.query("DELETE FROM carrier_submission_documents WHERE submission_id IN (SELECT id FROM carrier_submissions WHERE portal_user_id=$1)",[portalId]);
    await pool.query("DELETE FROM carrier_submissions WHERE portal_user_id=$1",[portalId]);
    await pool.query("DELETE FROM client_upload_intents WHERE portal_user_id=$1",[portalId]);
    await pool.query("DELETE FROM carrier_portal_users WHERE id=$1",[portalId]);
  }
  if(bankId)await pool.query("DELETE FROM client_vault WHERE id=$1",[bankId]);
  if(branchId)await pool.query("DELETE FROM broker_branches WHERE id=$1",[branchId]);
  if(brokerId)await pool.query("DELETE FROM brokers WHERE id=$1",[brokerId]);
  if(carrierId)await pool.query("DELETE FROM clients WHERE id=$1",[carrierId]);
  await pool.query("DELETE FROM users WHERE id=$1",[staffId]);
  if(keys.length){
    const cleanup=spawn(process.execPath,["--import","tsx","--input-type=module","-e",
      `import {deleteFromS3Strict} from './server/services/s3Service.ts';for(const key of ${JSON.stringify(keys)})await deleteFromS3Strict(key);`],{stdio:["ignore","ignore","inherit"]});
    assert.equal(await new Promise(resolve=>cleanup.once("exit",resolve)),0,"Test S3 cleanup failed");
  }
  try{await send("Browser.close",{},false);}catch{/* already exited */}
  browser.kill();
  if (browser.exitCode === null && browser.signalCode === null)
    await new Promise(resolve=>browser.once("exit",resolve));
  await pool.end();
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:200});
}
