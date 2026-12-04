import {
  STAFF_PRESENCE_HEARTBEAT_MS, STAFF_PRESENCE_IDLE_MS, STAFF_PRESENCE_POLL_MS,
  type AgentPresenceStatus, type StaffPresenceDirectory,
} from "@shared/staff-presence";

export function presenceStatuses(directory: StaffPresenceDirectory, receivedAt: number, now: number) {
  const serverNow = directory.serverTime + Math.max(0, now - receivedAt);
  const statuses: Record<string, AgentPresenceStatus> = Object.create(null);
  for (const agent of directory.agents) {
    statuses[agent.userId] = agent.online && agent.lastSeenAt !== null &&
      agent.lastSeenAt <= serverNow && serverNow - agent.lastSeenAt < directory.timeoutMs ? "online" : "offline";
  }
  return statuses;
}

type PresenceEnvironment = {
  window: Pick<Window, "addEventListener" | "removeEventListener">;
  document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  isConnected: () => boolean;
  now: () => number;
  fetch: typeof fetch;
  setInterval: (callback: () => void, interval: number) => number;
  clearInterval: (timer: number) => void;
};

/** One tracker per authenticated shell, never one timer/request per name. */
export function startStaffPresence(
  onStatuses: (statuses: Record<string, AgentPresenceStatus>) => void,
  environment: PresenceEnvironment = {
    window, document, isConnected: () => navigator.onLine, now: Date.now,
    fetch: (...args) => fetch(...args),
    // Instrumented browser timers require their Window receiver. Never call an
    // unbound browser method as a property on this dependency-injection object.
    setInterval: (callback, interval) => window.setInterval(callback, interval),
    clearInterval: timer => window.clearInterval(timer),
  },
) {
  const e = environment;
  let stopped = false, suspended = false, unauthorized = false;
  let lastActivity = e.now(), lastHeartbeat = -Infinity, lastPoll = -Infinity;
  let heartbeatPending = false, pollPending = false;
  let directory: { value: StaffPresenceDirectory; receivedAt: number } | null = null;
  const controllers = new Map<AbortController, number>();
  const visible = () => !suspended && e.document.visibilityState === "visible" && e.isConnected();
  const publish = () => onStatuses(directory ? presenceStatuses(directory.value, directory.receivedAt, e.now()) : {});
  const request = async (heartbeat: boolean) => {
    if (stopped || unauthorized || !visible() || (heartbeat ? heartbeatPending : pollPending)) return;
    const now = e.now();
    if (heartbeat) {
      if (now - lastActivity >= STAFF_PRESENCE_IDLE_MS || now - lastHeartbeat < STAFF_PRESENCE_HEARTBEAT_MS) return;
      lastHeartbeat = now;
      heartbeatPending = true;
    } else {
      if (now - lastPoll < STAFF_PRESENCE_POLL_MS) return;
      lastPoll = now;
      pollPending = true;
    }
    const controller = new AbortController();
    controllers.set(controller, now);
    try {
      const response = await e.fetch(heartbeat ? "/api/staff-presence/heartbeat" : "/api/staff-presence", {
        method: heartbeat ? "POST" : "GET", credentials: "include", cache: "no-store", signal: controller.signal,
      });
      if (stopped || unauthorized || !e.isConnected()) return;
      if (response.status === 401 || response.status === 403) unauthorized = true;
      if (!response.ok) throw new Error("Presence unavailable");
      if (!heartbeat) {
        const value = await response.json() as StaffPresenceDirectory;
        if (!Number.isFinite(value.serverTime) || !Number.isFinite(value.timeoutMs) ||
            value.timeoutMs <= 0 || !Array.isArray(value.agents) ||
            value.agents.some(agent => typeof agent.userId !== "string" ||
              typeof agent.online !== "boolean" ||
              (agent.lastSeenAt !== null && !Number.isFinite(agent.lastSeenAt)))) throw new Error("Invalid presence response");
        if (!stopped && !unauthorized && e.isConnected()) directory = { value, receivedAt: now };
      }
      if (!stopped) publish();
    } catch {
      // An unavailable directory is unknown, never a permanently green dot.
      if (!stopped && (!heartbeat || unauthorized)) { directory = null; publish(); }
    } finally {
      controllers.delete(controller);
      if (heartbeat) heartbeatPending = false;
      else pollPending = false;
    }
  };
  const tick = () => {
    if (stopped || unauthorized) return;
    for (const [controller, startedAt] of controllers) {
      if (e.now() - startedAt >= 8_000) controller.abort();
    }
    publish(); // Expire cached leases even if a subsequent network request hangs.
    void request(true);
    void request(false);
  };
  const activity = () => {
    if (!visible()) return;
    lastActivity = e.now();
    // Pointer movement can fire every frame. It records activity but never
    // publishes context updates or creates unthrottled network requests.
    void request(true);
    void request(false);
  };
  const visibility = () => { if (visible()) { lastPoll = -Infinity; activity(); } };
  const disconnected = () => {
    directory = null;
    for (const controller of controllers.keys()) controller.abort();
    publish();
  };
  const pageHide = () => { suspended = true; };
  const pageShow = () => { suspended = false; visibility(); };
  const inputEvents = ["pointerdown", "pointermove", "keydown", "touchstart", "wheel"] as const;
  for (const name of inputEvents) e.window.addEventListener(name, activity, { passive: true });
  e.window.addEventListener("focus", visibility);
  e.window.addEventListener("online", visibility);
  e.window.addEventListener("offline", disconnected);
  e.window.addEventListener("pagehide", pageHide);
  e.window.addEventListener("pageshow", pageShow);
  e.document.addEventListener("visibilitychange", visibility);
  const timer = e.setInterval(tick, 1_000);
  tick();
  return () => {
    stopped = true;
    e.clearInterval(timer);
    for (const controller of controllers.keys()) controller.abort();
    for (const name of inputEvents) e.window.removeEventListener(name, activity);
    e.window.removeEventListener("focus", visibility);
    e.window.removeEventListener("online", visibility);
    e.window.removeEventListener("offline", disconnected);
    e.window.removeEventListener("pagehide", pageHide);
    e.window.removeEventListener("pageshow", pageShow);
    e.document.removeEventListener("visibilitychange", visibility);
  };
}
