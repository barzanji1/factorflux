import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { nativeMessaging } from "./client-native";

type PushConfig = { principal: string; registrationKey: string; configured: boolean; deliveryEnabled: boolean; web: null | {
  apiKey: string; projectId: string; appId: string; messagingSenderId: string; vapidKey: string;
} };
const TOKEN = "ff-unified-push";
let generation = 0;
let cleanup: (() => void) | undefined;
let active: { token: string; principal: string; registrationKey: string } | null = null;
const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const { apiUrl } = await import("./native-platform");
  const broker = window.location.pathname.startsWith("/broker");
  const csrf = broker && init.method && init.method !== "GET"
    ? (await request<{ csrfToken: string }>("/config")).csrfToken : undefined;
  const response = await fetch(apiUrl(`${broker ? "/api/broker/notification-center" : "/api/notification-center"}${path}`), {
    ...init, credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(csrf ? { "X-Broker-CSRF": csrf } : {}), ...init.headers },
  });
  if (!response.ok) throw new Error(response.status === 503 ? "Notifications are not configured for this environment." : "Notification request failed. Sign in and retry.");
  return response.json();
};
export { request as notificationRequest };
function changed() {
  window.dispatchEvent(new Event("client:notification"));
  window.dispatchEvent(new Event("factorflux:notification"));
}
export async function enableUnifiedPush(navigate: (path: string) => void) {
  const current = ++generation;
  cleanup?.(); cleanup = undefined;
  const config = await request<PushConfig>("/config");
  if (!config.configured) throw new Error("Notifications are not configured for this environment.");
  const receive = (data: Record<string, string> | undefined, open: boolean) => {
    if (current !== generation || data?.principal !== config.principal) return;
    changed();
    if (open && data.destination?.startsWith("/") && !data.destination.startsWith("//") && !data.destination.includes("\\")) navigate(data.destination);
  };
  const register = async (token: string) => {
    if (current !== generation) return;
    let installationId = (await Preferences.get({ key: "ff-push-installation" })).value;
    if (!installationId) {
      installationId = crypto.randomUUID();
      await Preferences.set({ key: "ff-push-installation", value: installationId });
    }
    await request("/device", { method: "POST", body: JSON.stringify({
      token, principal: config.principal, registrationKey: config.registrationKey, installationId, platform: Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web",
    }) });
    if (current !== generation) {
      await request("/device", { method: "DELETE", body: JSON.stringify({ token, principal: config.principal, registrationKey: config.registrationKey }) });
      return;
    }
    active = { token, principal: config.principal, registrationKey: config.registrationKey };
    await Preferences.set({ key: TOKEN, value: JSON.stringify(active) });
  };
  let stop = () => {};
  if (Capacitor.isNativePlatform()) {
    const handles: { remove: () => Promise<void> }[] = [];
    stop = () => handles.splice(0).forEach(h => { void h.remove(); });
    try {
      if ((await nativeMessaging.requestPermissions()).receive !== "granted") throw new Error("Allow notifications in device settings to enable push.");
      handles.push(await nativeMessaging.addListener("tokenReceived", event => { void register(event.token).catch(changed); }));
      handles.push(await nativeMessaging.addListener("notificationReceived", event => receive(event.notification.data as any, false)));
      handles.push(await nativeMessaging.addListener("notificationActionPerformed", event => receive(event.notification.data as any, true)));
      await register((await nativeMessaging.getToken()).token);
    } catch (error) { stop(); throw error; }
  } else {
    if (!config.web || !window.isSecureContext || !("serviceWorker" in navigator)) throw new Error("Browser push is not configured or supported here.");
    const [{ initializeApp, getApps }, messaging] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
    if (!await messaging.isSupported()) throw new Error("This browser does not support push notifications.");
    if (await Notification.requestPermission() !== "granted") throw new Error("Allow notifications in your browser settings to enable push.");
    const app = getApps().find(a => a.name === "factorflux-push") ?? initializeApp(config.web, "factorflux-push");
    const params = new URLSearchParams(Object.entries(config.web).filter(([key]) => key !== "vapidKey"));
    const sw = await navigator.serviceWorker.register(`/ff-push-sw.js?${params}`, { scope: "/" });
    const instance = messaging.getMessaging(app);
    stop = messaging.onMessage(instance, payload => receive(payload.data, false));
    try { await register(await messaging.getToken(instance, { vapidKey: config.web.vapidKey, serviceWorkerRegistration: sw })); }
    catch (error) { stop(); throw error; }
  }
  if (current !== generation) { stop(); throw new Error("Account changed. Enable notifications again."); }
  cleanup = stop;
  return config.deliveryEnabled ? "Notifications enabled on this device." : "Device registered. Live delivery remains disabled.";
}
export function stopUnifiedPushListeners() { generation++; cleanup?.(); cleanup = undefined; }
export async function disableUnifiedPush() {
  generation++;
  const stored = active ?? JSON.parse((await Preferences.get({ key: TOKEN })).value || "null");
  if (stored?.token) {
    const account = await request<PushConfig>("/config");
    if (account.principal !== stored.principal || account.registrationKey !== stored.registrationKey) {
      await Preferences.remove({ key: TOKEN }); active = null; cleanup?.(); cleanup = undefined;
      return;
    }
    await request("/device", { method: "DELETE", body: JSON.stringify({ token: stored.token, principal: stored.principal, registrationKey: stored.registrationKey }) });
    if (Capacitor.isNativePlatform()) await nativeMessaging.deleteToken();
    else {
      const [{ getApps }, { getMessaging, deleteToken }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
      const app = getApps().find(a => a.name === "factorflux-push");
      if (app) await deleteToken(getMessaging(app));
      const sw = await navigator.serviceWorker?.getRegistration("/");
      if (sw?.active?.scriptURL.includes("/ff-push-sw.js")) await sw.unregister();
    }
    await Preferences.remove({ key: TOKEN });
    active = null;
  }
  cleanup?.(); cleanup = undefined;
}
