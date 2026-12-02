// Finite compiled-UI verification. Ticket API fixtures stay in this process:
// never create permanent tickets, alter real funding, or send carrier email.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { StringDecoder } from "node:string_decoder";

const origin = process.env.NEU_SMOKE_BASE_URL;
assert.ok(origin, "Run through scripts/verify-production-performance.ts");
const output = "generated-artifacts/service-tickets";
await mkdir(output, { recursive: true });
const profile = await mkdtemp(`${tmpdir()}/service-ticket-ui-`);
const pdfPath = `${profile}/ticket.pdf`;
await writeFile(pdfPath, "%PDF-1.4\n% Fictional browser upload fixture\n%%EOF\n");
const browser = spawn("/repl/tools/bin/chromium", [
  "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-pipe",
  "--no-proxy-server", "--no-first-run", `--user-data-dir=${profile}`,
  `--host-resolver-rules=MAP ${new URL(origin).hostname} 127.0.0.1`,
  `--unsafely-treat-insecure-origin-as-secure=${origin}`, "about:blank",
], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const pending = new Map(), decoder = new StringDecoder("utf8");
let sequence = 0, session, buffer = "", ticket = null, funded = false;
const failures = [], actions = [], checks = [];
const now = new Date().toISOString(), number = `UI-${Date.now()}`;
const fixtureHistory = status => ({ id: Date.now(), old_status: ticket?.status ?? null, new_status: status, changed_by_user_id: "fixture-actor", changed_by_role: status === "pending_broker" ? "carrier" : ["edited", "rejected", "approved"].includes(status) ? "broker" : "staff", note: null, snapshot: {}, created_at: now });
async function intercept(event) {
  const url = new URL(event.request.url), path = url.pathname;
  let data;
  if (path === "/api/portal/me") data = { id: 901, email: "fictional@example.test", companyName: "Fictional UI Carrier", status: "active" };
  else if (path === "/api/broker/me") data = { user: { id: 902, contactName: "Fictional Contact", companyName: "Fictional UI Broker", email: "fictional-broker@example.test" }, csrfToken: "fixture-csrf" };
  else if (path === "/api/portal/submissions") data = [];
  else if (path === "/api/portal/chat") data = { unreadCount: 0 };
  else if (path.includes("/service-tickets")) {
    const base = path.replace(/^\/api\/(?:portal\/|broker\/)?service-tickets/, "");
    const role = path.startsWith("/api/portal/") ? "carrier" : path.startsWith("/api/broker/") ? "broker" : "staff";
    if (base === "/brokers") data = [{ id: 903, name: "Fictional UI Broker" }];
    else if (base.endsWith("/funded-invoices")) data = funded ? [{ id: 8801, invoice_number: "INV-FIXTURE-8801", carrier_invoice_number: null, advance_paid_at: now }] : [];
    else if (base === "" && event.request.method === "POST") {
      ticket = { id: 7701, ticket_number: number, carrier_id: 901, broker_id: 903, carrier_name: "Fictional UI Carrier", broker_name: "Fictional UI Broker",
        date_of_service: "2026-12-02", hours: "8.00", rate: "100.00", fuel_surcharge: "0.00", total: "800.00", original_hours: "8.00", original_rate: "100.00",
        original_total: "800.00", status: "pending_broker", edit_note: null, rejection_note: null, funding_invoice_id: null, created_at: now, updated_at: now, history: [fixtureHistory("pending_broker")] };
      actions.push({ role, action: "submit" }); data = ticket;
    } else if (base.endsWith("/decision")) {
      const body = JSON.parse(event.request.postData || "{}");
      const old = ticket.status;
      const status = { edit: "edited", approve: "approved", reject: "rejected", process: "processing", paid: "paid" }[body.action];
      if (role === "broker") assert.equal(event.request.headers["X-Broker-CSRF"] || event.request.headers["x-broker-csrf"], "fixture-csrf");
      if (body.action === "edit") Object.assign(ticket, { hours: String(body.hours), rate: String(body.rate), fuel_surcharge: String(body.fuelSurcharge), total: "795.00", edit_note: body.note });
      if (body.action === "paid") { assert.equal(body.invoiceId, 8801); ticket.funding_invoice_id = body.invoiceId; }
      ticket.history.push({ ...fixtureHistory(status), old_status: old, note: body.note || null }); ticket.status = status;
      actions.push({ role, ...body }); data = ticket;
    } else if (base === "") {
      const status = url.searchParams.get("status"), search = url.searchParams.get("search") || "";
      const matches = ticket && ticket.ticket_number.includes(search) && (!status || status === "all" || status === ticket.status || status === "queue" && ["approved", "edited"].includes(ticket.status));
      data = { tickets: matches ? [ticket] : [], total: matches ? 1 : 0, pendingCount: ticket?.status === "pending_broker" ? 1 : 0, page: 1, pageSize: 15 };
    } else if (base === "/assignments") data = [];
    else data = ticket;
  } else return send("Fetch.continueRequest", { requestId: event.requestId });
  return send("Fetch.fulfillRequest", { requestId: event.requestId, responseCode: 200,
    responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Cache-Control", value: "no-store" }],
    body: Buffer.from(JSON.stringify(data)).toString("base64") });
}
browser.stdio[4].on("data", chunk => {
  buffer += decoder.write(chunk);
  let end;
  while ((end = buffer.indexOf("\0")) !== -1) {
    const raw = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!raw) continue;
    const message = JSON.parse(raw);
    if (message.method === "Fetch.requestPaused") void intercept(message.params).catch(error => failures.push(error.message));
    if (message.method === "Runtime.exceptionThrown") failures.push(message.params.exceptionDetails.text);
    const waiter = pending.get(message.id);
    if (waiter) { pending.delete(message.id); clearTimeout(waiter.timer); message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result); }
  }
});
function send(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence, timer = setTimeout(() => reject(new Error(`Browser timeout: ${method}`)), 30000);
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(`${JSON.stringify({ id, method, params, ...(scoped && session ? { sessionId: session } : {}) })}\0`);
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(expression) {
  for (let i = 0; i < 220; i++) { if (await evaluate(expression)) return; await sleep(50); }
  throw new Error(`Readiness timeout: ${expression}`);
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:"center",behavior:"instant"})`);
  // Wait for Radix's existing opening transform before measuring pointer coordinates.
  await sleep(240);
  const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e?.scrollIntoView({block:"center",behavior:"instant"});const r=e?.getBoundingClientRect();return r?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()`);
  assert.ok(point, `Control unavailable: ${selector}`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...point, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
}
async function button(text, scope = "document") {
  const selector = await evaluate(`(()=>{const e=[...${scope}.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)return null;e.setAttribute('data-ticket-ui-click','');return '[data-ticket-ui-click]';})()`);
  assert.ok(selector, `Button unavailable: ${text}`); await click(selector); await evaluate(`document.querySelector('[data-ticket-ui-click]')?.removeAttribute('data-ticket-ui-click')`);
}
async function fill(selector, value) { await click(selector); await send("Input.insertText", { text: value }); }
async function shot(name) {
  const screenshot = await send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
  await writeFile(`${output}/${name}.jpg`, Buffer.from(screenshot.data, "base64"));
}
async function navigate(path) { await send("Page.navigate", { url: `${origin}${path}` }); await sleep(300); }
try {
  const target = await send("Target.createTarget", { url: "about:blank" }, false);
  session = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true }, false)).sessionId;
  await send("Runtime.enable"); await send("Page.enable"); await send("DOM.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate("/login"); await until(`!!document.querySelector('#ff-login-email')`);
  await fill("#ff-login-email", process.env.DEV_ADMIN_EMAIL); await fill("#ff-login-password", process.env.DEV_ADMIN_PASSWORD); await click(".ff-login-submit");
  await until(`!!document.querySelector('[data-testid="section-service-tickets"]')`); checks.push("Normal staff authentication and real dashboard shell");
  await navigate("/portal/dashboard"); await until(`!!document.querySelector('[aria-label="Search physical service ticket number"]')`);
  await fill('[aria-label="Search physical service ticket number"]', number); await button("Find ticket");
  await until(`location.pathname==='/portal/tickets' && !!document.querySelector('[data-testid="service-tickets-carrier"]')`);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Search service tickets"]').value`), number); checks.push("Carrier dashboard ticket search navigates with the search value");
  await button("Submit ticket"); await until(`!!document.querySelector('select[name="brokerId"] option[value="903"]')`);
  await evaluate(`(()=>{const e=document.querySelector('select[name="brokerId"]');e.value='903';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await fill('input[name="ticketNumber"]', number);
  await evaluate(`(()=>{const e=document.querySelector('input[name="dateOfService"]');e.value='2026-12-02';e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await fill('input[name="hours"]', "8"); await fill('input[name="rate"]', "100");
  const root = await send("DOM.getDocument");
  const fileNode = await send("DOM.querySelector", { nodeId: root.root.nodeId, selector: 'input[name="file"]' });
  await send("DOM.setFileInputFiles", { nodeId: fileNode.nodeId, files: [pdfPath] });
  await until(`document.body.innerText.includes('$800.00')`); await button("Submit for review");
  await until(`document.body.innerText.includes('was submitted for broker review')`); await shot("carrier-submitted"); checks.push("Carrier upload form, live total, submission and ticket-number confirmation");
  await navigate("/broker/tickets"); await until(`!!document.querySelector('[data-testid="service-tickets-broker"]') && document.body.innerText.includes(${JSON.stringify(number)})`);
  await button(number); await until(`!!document.querySelector('[role="dialog"]')`); await button("Edit values");
  const inputSelectors = await evaluate(`(()=>{return [...document.querySelectorAll('[role="dialog"] input[type="number"]')].map((e,i)=>{e.setAttribute('data-ui-number',i);return '[data-ui-number="'+i+'"]';})})()`);
  for (const [i, value] of ["7","110","25"].entries()) {
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(inputSelectors[i])});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  }
  await fill('[role="dialog"] textarea', "Corrected service hours and fuel"); await until(`document.querySelector('[role="dialog"]').innerText.includes('$795.00')`);
  await button("Save edited ticket"); await until(`document.querySelector('[role="dialog"]').innerText.includes('Broker edit note')`); await shot("broker-edited");
  assert.equal(actions.find(a => a.action === "edit").note, "Corrected service hours and fuel"); checks.push("Broker edit, required note, total, CSRF header and original/current diff");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  await until(`!document.querySelector('[role="dialog"]')`); checks.push("Dialog closes with Escape");
  await navigate("/portal/tickets"); await until(`document.body.innerText.includes(${JSON.stringify(number)})`); await button(number);
  await until(`document.querySelector('[role="dialog"]').innerText.includes('Corrected service hours and fuel')`); checks.push("Carrier sees broker's edits and note");
  await navigate("/"); await until(`!!document.querySelector('[data-testid="section-service-tickets"]') && document.querySelector('[data-testid="section-service-tickets"]').innerText.includes(${JSON.stringify(number)})`);
  await button(number, `document.querySelector('[data-testid="section-service-tickets"]')`); await until(`!!document.querySelector('[role="dialog"]')`); await button("Mark processing"); await until(`document.querySelector('[role="dialog"]').innerText.includes('Confirm payment')`);
  await until(`document.querySelector('[role="dialog"]').innerText.includes('No qualifying funded invoice')`);
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(e=>e.textContent.trim()==='Mark paid').disabled`), true); checks.push("Mark Paid disabled without verified funding");
  funded = true; await navigate("/"); await until(`!!document.querySelector('[data-testid="section-service-tickets"]')`); await button("processing", `document.querySelector('[data-testid="section-service-tickets"]')`);
  await until(`document.querySelector('[data-testid="section-service-tickets"]').innerText.includes(${JSON.stringify(number)})`); await button(number, `document.querySelector('[data-testid="section-service-tickets"]')`);
  await until(`!!document.querySelector('[aria-label="Verified funded invoice"] option[value="8801"]')`);
  await evaluate(`(()=>{const e=document.querySelector('[aria-label="Verified funded invoice"]');e.value='8801';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await button("Mark paid"); await until(`document.querySelector('[role="dialog"]').innerText.includes('Paid')`); await shot("staff-paid");
  assert.equal(actions.find(a => a.action === "paid").invoiceId, 8801); checks.push("Staff process and paid tracker link a verified invoice without initiating payment");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  await button("History / all", `document.querySelector('[data-testid="section-service-tickets"]')`); await until(`document.querySelector('[data-testid="section-service-tickets"]').innerText.includes(${JSON.stringify(number)})`);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await navigate("/portal/tickets");
  await until(`!!document.querySelector('[data-testid="service-tickets-carrier"]')`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=window.innerWidth+1`), true); await shot("carrier-mobile"); checks.push("Paid history remains searchable; carrier mobile viewport has no page overflow");
  assert.deepEqual(failures, []);
  await writeFile(`${output}/browser-report.json`, JSON.stringify({ mode: "Compiled frontend; normal staff auth; isolated in-memory ticket/portal-identity HTTP fixtures. Backend separately tested against real SQL/S3 in rollback.", checks, actions, failures }, null, 2));
  console.log(JSON.stringify({ checks, failures, output }, null, 2));
} catch (error) {
  await shot("failure").catch(() => {});
  console.error(error.message);
  console.error(await evaluate(`document.body.innerText.slice(-3500)`).catch(() => "Unable to read browser"));
  process.exitCode = 1;
} finally {
  await send("Browser.close", {}, false).catch(() => {});
  if (browser.exitCode === null) { browser.kill("SIGKILL"); await new Promise(resolve => browser.once("exit", resolve)); }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
