// Only timestamps cross the login document boundary, never identity or data.
const key = "ff-portal-start";
export function markPortal(phase: string) {
  performance.mark("portal:" + phase);
}
export function portalTransition() {
  markPortal("transition");
  const submit = performance.getEntriesByName("portal:credentials").at(-1);
  try {
    if (submit) sessionStorage.setItem(key, String(performance.timeOrigin + submit.startTime));
  } catch {
    /* optional */
  }
}
export function portalReady() {
  requestAnimationFrame(() => {
    markPortal("dashboard");
    try {
      const start = Number(sessionStorage.getItem(key));
      sessionStorage.removeItem(key);
      const elapsed = Date.now() - start;
      if (start && elapsed >= 0 && elapsed < 60000)
        performance.measure("portal:submit-to-dashboard", { end: performance.now(), duration: elapsed });
    } catch {
      /* Timing APIs are optional. */
    }
  });
}
