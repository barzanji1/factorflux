// Compiled real staff UI with fictional identities/data. Every API is intercepted.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:8419`;
const out = "generated-artifacts/accent-themes";
await mkdir(out, { recursive: true });
const browser = await presenceBrowser({ origin });
function fixtures() {
  const user = { id: "fictional-accent-reviewer", role: "admin", status: "active", firstName: "Jordan", lastName: "Morgan", email: "reviewer@example.invalid", username: "fictional-reviewer", verified: true };
  const saved = () => localStorage.getItem("fixture:server-accent") || "arctic-teal";
  const permissions = ["clients", "carriers", "invoices", "factoring", "reports", "chat", "portal_submissions", "client_email", "documents", "drivers", "tasks", "settings"];
  localStorage.setItem("isAuthenticated", "true"); localStorage.setItem("user", JSON.stringify({ ...user, accentTheme: saved() }));
  const original = window.fetch.bind(window);
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  const meta = { viewer: { id: user.id, role: user.role }, generatedAt: new Date().toISOString() };
  window.__accentRequests = [];
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!url.pathname.startsWith("/api/")) return original(input, init);
    const p = url.pathname, method = init.method || "GET";
    window.__accentRequests.push({ p, method });
    if (p === "/api/auth/verify" || p === "/api/auth/session") return json({ user: { ...user, accentTheme: saved() }, permissions, identity: { role: "staff" } });
    if (p === "/api/auth/permissions") return json({ permissions });
    if (p === "/api/auth/user" || p === "/api/user/profile") return json({ ...user, accentTheme: saved(), theme: "dark" });
    if (p === "/api/user/accent-theme") {
      if (method === "PATCH") {
        if (init.headers["X-FactorFlux-Preference-User"] !== user.id) return json({}, 409);
        localStorage.setItem("fixture:server-accent", JSON.parse(init.body).accentTheme);
      }
      return json({ userId: user.id, accentTheme: saved() });
    }
    if (p === "/api/agent-dashboard/financial") return json({ ...meta,
      kpis: { readyToFund: 52700.75, inReview: 1, openFollowups: 2, aging60Plus: 5, fundedThisWeek: 7500, pendingActions: 3 },
      months: ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((month, i) => ({ month, invoiced: [90000, 55000, 92000, 30000, 60000, 80000][i], collected: [70000, 40000, 80000, 20000, 50000, 65000][i] })),
      actionGrid: { docsPending: 1, recentInvoices: [], readyToFundCount: 2, readyToFundAmount: 52700.75, openFollowups: 2, overdueFollowups: 1, dueTodayFollowups: 1, openChargebacks: 0, chargebackAmount: 0, oldestChargebackDays: null, aging60Count: 5, aging60Amount: 12500, brokerCount: 2 } });
    if (p === "/api/agent-dashboard/followups") return json({ ...meta, followUps: [], totalCount: 0, limit: 15 });
    if (p === "/api/agent-dashboard/activity") return json({ ...meta, activity: [], nextCursor: null, limit: 15, summary: { todayCount: 0, mostActive: null, lastActionAt: null } });
    if (p === "/api/agent-dashboard/alerts") return json({ ...meta, alerts: [], alertCounts: { email_bounced: 0, ocr_failed: 0 } });
    if (p === "/api/agent-dashboard/queue") return json({ ...meta, queueGroups: [], queueCount: 0, limit: 15 });
    if (p === "/api/users" || p === "/api/processors") return json([user]);
    if (p === "/api/announcements") return json({ items: [], nextOffset: null, total: 0, canReview: true });
    if (p === "/api/service-tickets") return json({ tickets: [], total: 0, pendingCount: 0, page: 1, pageSize: 15 });
    if (p === "/api/time-tracking/status") return json({ isClocked: false, currentEntry: null });
    if (p.includes("unread-count")) return json({ count: 0 });
    if (p.includes("notifications")) return json({ notifications: [], total: 0 });
    if (method !== "GET" && !p.includes("presence")) return json({ message: "Unconfigured fictional mutation" }, 503);
    return json([]);
  };
}
await browser.command("Page.addScriptToEvaluateOnNewDocument", { source: `(${fixtures.toString()})();` });
const evaluate = browser.evaluate;
async function click(expression) {
  const point = await evaluate(`(()=>{const e=${expression};if(!e)throw Error("Missing pointer target");e.scrollIntoView({block:"center",inline:"nearest"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
async function appearance() {
  await browser.navigate(`${origin}/settings`);
  await browser.waitFor("!![...document.querySelectorAll('[role=tab]')].find(n=>n.textContent.includes('Appearance'))");
  await click("[...document.querySelectorAll('[role=tab]')].find(n=>n.textContent.includes('Appearance'))");
  await browser.waitFor("document.querySelectorAll('.ff-accent-option').length===4");
}
async function screenshot(name) { await writeFile(`${out}/${name}.jpg`, await browser.screenshot()); }
const themes = ["arctic-teal", "rose-pink", "ember-orange", "crimson-red"];
const result = { fixtures: true, productionBuild: true, themes: {}, mobile: {} };
try {
  await browser.setViewport(1440, 1000);
  for (const theme of themes) {
    await appearance();
    await click(`document.querySelector('.ff-accent-option[data-accent-theme="${theme}"]')`);
    await browser.waitFor(`document.documentElement.dataset.accentTheme==='${theme}'&&document.querySelector('.ff-accent-setting__feedback').textContent.includes('Saved')`);
    assert.equal(await evaluate(`document.querySelector('.ff-accent-option[aria-checked=true]').dataset.accentTheme`), theme);
    await screenshot(`${theme}-settings`);
    // Reload exercises prepaint cache + verified snapshot, not just in-memory styling.
    await browser.navigate(`${origin}/`);
    await browser.waitFor("!!document.querySelector('.ff-neu-kpi-card')&&!!document.querySelector('.recharts-surface')");
    await browser.waitFor(`document.documentElement.dataset.accentTheme==='${theme}'`);
    await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
    result.themes[theme] = await evaluate(`(()=>{
      const card=document.querySelector('.ff-neu-kpi-card'), shell=document.querySelector('.ff-financial-dashboard-shell');
      const style=getComputedStyle(shell), s=getComputedStyle(card);
      const badge=document.createElement('span');badge.dataset.ffSurface='badge';badge.dataset.ffNeuTone='accent';badge.className='ff-institutional-neu-badge';badge.textContent='Under Review';shell.querySelector('main').append(badge);
      const semantics={success:style.getPropertyValue('--ff-backoffice-success').trim(),warning:style.getPropertyValue('--ff-backoffice-warning').trim(),danger:style.getPropertyValue('--ff-backoffice-danger').trim(),review:getComputedStyle(badge).color,reviewBackground:getComputedStyle(badge).backgroundColor};badge.remove();
      // Compare the carousel viewport, not its intentionally auto-moving copies.
      const geometry=[...document.querySelectorAll('.ff-neu-kpi-carousel,.ff-neu-chart-card')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round)});
      return {accent:style.getPropertyValue('--ff-user-accent').trim(),foreground:style.getPropertyValue('--primary-foreground').trim(),semantics,geometry,
        material:{image:s.backgroundImage,shadow:s.boxShadow,blur:s.backdropFilter,filter:s.filter},
        chartStrokes:[...document.querySelectorAll('[stroke*="--ff-user-accent-chart"]')].map(e=>getComputedStyle(e).stroke),
        overflow:document.documentElement.scrollWidth>innerWidth,
        blurred:[...document.querySelectorAll('*')].filter(e=>getComputedStyle(e).backdropFilter!=='none').length,
        continuousAnimations:document.getAnimations().filter(a=>a.effect?.getTiming().iterations===Infinity&&a.playState==='running').length};
    })()`);
    assert.equal(result.themes[theme].overflow, false);
    assert.match(result.themes[theme].material.image, /gradient/);
    assert.equal(result.themes[theme].material.blur, "none");
    assert.equal(result.themes[theme].material.filter, "none");
    if (theme !== themes[0]) {
      assert.deepEqual(result.themes[theme].semantics, result.themes[themes[0]].semantics, "Status colors changed");
      assert.deepEqual(result.themes[theme].geometry, result.themes[themes[0]].geometry, "Layout changed");
      assert.notEqual(result.themes[theme].material.image, result.themes[themes[0]].material.image, "Reflection did not change");
    }
    if (theme === "crimson-red") assert.match(result.themes[theme].foreground, /0\s+0%\s+100%/);
    await screenshot(`${theme}-dashboard`);
  }
  // Compare all accents using one compiled DOM, viewport and fictional dataset.
  // Scroll, move the KPI carousel and exercise chart hover during frame sampling.
  for (const theme of [...themes, ...themes.toReversed(), ...themes]) {
    await evaluate(`document.documentElement.dataset.accentTheme='${theme}'`);
    const frame = await evaluate(`new Promise(resolve=>{
      const scroll=document.querySelector('.ff-neu-page-shell'), carousel=document.querySelector('.ff-neu-kpi-card')?.parentElement;
      const frames=[];let last, warmup=0;const start=performance.now();
      const advance=now=>{if(last&&warmup++>=30)frames.push(now-last);last=now;
        if(scroll)scroll.scrollTop=(scroll.scrollHeight-scroll.clientHeight)*(.5-Math.cos((now-start)/900*Math.PI*2)/2);
        if(carousel)carousel.scrollLeft=(now-start)/5;
        const chart=document.querySelector('.recharts-surface');if(chart){const r=chart.getBoundingClientRect();chart.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.x+r.width*(.2+(frames.length%30)/50),clientY:r.y+r.height/2}));}
        if(frames.length<120)return requestAnimationFrame(advance);
        frames.sort((a,b)=>a-b);if(scroll)scroll.scrollTop=0;if(carousel)carousel.scrollLeft=0;resolve({median:frames[60],p95:frames[114],fps:1000/(frames.reduce((a,b)=>a+b,0)/frames.length)});
      };requestAnimationFrame(advance);
    })`);
    (result.themes[theme].frames ||= []).push(frame);
  }
  await browser.setViewport(390, 844);
  for (const theme of themes) {
    await appearance(); await click(`document.querySelector('.ff-accent-option[data-accent-theme="${theme}"]')`);
    await browser.waitFor("document.querySelector('.ff-accent-setting__feedback').textContent.includes('Saved')");
    const mobile = await evaluate(`(()=>{const cards=[...document.querySelectorAll('.ff-accent-option')].map(e=>{const r=e.getBoundingClientRect();return {x:r.x,width:r.width}});return {overflow:document.documentElement.scrollWidth>innerWidth,cards}})()`);
    assert.equal(mobile.overflow, false); assert(mobile.cards.every(c => c.x >= 0 && c.x + c.width <= 390));
    result.mobile[theme] = mobile; await screenshot(`${theme}-mobile`);
  }
  assert.equal(browser.exceptions.length, 0, JSON.stringify(browser.exceptions));
  result.runtimeExceptions = browser.exceptions;
  await writeFile(`${out}/results.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  await writeFile(`${out}/failure.json`, JSON.stringify({ error: String(error), exceptions: browser.exceptions,
    page: await evaluate(`({url:location.href,text:document.body.innerText,requests:window.__accentRequests})`) }, null, 2));
  await screenshot("failure");
  throw error;
} finally { await browser.close(); }
