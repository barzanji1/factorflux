// Real pointer/focus checks only. Never save forms, clock in/out, or mutate records.
const paintSnapshot = function (selector) {
  const root = document.querySelector(selector) || document.querySelector(".ff-institutional-root");
  if (!root) return { missing: true, lowContrast: [], whiteGlows: [], cursors: [] };
  const visible = element => {
    const r = element.getBoundingClientRect(), s = getComputedStyle(element);
    return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && s.visibility !== "hidden" && s.display !== "none";
  };
  const color = text => {
    if (text.startsWith("#") && text.length === 7) return [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16)).concat(1);
    const match = text.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/);
    return match ? [+match[1], +match[2], +match[3], match[4] == null ? 1 : +match[4]] : null;
  };
  const over = (front, back) => front.slice(0, 3).map((value, i) => value * front[3] + back[i] * (1 - front[3]));
  const luminance = rgb => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  const ratio = (a, b) => {
    const x = luminance(a), y = luminance(b);
    return Math.round((Math.max(x, y) + .05) / (Math.min(x, y) + .05) * 100) / 100;
  };
  const background = node => {
    let result = color(getComputedStyle(document.documentElement).getPropertyValue("--ff-backoffice-bg").trim()) || [8, 26, 43, 1];
    const chain = [];
    for (let e = node; e; e = e.parentElement) chain.unshift(e);
    for (const e of chain) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none") {
        const panel = color(s.getPropertyValue("--ff-backoffice-panel").trim());
        if (panel) result = panel;
      }
      const layer = color(s.backgroundColor);
      if (layer) result = over(layer, result).concat(1);
    }
    return result;
  };
  const describe = node => ({ tag: node.tagName, classes: typeof node.className === "string" ? node.className.slice(0, 180) : node.getAttribute("class") });
  const controls = [root, ...root.querySelectorAll("button,input,textarea,select,[role=combobox],[role=tab],[role=menuitem],svg.lucide,h1,h2,h3,h4,h5,h6,a,li,p,label,small,span")].filter(visible).filter(element =>
    element.matches("button,input,textarea,select,[role],svg") ||
    [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
  );
  const lowContrast = [];
  for (const element of controls) {
    const icon = element.tagName.toLowerCase() === "svg";
    const s = getComputedStyle(element), bg = background(element), fg = color(icon ? s.stroke : s.color);
    const disabled = element.matches(":disabled,[aria-disabled=true]");
    if (fg) {
      fg[3] *= Number(s.opacity);
      const measured = ratio(over(fg, bg), bg);
      if (measured < (disabled || icon ? 3 : 4.5)) lowContrast.push({ ...describe(element), state: disabled ? "disabled" : icon ? "icon" : "text", ratio: measured });
    }
    if (element.matches("input[placeholder],textarea[placeholder]")) {
      const p = getComputedStyle(element, "::placeholder"), ink = color(p.color);
      if (ink) {
        ink[3] *= Number(p.opacity) * Number(s.opacity);
        const measured = ratio(over(ink, bg), bg);
        if (measured < 4.5) lowContrast.push({ ...describe(element), state: "placeholder", ratio: measured });
      }
    }
  }
  const whiteGlows = [root, ...root.querySelectorAll("*")].filter(visible).filter(element => {
    if (element.closest("svg,iframe,canvas,[data-ff-print-document],[data-ff-document-preview],[data-email-body-preview],.email-body-preview")) return false;
    return getComputedStyle(element).boxShadow.split(/,(?![^(]*\))/).some(shadow => {
      const m = shadow.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/);
      if (!m || Math.min(+m[1], +m[2], +m[3]) <= 200 || (m[4] != null && +m[4] <= .15)) return false;
      // Tailwind emits an invisible white zero-width ring-offset shadow.
      const dimensions = shadow.replace(m[0], "").match(/-?[\d.]+px/g) || [];
      return dimensions.some(value => Math.abs(parseFloat(value)) >= .75);
    });
  }).slice(0, 15).map(describe);
  const cursors = [...document.querySelectorAll(".recharts-tooltip-cursor")].filter(visible).map(element => ({
    tag: element.tagName, fill: getComputedStyle(element).fill, stroke: getComputedStyle(element).stroke,
  }));
  const focused = document.activeElement;
  return { lowContrast: lowContrast.slice(0, 25), whiteGlows, cursors, controls: controls.length,
    buttonPaint: controls.filter(e => e.matches("button")).slice(0, 10).map(e => {
      const s = getComputedStyle(e);
      return { ...describe(e), variant: e.getAttribute("data-ff-neu-variant") || e.getAttribute("data-button-variant"),
        background: s.backgroundColor, color: s.color, border: s.border, opacity: s.opacity };
    }),
    focus: focused && root.contains(focused) ? { ...describe(focused), outline: getComputedStyle(focused).outline, shadow: getComputedStyle(focused).boxShadow } : null };
};

export function createInteractiveAudit({ evaluate, send, click, screenshot, sleep }) {
  const states = [];
  const slug = value => value.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "dashboard";
  async function snapshot(name, selector = ".ff-institutional-root", image = true) {
    const result = await evaluate(`(${paintSnapshot.toString()})(${JSON.stringify(selector)})`);
    if (name === "/client-email-hover-1") {
      await send("DOM.enable");
      await send("CSS.enable");
      const document = await send("DOM.getDocument", { depth: 0 });
      const element = await send("DOM.querySelector", { nodeId: document.root.nodeId, selector: 'main input[data-ff-control="field"]' });
      if (element.nodeId) {
        const matched = await send("CSS.getMatchedStylesForNode", { nodeId: element.nodeId });
        result.fieldMatchedRules = matched.matchedCSSRules.map(entry => ({
          selector: entry.rule.selectorList.text,
          properties: entry.rule.style.cssProperties.filter(property => /^(background(?:-color)?|box-shadow|--ff-control-field|--ff-control-shadow)$/.test(property.name))
            .map(({ name, value, important }) => ({ name, value, important: !!important })),
        })).filter(rule => rule.properties.length);
      }
      result.fieldVariables = await evaluate(`(()=>{const e=document.querySelector('main input[data-ff-control="field"]'),s=getComputedStyle(e);return {field:s.getPropertyValue('--ff-control-field'),shadow:s.getPropertyValue('--ff-control-shadow'),background:s.backgroundColor,boxShadow:s.boxShadow}})()`);
    }
    states.push({ name, ...result });
    if (image) await screenshot(`interactive-${slug(name)}`);
    return result;
  }
  async function hover(selector) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:"center",behavior:"instant"})`);
    const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    if (!point) return false;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await sleep(220);
    return true;
  }
  async function route(name) {
    const selectors = await evaluate(`(()=>{
      const chosen=[];
      for(const family of ['main button:not(:disabled)','main input:not([type=hidden]):not([type=file]):not(:disabled)','main [role=tab][aria-selected=true]']){
        const e=[...document.querySelectorAll(family)].find(e=>e.getBoundingClientRect().width>0);
        if(!e)continue;const id='paint-audit-'+chosen.length;e.setAttribute('data-paint-audit',id);chosen.push('[data-paint-audit="'+id+'"]');
      }return chosen;
    })()`);
    for (let i = 0; i < selectors.length; i++) {
      await hover(selectors[i]);
      await snapshot(`${name}-hover-${i}`, ".ff-institutional-root", i === 0);
      if (i === 1) {
        await evaluate(`document.querySelector(${JSON.stringify(selectors[i])})?.focus()`);
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab" });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab" });
        await snapshot(`${name}-keyboard-focus`, ".ff-institutional-root", false);
      }
    }
    const charts = await evaluate(`(()=>{
      return [...document.querySelectorAll('.recharts-wrapper')].slice(0,3).map((e,i)=>{e.setAttribute('data-chart-audit',String(i));return '[data-chart-audit="'+i+'"]'});
    })()`);
    for (let i = 0; i < charts.length; i++) {
      if (await hover(charts[i])) await snapshot(`${name}-chart-hover-${i}`, ".ff-institutional-root");
    }
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1100, y: 10 });
  }
  async function clock() {
    await click('[data-testid="time-clock-trigger"]');
    await sleep(350);
    await snapshot("time-clock-open", '[data-testid="time-clock-popover"]');
    const action = await evaluate(`(()=>{const e=document.querySelector('[data-testid="time-clock-popover"] [data-clock-action]');if(!e)return null;e.setAttribute('data-paint-audit','clock-action');return '[data-paint-audit="clock-action"]'})()`);
    if (action) {
      await hover(action);
      await snapshot("time-clock-action-hover", '[data-testid="time-clock-popover"]');
    }
    // Deliberately do not click the clock-in/out action.
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
    await hover('aside button[aria-current="page"]');
    await snapshot("sidebar-icon-hover", "aside");
    await evaluate(`document.querySelector('aside button[aria-current="page"]')?.focus()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab" });
    await snapshot("sidebar-keyboard-focus", "aside");
  }
  return { states, snapshot, route, clock };
}
