/** Sign-in presentation only. Authentication, access and history stay authoritative. */
import { staffEntryGate } from "./staff-entry-readiness";
export const GATEWAY_EXIT_MS = 240;
let generation = 0;
let dismissCurrent: (() => void) | undefined;

/** Immediate presentation feedback. Never await an animation to authenticate. */
export function animateLoginLogo(card: HTMLElement) {
  card.dataset.logoAuthenticating = "true";
  return () => { delete card.dataset.logoAuthenticating; };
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
 * Only the authorized dashboard shell gates the dissolve, never optional data.
 * There is no minimum wait. Errors settle to the dashboard's real error UI.
 */
export function prepareLoginGateway(page: HTMLElement, card: HTMLElement) {
  dismissCurrent?.();
  const entryToken = staffEntryGate.token();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const bounds = card.getBoundingClientRect();

  const root = page.cloneNode(false) as HTMLElement;
  root.removeAttribute("id");
  root.removeAttribute("style");
  root.classList.add("ff-login-gateway");
  root.dataset.phase = "preparing";
  root.setAttribute("aria-hidden", "true");
  root.inert = true;
  const token = `ff-gateway-${++generation}`;
  const presentation = document.createElement("div");
  presentation.className = "ff-login-gateway__card";
  Object.assign(presentation.style, {
    left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${bounds.width}px`, height: `${bounds.height}px`,
  });
  const material = copyGatewayCard(card, token);
  Object.assign(material.style, {
    width: "100%", maxWidth: "none", height: "100%", minHeight: "0", margin: "0",
  });
  // Continue the live logo's phase instead of visibly restarting at handoff.
  const rotation = card.querySelector(".ff-login-logo-turntable > span")?.getAnimations?.()
    .find(animation => "animationName" in animation && animation.animationName === "ff-login-logo-turn");
  if (typeof rotation?.currentTime === "number") {
    material.style.setProperty("--ff-login-logo-offset", `${-rotation.currentTime}ms`);
  }
  presentation.appendChild(material);
  root.appendChild(presentation);
  // Reduced motion still retains the scene until the authorized shell paints;
  // it skips only the animation, never the continuity/readiness checks.
  document.documentElement.dataset.loginGateway = "preparing";
  document.body.appendChild(root);
  let stopped = false, exiting = false, visitedDashboard = false, skipMotion = false;
  let frame = 0, nextFrame = 0, endTimer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    cancelAnimationFrame(nextFrame);
    clearTimeout(safety);
    clearTimeout(endTimer);
    root.removeEventListener("transitionend", ended);
    window.removeEventListener("popstate", inspect);
    window.removeEventListener("resize", inspect);
    window.removeEventListener("pagehide", cleanup);
    reduced.removeEventListener("change", motionChanged);
    window.removeEventListener("keydown", interrupt, true);
    if (root.dataset.phase === "exiting") performance.mark("staff-login:gateway-exit-end");
    root.remove();
    delete document.documentElement.dataset.loginGateway;
    staffEntryGate.finish(entryToken);
    if (dismissCurrent === cleanup) dismissCurrent = undefined;
  };
  const ended = (event: TransitionEvent) => {
    if (event.target === root && event.propertyName === "opacity") cleanup();
  };
  const interrupt = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      skipMotion = true;
      if (exiting) cleanup();
    }
  };
  const motionChanged = () => { if (exiting) cleanup(); };
  const inspect = () => {
    if (stopped) return;
    if (location.pathname !== "/") {
      if (visitedDashboard || location.pathname !== "/login") cleanup();
      return;
    }
    visitedDashboard = true;
    if (exiting) return;
    const dashboard = document.querySelector<HTMLElement>('[data-testid="agent-dashboard"]');
    if (!dashboard && (
      [...document.querySelectorAll("h1")].some(heading => heading.textContent?.trim() === "Access Denied") ||
      document.querySelector('.ff-institutional-root [role="alert"]')
    )) { cleanup(); return; }
    if (!dashboard || !dashboard.hasAttribute("data-login-gateway-ready") ||
      !dashboard.getBoundingClientRect().height) return;
    // Entry depends on authorized shell controls, never on optional analytics.
    if (!document.querySelector(".ff-neu-sidebar-nav")) return;
    // Let the committed destination style/layout reach a paint opportunity;
    // not a timer delaying an already-ready destination.
    exiting = true;
    observer.disconnect();
    const present = () => {
      frame = requestAnimationFrame(() => {
        nextFrame = requestAnimationFrame(() => {
          if (stopped) return;
          performance.mark("staff-login:dashboard-shell-paint");
          if (reduced.matches || skipMotion) { cleanup(); return; }
          root.dataset.phase = "exiting";
          document.documentElement.dataset.loginGateway = "exiting";
          performance.mark("staff-login:gateway-exit-start");
          endTimer = setTimeout(cleanup, GATEWAY_EXIT_MS + 25);
        });
      });
    };
    present();
  };
  const observer = new MutationObserver(inspect);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-dashboard-loading", "data-login-gateway-ready", "data-testid"] });
  // Fail open if the destination never mounts or navigation is interrupted.
  // This is only a maximum safety bound, never a minimum animation delay.
  const safety = setTimeout(cleanup, 10000);
  root.addEventListener("transitionend", ended);
  window.addEventListener("popstate", inspect);
  window.addEventListener("resize", inspect);
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("keydown", interrupt, true);
  reduced.addEventListener("change", motionChanged);
  dismissCurrent = cleanup;
  return { cancel: cleanup, inspect };
}
