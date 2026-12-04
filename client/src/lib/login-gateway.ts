/** Sign-in presentation only. Authentication, access and history stay authoritative. */
export const GATEWAY_EXIT_MS = 300;
let generation = 0;
let dismissCurrent: (() => void) | undefined;

export function illuminateLoginCard(card: HTMLElement) {
  const effect = document.createElement("div");
  effect.className = "ff-login-gateway-auth";
  effect.setAttribute("aria-hidden", "true");
  for (const part of ["rim", "wave"]) {
    const layer = document.createElement("span");
    layer.className = `ff-login-gateway-auth__${part}`;
    effect.appendChild(layer);
  }
  card.appendChild(effect);
  return () => effect.remove();
}

/** Copy optical material, never live inputs, credentials, IDs or handlers. */
export function copyGatewayCard(card: HTMLElement, prefix: string) {
  const copy = card.cloneNode(true) as HTMLElement;
  const definitions = new Map<string, string>();
  copy.querySelectorAll("[id]").forEach(element => {
    const id = element.id;
    if (element.namespaceURI === "http://www.w3.org/2000/svg") {
      const next = `${prefix}-${id}`;
      definitions.set(id, next);
      element.id = next;
    } else element.removeAttribute("id");
  });
  copy.removeAttribute("id");
  // Cloned input.value can contain autofilled/typed credentials even when no
  // value attribute exists. Replace the controls before attaching the copy.
  copy.querySelectorAll("input,textarea,select").forEach(control => {
    const visual = document.createElement("div");
    visual.className = control.className;
    visual.style.display = "flex";
    visual.style.alignItems = "center";
    visual.textContent = control.getAttribute("placeholder") || "";
    control.replaceWith(visual);
  });
  for (const element of [copy, ...copy.querySelectorAll("*")]) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name;
      if (/^(?:on|value$|name$|autofocus$|autocomplete$|for$|aria-labelledby$|aria-describedby$)/i.test(name) ||
        (name === "href" && element.namespaceURI !== "http://www.w3.org/2000/svg" && !attribute.value.startsWith("#"))) {
        element.removeAttribute(name);
        continue;
      }
      let value = attribute.value.replace(/url\(["']?#([^)"']+)["']?\)/g,
        (whole, id: string) => definitions.has(id) ? `url(#${definitions.get(id)})` : whole);
      if (value.startsWith("#") && definitions.has(value.slice(1))) value = `#${definitions.get(value.slice(1))}`;
      if (value !== attribute.value) element.setAttribute(name, value);
    }
  }
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  return copy;
}

/**
 * Keep the existing scene visible while the real, authorized dashboard mounts.
 * Initial dashboard sections gate the peel, not polling or unrelated queries.
 * There is no minimum wait. Errors settle to the dashboard's real error UI.
 */
export function prepareLoginGateway(page: HTMLElement, card: HTMLElement) {
  dismissCurrent?.();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  if (reduced.matches || typeof card.animate !== "function") return undefined;
  const bounds = card.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return undefined;

  const root = page.cloneNode(false) as HTMLElement;
  root.removeAttribute("id");
  root.removeAttribute("style");
  root.classList.add("ff-login-gateway");
  root.dataset.phase = "preparing";
  root.setAttribute("aria-hidden", "true");
  const token = `ff-gateway-${++generation}`;
  for (const half of ["upper", "lower"]) {
    const panel = document.createElement("div");
    panel.className = "ff-login-gateway__panel";
    panel.dataset.half = half;
    Object.assign(panel.style, {
      left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`,
    });
    const material = copyGatewayCard(card, `${token}-${half}`);
    Object.assign(material.style, {
      width: "100%", maxWidth: "none", height: "100%", minHeight: "0", margin: "0",
    });
    panel.appendChild(material);
    root.appendChild(panel);
  }
  document.documentElement.dataset.loginGateway = "preparing";
  document.body.appendChild(root);
  let stopped = false, exiting = false, visitedDashboard = false;
  let frame = 0, nextFrame = 0, idle = 0, endTimer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(nextFrame);
    if (idle) cancelIdleCallback(idle);
    clearTimeout(safety);
    clearTimeout(endTimer);
    root.removeEventListener("transitionend", ended);
    window.removeEventListener("popstate", inspect);
    window.removeEventListener("resize", cleanup);
    window.removeEventListener("pagehide", cleanup);
    reduced.removeEventListener("change", cleanup);
    window.removeEventListener("keydown", interrupt, true);
    if (root.dataset.phase === "exiting") performance.mark("staff-login:gateway-exit-end");
    root.remove();
    delete document.documentElement.dataset.loginGateway;
    if (dismissCurrent === cleanup) dismissCurrent = undefined;
  };
  const ended = (event: TransitionEvent) => {
    if (event.target instanceof HTMLElement &&
      event.target.classList.contains("ff-login-gateway__panel") && event.propertyName === "transform") cleanup();
  };
  const interrupt = (event: KeyboardEvent) => {
    if (event.key === "Escape") cleanup();
    else if (!exiting && ["Tab", "Enter", " "].includes(event.key)) event.preventDefault();
  };
  const inspect = () => {
    if (stopped || exiting) return;
    if (location.pathname !== "/") {
      if (visitedDashboard || location.pathname !== "/login") cleanup();
      return;
    }
    visitedDashboard = true;
    const dashboard = document.querySelector<HTMLElement>('[data-testid="agent-dashboard"]');
    if (!dashboard && (
      [...document.querySelectorAll("h1")].some(heading => heading.textContent?.trim() === "Access Denied") ||
      document.querySelector('.ff-institutional-root [role="alert"]')
    )) { cleanup(); return; }
    if (!dashboard || !dashboard.hasAttribute("data-login-gateway-ready") ||
      !dashboard.getBoundingClientRect().height) return;
    // Recharts mounts its measured SVG in a subsequent ResizeObserver pass.
    // A resolved data query alone does not mean those charts have painted.
    const charts = dashboard.querySelectorAll(".recharts-responsive-container");
    if ([...charts].some(chart => !chart.querySelector("svg.recharts-surface"))) return;
    // Let the committed destination style/layout reach a paint opportunity;
    // not a timer delaying an already-ready destination.
    exiting = true;
    observer.disconnect();
    const present = () => {
      frame = requestAnimationFrame(() => {
        nextFrame = requestAnimationFrame(() => {
          if (stopped) return;
          root.dataset.phase = "exiting";
          document.documentElement.dataset.loginGateway = "exiting";
          performance.mark("staff-login:gateway-exit-start");
          endTimer = setTimeout(cleanup, GATEWAY_EXIT_MS + 25);
        });
      });
    };
    // Initial chart text measurement can run after its SVG mounts. Use a
    // browser idle opportunity, not a timed delay, to avoid starting mid-render.
    if (typeof requestIdleCallback === "function") idle = requestIdleCallback(present);
    else present();
  };
  const observer = new MutationObserver(inspect);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-dashboard-loading", "data-login-gateway-ready", "data-testid"] });
  // Fail open if the destination never mounts or its API never settles.
  // This is only a maximum safety bound, never a minimum animation delay.
  const safety = setTimeout(cleanup, 10000);
  root.addEventListener("transitionend", ended);
  window.addEventListener("popstate", inspect);
  window.addEventListener("resize", cleanup, { once: true });
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("keydown", interrupt, true);
  reduced.addEventListener("change", cleanup, { once: true });
  dismissCurrent = cleanup;
  return { cancel: cleanup, inspect };
}
