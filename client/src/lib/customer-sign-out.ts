import { Capacitor } from "@capacitor/core";

// This document is about to leave. Session-expiry listeners must not replace
// the explicit sign-out destination as the authenticated cache is dismantled.
let leaving = false;
export function isLeavingPortal() {
  return leaving || state !== "idle";
}
export async function clearRevokedPortal(clearLocal: () => Promise<void>) {
  leaving = true;
  try {
    await clearLocal();
  } catch (error) {
    leaving = false;
    throw error;
  }
}
export function finishPortalSignOut() {
  // The installed app must stay inside its bundle; an external URL opens the system browser.
  window.location.replace(Capacitor.isNativePlatform() ? "/" : "https://factorflux.io/");
}

export type ExitSteps = {
  devices: (signal: AbortSignal) => Promise<void>;
  revoke: (signal: AbortSignal) => Promise<void>;
  clear: () => Promise<void>;
};
let state: "idle" | "pending" | "failed" | "slow" = "idle";
let steps: ExitSteps | undefined;
let confirmed = false;
const listeners = new Set<() => void>();
export const subscribeExit = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const exitState = () => state;
function update(next: typeof state) {
  state = next;
  listeners.forEach((fn) => fn());
}
export function beginPortalExit(actions: ExitSteps) {
  if (state !== "idle") return;
  steps = actions;
  // Conceal sibling workspaces now; only resetBrowserIdentity announces success.
  try {
    localStorage.setItem("ff-portal-lock", crypto.randomUUID());
  } catch {
    /* storage unavailable */
  }
  return runExit();
}
export function retryPortalExit() {
  if (state === "failed") return runExit();
}
async function runExit() {
  const actions = steps!;
  performance.mark("portal:logout-click");
  update("pending");
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
    update("slow");
  }, 12000);
  try {
    if (!confirmed) {
      await actions.devices(controller.signal);
      if (controller.signal.aborted) throw new Error("Device cleanup timed out");
      performance.mark("portal:logout-device-ready");
      await actions.revoke(controller.signal);
      confirmed = true;
      performance.mark("portal:logout-revoked");
    }
    await clearRevokedPortal(actions.clear);
    performance.mark("portal:logout-cache-cleared");
    performance.mark("portal:logout-redirect");
    finishPortalSignOut();
    steps = undefined;
  } catch {
    update("failed");
  } finally {
    clearTimeout(timer);
  }
}
