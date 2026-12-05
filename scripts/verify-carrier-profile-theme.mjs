// Compiled real application, fictional API fixtures; no backend/auth/provider writes.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const base = process.env.CARRIER_THEME_URL || `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const label = process.env.CARRIER_THEME_LABEL || "before";
const out = `generated-artifacts/carrier-profile-theme/${label}`;
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin: base });
const rows = [];
let scrollFrames;
let loadingFrameSamples = 0;
const fixture = () => {
  const originalFetch = window.fetch.bind(window);
  const user = { id: "carrier-theme-fixture-admin", role: "admin", status: "active", firstName: "Fictional", lastName: "Reviewer", username: "carrier-theme-fixture" };
  const permissions = ["clients", "carriers", "invoices", "factoring", "reports", "chat", "portal_submissions", "client_email", "documents", "drivers", "tasks"];
  localStorage.clear();
  localStorage.setItem("isAuthenticated", "true");
  localStorage.setItem("user", JSON.stringify(user));
  window.__fixtureRequests = [];
  window.__loadingSurfaces = [];
  let samples = 0;
  const sample = () => {
    if (document.querySelector(".carrier-neu-tabs")) return;
    if (document.querySelector("#root")?.children.length) {
      // Measure exposed pixels, not a white body hidden behind an opaque shell.
      const colors = [[2,2],[innerWidth/2,innerHeight/2],[innerWidth-2,innerHeight-2]].map(([x,y]) => {
        let element = document.elementFromPoint(x,y);
        while (element) {
          const color = getComputedStyle(element).backgroundColor;
          const parts = color.match(/[\d.]+/g)?.map(Number);
          if (parts?.length >= 3 && (parts.length < 4 || parts[3] > .7)) return color;
          element = element.parentElement;
        }
        return "transparent";
      });
      window.__loadingSurfaces.push(colors);
    }
    if (++samples < 1500) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!url.pathname.startsWith("/api/")) return originalFetch(input, init);
    const path = url.pathname;
    const method = init.method || (typeof input === "object" && input.method) || "GET";
    window.__fixtureRequests.push({ path, method });
    let data = [];
    if (path === "/api/auth/verify" || path === "/api/auth/session") data = { user, permissions, identity: { role: "staff" } };
    else if (path === "/api/auth/permissions") data = { permissions };
    else if (/^\/api\/clients\/\d+$/.test(path)) {
      const id = Number(path.split("/").pop());
      await new Promise(resolve => setTimeout(resolve, 650));
      data = {
        id, name: `Fictional Carrier ${id}`, status: "active", mcNumber: "TEST-ONLY", createdAt: "2026-11-01",
        email: "fictional-carrier@example.test", phone: "555-010-0100", address: "Fictional address",
        owners: [{ firstName: "Fictional", lastName: "Owner", email: "owner@example.test", phone: "555-010-0101" }],
        onboardingData: { dispatcherName: "Fictional Dispatcher", notificationEmails: ["operations@example.test"], notificationPhones: ["555-010-0102"], rules: ["Fictional operating instruction"] },
      };
    } else if (path.endsWith("/financial-summary")) data = {
      totalFunded: 1000, openAr: 500, averageDaysToPay: 12, chargebackRate: 0,
      months: [{ month: "2026-11", invoices: 2, averageDaysToPay: 12, paidInvoices: 1 }],
      revenue: [{ type: "spot", label: "Spot", amount: 1000 }], aging: [{ bucket: "Current", amount: 500 }],
    };
    else if (path === "/api/preflight/alerts") data = ["block", "ack", "info"].map((severity, i) => ({
      id: i + 1, entityType: "carrier", entityId: Number(url.searchParams.get("entityId")), severity,
      active: true, title: `Fictional ${severity} alert`, message: "Fictional profile theme verification only.",
    }));
    else if (path.endsWith("/email-log")) data = [{
      id: 1, subject: "Fictional document request", status: "sent", body: "Fictional carrier communication.",
      toEmail: "carrier@example.test", fromEmail: "operations@example.test", createdAt: "2026-12-01T12:00:00Z",
      sentAt: "2026-12-01T12:00:00Z", ccEmails: [], replyTo: "operations@example.test", sentByName: "Fictional Reviewer",
    }];
    else if (path === "/api/notes") data = [{
      id: 1, entityType: "carrier", entityId: Number(url.searchParams.get("entityId")), noteText: "Fictional operational note for expanded panel verification.",
      createdAt: "2026-12-01T12:00:00Z", author: { id: user.id, firstName: "Fictional", lastName: "Reviewer" },
    }];
    else if (/^\/api\/carrier-chat\/\d+$/.test(path)) data = { messages: [{
      id: 1, senderType: "carrier", senderName: "Fictional Carrier", message: "Fictional customer message.", createdAt: "2026-12-01T12:00:00Z",
    }] };
    else if (path.includes("unread-count")) data = { count: 0 };
    else if (path === "/api/internal/notifications") data = { notifications: [], total: 0 };
    else if (path.includes("/api/access/")) data = { invitations: [], accounts: [], items: [], total: 0 };
    else if (path === "/api/users" || path === "/api/processors") data = [user];
    else if (path === "/api/drivers") data = [{ id: 1, firstName: "Fictional", lastName: "Driver", carrierId: 1080, status: "active" }];
    else if (path.endsWith("/bank-accounts")) data = [{
      id: 1, bankName: "Fictional Bank", accountName: "Fictional Carrier", accountType: "checking",
      routingNumber: "TEST-ONLY", maskedAccountNumber: "••••0000", paymentType: "ACH",
    }];
    else if (path === "/api/clients") data = [1080, 1081].map(id => ({ id, name: `Fictional Carrier ${id}`, status: "active" }));
    else if (path.includes("presence")) data = { users: [], activeUserIds: [] };
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  };
};
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixture.toString()})()` });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const clickTab = async name => {
  assert(await browser.evaluate(`(()=>{const el=[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent.trim()===${JSON.stringify(name)});if(!el)return false;el.click();return true})()`), `Missing tab ${name}`);
  await pause(350);
};
const inspect = () => browser.evaluate(`(()=>{
  const root=document.querySelector('.carrier-neu-tabs')?.parentElement||document.querySelector('main')||document.querySelector('form');
  if(!root)return {missing:true};
  const isLight = color => {const a=color.match(/[\\d.]+/g)?.map(Number);return a&&a.length>=3&&(a.length<4||a[3]>.7)&&a.slice(0,3).every(v=>v>190)};
  const zones=[root,...document.querySelectorAll('[role=dialog]')];
  const light=zones.flatMap(zone=>[zone,...zone.querySelectorAll('div,section,header,thead,th,td,p,form,details,summary,textarea,input')])
    .filter(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>120&&r.height>15&&s.visibility!=='hidden'&&
      (isLight(s.backgroundColor)||(s.backgroundImage.match(/rgba?\\([^)]*\\)/g)||[]).some(isLight))})
    .map(e=>({tag:e.tagName,text:e.textContent.trim().slice(0,65),background:getComputedStyle(e).backgroundColor,className:String(e.className).slice(0,150)}));
  const oversized=[root,...root.querySelectorAll('.ff-access,.ff-carrier-profile-section')].filter(e=>e.getBoundingClientRect().right>innerWidth+1)
    .map(e=>({className:e.className,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}));
  return {light,oversized,overflow:document.documentElement.scrollWidth>innerWidth,tab:document.querySelector('[role=tab][aria-selected=true]')?.textContent,
    contentWidth:root.getBoundingClientRect().width,viewport:innerWidth};
})()`);
try {
  for (const [width, height, size] of [[1440, 1000, "desktop"], [820, 1180, "tablet"], [390, 844, "mobile"]]) {
    if (process.env.CARRIER_THEME_SIZE && process.env.CARRIER_THEME_SIZE !== size) continue;
    await browser.setViewport(width, height);
    for (const id of [1080, 1081]) {
      await browser.navigate(`${base}/${id === 1081 ? "carriers" : "clients"}/${id}`);
      await browser.waitFor(`document.body.textContent.includes('Fictional Carrier ${id}')&&!!document.querySelector('.carrier-neu-tabs')`, 45000);
      await pause(450);
      const pending = await browser.evaluate("window.__loadingSurfaces");
      loadingFrameSamples += pending.length;
      if (label === "after") assert.equal(pending.flat().some(color => {
        const parts = color.match(/[\d.]+/g)?.map(Number);
        return parts?.length >= 3 && (parts.length < 4 || parts[3] > .7) && parts.slice(0,3).every(n => n > 190);
      }), false, "Loading/navigation exposed a light shell background");
      for (const tab of ["Profile", "Notes", "Communications", "Messages"]) {
        await clickTab(tab);
        if (tab === "Communications") {
          await browser.evaluate(`(()=>{const d=document.querySelector('.carrier-neu-tabs details');if(d)d.open=true;})()`);
        }
        if (tab === "Notes") {
          await browser.evaluate(`document.querySelector('.ff-entity-note')?.click()`);
        }
        if (tab === "Profile") {
          await browser.evaluate(`document.querySelector('.ff-access__toggle')?.click()`);
          await pause(200);
        }
        const state = await inspect();
        rows.push({ size, id, tab, ...state });
        if (label === "after") {
          assert.equal(state.missing, undefined);
          assert.deepEqual(state.light, [], `${size}/${id}/${tab} retains a light surface: ${JSON.stringify(state.light)}`);
          assert.equal(state.overflow, false, `${size}/${id}/${tab} causes viewport overflow`);
          assert.deepEqual(state.oversized, [], `${size}/${id}/${tab} clips a profile container`);
        }
        if (id === 1080 && (size !== "tablet" || tab === "Profile")) {
          await browser.evaluate("scrollTo(0,0)");
          await writeFile(`${out}/${size}-${tab.toLowerCase()}.jpg`, await browser.screenshot());
          if (tab === "Profile") {
            for (const [selector, name] of [[".ff-access", "access-header"], ["[data-profile-alert], .ff-carrier-alert", "alerts"]]) {
              const found = await browser.evaluate(`(()=>{let el=document.querySelector(${JSON.stringify(selector)});
                if(!el&&${JSON.stringify(name)}==='alerts')el=[...document.querySelectorAll('p')].find(e=>e.textContent==='Fictional block alert');
                if(!el)return false;el.scrollIntoView({block:'center'});return true})()`);
              if (found) {
                await pause(50);
                await writeFile(`${out}/${size}-${name}.jpg`, await browser.screenshot());
              }
            }
          }
        }
        if (tab === "Profile" && id === 1080 && size === "desktop") {
          assert(await browser.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Add driver');if(!b)return false;b.click();return true})()`));
          await browser.waitFor("!!document.querySelector('[role=dialog]')");
          const dialogState = await inspect();
          rows.push({ size, id, tab: "Driver dialog", ...dialogState });
          if (label === "after") assert.deepEqual(dialogState.light, [], "Driver portal retains a light surface");
          await writeFile(`${out}/desktop-driver-dialog.jpg`, await browser.screenshot());
          await browser.command("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await browser.command("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await browser.waitFor("!document.querySelector('[role=dialog]')");
          scrollFrames = await browser.evaluate(`new Promise(resolve=>{
            let el=document.querySelector('.carrier-neu-tabs'),previous,frames=[];
            while(el&&el.scrollHeight<=el.clientHeight+5)el=el.parentElement;
            function frame(t){if(previous!==undefined)frames.push(t-previous);previous=t;
              if(el)el.scrollTop=Math.max(0,Math.sin(frames.length/12)*220+220);
              if(frames.length<120)requestAnimationFrame(frame);else{
                frames.sort((a,b)=>a-b);resolve({samples:frames.length,median:frames[60],p95:frames[114]});
              }}
            requestAnimationFrame(frame);
          })`);
        }
      }
    }
    await browser.navigate(`${base}/carriers/1080/edit`);
    await browser.waitFor("document.body.textContent.includes('Save carrier')", 30000);
    const editState = await inspect();
    rows.push({ size, id: 1080, tab: "Edit subpage", ...editState });
    if (label === "after") {
      assert.deepEqual(editState.light, [], `${size} edit subpage has a light surface`);
      assert.equal(editState.overflow, false, `${size} edit subpage overflows`);
    }
  }
  const runtimeErrors = browser.exceptions.filter(e => !/favicon|Failed to load resource|net::ERR_BLOCKED_BY_CLIENT|Sentry/.test(e));
  await writeFile(`${out}/results.json`, JSON.stringify({ rows, scrollFrames, loadingFrameSamples, runtimeErrors }, null, 2));
  assert.deepEqual(runtimeErrors, []);
  console.log(JSON.stringify({ label, checks: rows.length, lightSurfaces: rows.reduce((n,r)=>n+r.light.length,0), scrollFrames, runtimeErrors }));
} catch (error) {
  await writeFile(`${out}/failure.jpg`, await browser.screenshot()).catch(() => {});
  console.error(JSON.stringify({ state: await inspect().catch(() => null), errors: browser.exceptions.slice(-8),
    requests: await browser.evaluate("window.__fixtureRequests?.slice(-12)").catch(() => null) }));
  throw error;
} finally {
  await browser.close();
}
