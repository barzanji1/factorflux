// Inventory-driven, read-only audit. No synthetic business data or save actions.
import { readFile, writeFile } from "node:fs/promises";
import { createInteractiveAudit } from "./verify-neon-glass-interactions.mjs";

export async function auditStaffSystem({ evaluate, send, click, screenshot, sleep, output }) {
  const source = await readFile("client/src/App.tsx", "utf8");
  const registered = [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map(match => match[1]);
  const excluded = registered.filter(route => route === "*" || /^\/(?:portal(?:\/|$)|login$|landing$|download$|neu-preview$)/.test(route));
  const selectedRoutes = process.env.BACKOFFICE_STATE_AUDIT_ROUTES?.split(",");
  const routes = [...new Set(registered.filter(route => !excluded.includes(route) && (!selectedRoutes || selectedRoutes.includes(route))))];
  const report = { routes: [], states: [], excluded, blocked: [] };
  const interactive = createInteractiveAudit({ evaluate, send, click, screenshot, sleep });
  const identifiers = new Map();
  const slug = value => value.replaceAll(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "dashboard";
  // These labels were reviewed as local form-open actions, not mutations.
  const openers = {
    "/tasks": ["^(?:New|Create|Add) Task$"],
    "/calendar": ["^Add Event$"],
    "/brokers": ["^(?:New|Add) Broker$"],
    "/expenses": ["^Add Expense$"],
    "/vault": ["^(?:Add|New) Entry$"],
    "/dispatchers": ["^Add Dispatcher$"],
    "/trucks": ["^Add Truck$"],
    "/bank-transfers": ["^(?:Add|New) (?:Bank )?Transfer$"],
    "/admin": ["^Add Agent$"],
    "/document-rules": ["^Add Rule$"],
    "/chat": ["^New DM$", "^Create Channel$"],
  };
  async function navigate(route) {
    await evaluate(`(()=>{history.pushState({},'',${JSON.stringify(route)});dispatchEvent(new PopStateEvent('popstate'));})()`);
    await sleep(1900);
  }
  async function firstId(entity) {
    if (identifiers.has(entity)) return identifiers.get(entity);
    const id = await evaluate(`(async()=>{
      try{
        const response=await fetch('/api/'+${JSON.stringify(entity)}+'?limit=1',{credentials:'include'});
        if(!response.ok)return null;
        const body=await response.json();
        const rows=Array.isArray(body)?body:Object.values(body).find(Array.isArray)??[];
        return rows[0]?.id==null?null:String(rows[0].id);
      }catch{return null}
    })()`);
    identifiers.set(entity, id);
    return id;
  }
  const inspect = `(()=>{
    const overlay=[...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')].filter(e=>e.getBoundingClientRect().height>0).at(-1);
    const root=overlay??document.querySelector('.ff-institutional-root');
    if(!root)return {missing:true,path:location.pathname};
    const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>1&&r.height>1&&r.bottom>0&&r.top<innerHeight&&s.visibility!=='hidden'&&s.display!=='none'};
    const pale=[root,...root.querySelectorAll('*')].filter(visible).filter(e=>{
      if(e.closest('canvas,svg,iframe,[data-ff-print],[data-document-preview],.pdf-page,.react-pdf__Page'))return false;
      const r=e.getBoundingClientRect(),s=getComputedStyle(e),c=s.backgroundColor.match(/^rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)$/);
      return r.width>40&&r.height>20&&c&&(c[4]==null||+c[4]>=.35)&&Math.min(+c[1],+c[2],+c[3])>185&&Math.max(+c[1],+c[2],+c[3])-Math.min(+c[1],+c[2],+c[3])<35;
    }).slice(0,15).map(e=>({tag:e.tagName,classes:typeof e.className==='string'?e.className.slice(0,150):'svg'}));
    const controls=[...root.querySelectorAll('button,input,textarea,select,[role=combobox]')].filter(visible);
    return {path:location.pathname,overlay:overlay?.getAttribute('role')??null,pale,
      controlCount:controls.length,disabledCount:controls.filter(e=>e.disabled||e.getAttribute('aria-disabled')==='true').length,
      overflow:document.documentElement.scrollWidth>innerWidth+2,
      accessDenied:/Access Denied|don't have permission to access/i.test(root.innerText),
      notFound:/404 Page Not Found|page doesn't exist/i.test(root.innerText)};
  })()`;
  async function recordState(name) {
    const result = await evaluate(inspect);
    report.states.push({ name, ...result });
    await screenshot(`state-${slug(name)}`);
    return result;
  }
  for (const pattern of routes) {
    let route = pattern;
    if (route.includes(":id")) {
      let entity = route.split("/")[1];
      if (entity === "carriers") entity = "clients";
      if (entity === "fuel-advance") entity = "fuel-advances";
      const id = await firstId(entity);
      if (!id) {
        report.blocked.push({ route: pattern, reason: "No accessible existing record for this detail route" });
        continue;
      }
      route = route.replace(":id", encodeURIComponent(id));
    }
    await navigate(route);
    const sample = await evaluate(inspect);
    report.routes.push({ route: pattern, actualRoute: route, ...sample });
    await screenshot(`route-${slug(pattern)}`);
    await interactive.route(pattern);
    console.log(JSON.stringify({ route: pattern, paleSurfaces: sample.pale?.length, controls: sample.controlCount, unavailable: sample.missing || sample.accessDenied || sample.notFound || false }));
    // Open existing declarative Radix menus/popovers without committing actions.
    // Exclude record mutations, transactions, notifications, and downloads.
    const safe = await evaluate(`(()=>{
      const skip=/delete|remove|submit|approve|reject|send|fund|pay|issue|process|clock|export|import|backup|run|sync|sign out|log out/i;
      const buttons=[...document.querySelectorAll('main button[aria-haspopup],main [data-ff-ui="popover-trigger"]')];
      return buttons.filter(e=>{
        const r=e.getBoundingClientRect();
        return !e.disabled&&r.width>0&&r.height>0&&!skip.test(e.getAttribute('aria-label')||e.textContent);
      }).slice(0,2).map(e=>{
        const marker='audit-trigger-'+Math.random().toString(36).slice(2);
        e.setAttribute('data-audit-trigger',marker);
        return '[data-audit-trigger="'+marker+'"]';
      });
    })()`);
    for (let i = 0; i < safe.length; i++) {
      try {
        await click(safe[i]);
        await sleep(200);
        await recordState(`${pattern}-menu-${i + 1}`);
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      } catch {
        report.blocked.push({ route: pattern, reason: "A read-only menu trigger could not be inspected" });
      }
    }
    for (const expression of openers[pattern] ?? []) {
      const selector = await evaluate(`(()=>{
        const re=new RegExp(${JSON.stringify(expression)},'i');
        const e=[...document.querySelectorAll('main button')].find(e=>!e.disabled&&(re.test(e.textContent.trim())||re.test(e.getAttribute('aria-label')||'')));
        if(!e)return null;e.setAttribute('data-audit-trigger','form-open');return '[data-audit-trigger="form-open"]';
      })()`);
      if (!selector) {
        report.blocked.push({ route: pattern, reason: `No available local form trigger matching ${expression}` });
        continue;
      }
      try {
        await click(selector);
        await sleep(250);
        const state = await recordState(`${pattern}-form-${slug(expression)}`);
        if (!state.overlay) report.blocked.push({ route: pattern, reason: "Reviewed form trigger did not expose a dialog in the current record state" });
        await evaluate(`document.querySelector('[role="dialog"] input:not([type=hidden]):not([type=file])')?.focus()`);
        await recordState(`${pattern}-form-focus-${slug(expression)}`);
        // This legacy local picker has a Close control rather than a Radix
        // Escape handler. Close it explicitly before testing channel creation.
        if (pattern === "/chat" && expression === "^New DM$") {
          await click('button[aria-label="Close teammate picker"]');
        }
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      } catch {
        report.blocked.push({ route: pattern, reason: "Local form could not be inspected without further interaction" });
      }
    }
    const scrolled = await evaluate(`(()=>{
      const main=[...document.querySelectorAll('main')].find(e=>e.scrollHeight>e.clientHeight+100&&/auto|scroll/.test(getComputedStyle(e).overflowY));
      if(!main)return false;main.scrollTop=main.scrollHeight;return true;
    })()`);
    if (scrolled) {
      await sleep(100);
      await recordState(`${pattern}-bottom`);
    }
  }
  // Actual Create Invoice intake: visit the existing supported create link.
  await navigate("/invoices?create=1");
  await sleep(800);
  await recordState("create-invoice");
  const creationOpen = await evaluate(`!!document.querySelector('.ff-create-invoice-dialog[role="dialog"]')`);
  if (!creationOpen) report.blocked.push({ route: "/invoices", reason: "Create Invoice dialog did not open" });
  if (creationOpen) {
    await interactive.snapshot("create-invoice-disabled-and-placeholders", '.ff-create-invoice-dialog');
    await evaluate(`document.querySelector('.ff-create-invoice-dialog input:not([type=hidden]):not([type=file])')?.focus()`);
    await recordState("create-invoice-field-focus");
    const select = await evaluate(`(()=>{
      const e=document.querySelector('.ff-create-invoice-dialog [role=combobox]:not(:disabled)');
      if(!e)return null;e.setAttribute('data-audit-trigger','invoice-select');return '[data-audit-trigger="invoice-select"]';
    })()`);
    if (select) {
      await click(select);
      await recordState("create-invoice-dropdown");
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
    }
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await recordState("create-invoice-mobile");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  }
  // Existing invoice editor is read-only until Save; never submit.
  await navigate("/invoices");
  const edit = await evaluate(`!!document.querySelector('button[title="View Invoice"]')`);
  if (edit) {
    await click('button[title="View Invoice"]');
    await sleep(300);
    await recordState("edit-invoice");
    await interactive.snapshot("edit-invoice-controls", '[role="dialog"]');
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  } else report.blocked.push({ route: "/invoices", reason: "No existing invoice editor action was available" });
  await navigate("/");
  await interactive.clock();
  report.themeRoundTrip = [];
  for (const expected of ["dark", "light"]) {
    const actual = await evaluate("document.documentElement.dataset.theme");
    if (actual !== expected) await click('aside button[aria-label="Dark mode"]');
    await sleep(250);
    report.themeRoundTrip.push(await evaluate(`({
      expected:${JSON.stringify(expected)},actual:document.documentElement.dataset.theme,
      saved:localStorage.getItem('theme'),
      staffBackground:getComputedStyle(document.querySelector('.ff-institutional-root')).backgroundColor
    })`));
    await interactive.snapshot(`staff-${expected}-preference`);
    await click('[data-testid="time-clock-trigger"]');
    await sleep(180);
    await interactive.snapshot(`time-clock-${expected}-preference`, '[data-testid="time-clock-popover"]');
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  }
  report.interactions = interactive.states;
  await send("Emulation.setEmulatedMedia", { media: "print" });
  report.printMaterialInactive = await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--ff-backoffice-panel').trim()===''`);
  await send("Emulation.setEmulatedMedia", { media: "screen" });
  await writeFile(`${output}/system-audit.json`, JSON.stringify(report, null, 2));
  return { routeCount: report.routes.length, stateCount: report.states.length, blocked: report.blocked,
    interactiveStateCount: report.interactions.length,
    themeRoundTrip: report.themeRoundTrip,
    contrastReviewCount: report.interactions.reduce((sum, state) => sum + state.lowContrast.length, 0),
    missingPaintStates: report.interactions.filter(state => state.missing).map(state => state.name),
    whiteGlowStates: report.interactions.filter(state => state.whiteGlows.length).map(state => state.name),
    printMaterialInactive: report.printMaterialInactive,
    paleStates: [...report.routes, ...report.states].filter(state => state.pale?.length).map(state => state.name || state.route) };
}
