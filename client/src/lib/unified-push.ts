import { verifiedDeviceBinding } from "./portal-bootstrap";
import { Capacitor } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { nativeMessaging } from "./client-native";

export type PushConfig = { principal: string; registrationKey: string; configured: boolean; deliveryEnabled: boolean; csrfToken?: string; web: null | {
  apiKey: string; projectId: string; appId: string; messagingSenderId: string; vapidKey: string;
} };
const TOKEN = "ff-unified-push";
let generation = 0;
let cleanup: (() => void) | undefined;
let active: { token: string; principal: string; registrationKey: string } | null = null;
const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  const { apiUrl } = await import("./native-platform");
  const broker = window.location.pathname.startsWith("/broker");
  const csrf = broker && !new Headers(init.headers).has("X-Broker-CSRF") && init.method && init.method !== "GET"
    ? (await request<{ csrfToken: string }>("/config")).csrfToken : undefined;
  const response = await fetch(apiUrl(`${broker ? "/api/broker/notification-center" : "/api/notification-center"}${path}`), {
    ...init, credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(csrf ? { "X-Broker-CSRF": csrf } : {}), ...init.headers },
  });
  if (!response.ok) throw new Error(response.status === 503 ? "Notification service temporarily unavailable. Retry shortly." : response.status === 409 ? "Device or account changed. Check your sign-in and retry." : "Notification request failed. Sign in and retry.");
  return response.json();
};
export { request as notificationRequest };
function changed() {
  window.dispatchEvent(new Event("client:notification"));
  window.dispatchEvent(new Event("factorflux:notification"));
}
export async function pushDeviceStatus(account: string) {
  const config = await request<PushConfig>("/config");
  if (config.principal !== account) throw new Error("Account changed. Refresh to continue.");
  const native = Capacitor.isNativePlatform();
  const supported = native ? Capacitor.isPluginAvailable("FirebaseMessaging") :
    window.isSecureContext && "serviceWorker" in navigator && "Notification" in window &&
    "PushManager" in window && "indexedDB" in window && navigator.cookieEnabled &&
    "ServiceWorkerRegistration" in window && "showNotification" in ServiceWorkerRegistration.prototype &&
    "PushSubscription" in window && "getKey" in PushSubscription.prototype && typeof Notification.requestPermission === "function";
  const stored = active ?? JSON.parse((await Preferences.get({ key: TOKEN })).value || "null");
  const owned = !!stored?.token && stored.principal === account && stored.registrationKey === config.registrationKey;
  const installation = (await Preferences.get({ key: "ff-push-installation" })).value;
  const registered = !!(owned && installation && (await request<{ registered: boolean }>(
    `/device?installationId=${encodeURIComponent(installation)}`)).registered);
  const configured = config.configured && (native || !!config.web);
  const permission = !supported ? null : native ? (await nativeMessaging.checkPermissions()).receive : Notification.permission;
  let subscribed = registered && permission === "granted";
  if (subscribed && !native) {
    const sw = await navigator.serviceWorker.getRegistration("/");
    subscribed = !!(sw?.active?.scriptURL.includes("/ff-push-sw.js") && await sw.pushManager.getSubscription());
  }
  return { config, configured, supported, permission, subscribed, owned, registered };
}

export async function enableUnifiedPush(navigate: (path: string) => void, account: string, prepared?: PushConfig) {
  const current = ++generation;
  cleanup?.(); cleanup = undefined;
  // The click path already loaded configuration. Prompt before any asynchronous
  // network or SDK work so Safari retains the user activation. Resume never prompts.
  const config = prepared ?? await request<PushConfig>("/config");
  if (current !== generation || config.principal !== account) throw new Error("Account changed. Refresh to continue.");
  if (!config.configured) throw new Error("Device push configuration unavailable.");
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
    if (current !== generation) return;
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
      if ((await (prepared ? nativeMessaging.requestPermissions() : nativeMessaging.checkPermissions())).receive !== "granted") throw new Error("Allow notifications in device settings to enable push.");
      handles.push(await nativeMessaging.addListener("tokenReceived", event => { void register(event.token).catch(changed); }));
      handles.push(await nativeMessaging.addListener("notificationReceived", event => receive(event.notification.data as any, false)));
      handles.push(await nativeMessaging.addListener("notificationActionPerformed", event => receive(event.notification.data as any, true)));
      await register((await nativeMessaging.getToken()).token);
    } catch (error) { stop(); throw error; }
  } else {
    if (!config.web || !window.isSecureContext || !("serviceWorker" in navigator)) throw new Error("Browser push is not configured or supported here.");
    if (Notification.permission !== "granted" && (!prepared || await Notification.requestPermission() !== "granted")) {
      throw new Error("Allow notifications in your browser settings to enable push.");
    }
    const [{ initializeApp, getApps }, messaging] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
    if (!await messaging.isSupported()) throw new Error("This browser does not support push notifications.");
    const app = getApps().find(a => a.name === "factorflux-push") ?? initializeApp(config.web, "factorflux-push");
    const params = new URLSearchParams(Object.entries(config.web).filter(([key]) => key !== "vapidKey"));
    const sw = await navigator.serviceWorker.register(`/ff-push-sw.js?${params}`, { scope: "/" });
    const worker = sw.active ?? sw.installing ?? sw.waiting;
    if (!worker) throw new Error("Push service worker unavailable. Retry registration.");
    if (worker.state !== "activated") await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (worker.state !== "activated" && worker.state !== "redundant") return;
        worker.removeEventListener("statechange", check);
        if (worker.state === "activated") resolve();
        else reject(new Error("Could not activate the push service worker."));
      };
      worker.addEventListener("statechange", check); check();
    });
    const instance = messaging.getMessaging(app);
    stop = messaging.onMessage(instance, payload => receive(payload.data, false));
    try { await register(await messaging.getToken(instance, { vapidKey: config.web.vapidKey, serviceWorkerRegistration: sw })); }
    catch (error) { stop(); throw error; }
  }
  if (current !== generation) { stop(); throw new Error("Account changed. Enable notifications again."); }
  cleanup = stop;
  window.dispatchEvent(new Event("factorflux:push-registration"));
  return config.deliveryEnabled ? "Notifications enabled on this device." : "Device registered. Live delivery remains disabled.";
}
export function stopUnifiedPushListeners() { generation++; cleanup?.(); cleanup = undefined; }
export async function disableUnifiedPush(signal?:AbortSignal) {
  generation++;
  const stored = active ?? JSON.parse((await Preferences.get({ key: TOKEN })).value || "null");
  if (stored?.token) {
    // Only reuse a verified current-document binding during sign-out. The
    // authenticated DELETE still verifies both the principal and the session.
    const current = signal && !Capacitor.isNativePlatform() ? verifiedDeviceBinding() : undefined;
    const account = current && current.registrationKey===stored.registrationKey && current.principal===stored.principal
      ? current : await request<PushConfig>("/config",{signal});
    if (account.principal !== stored.principal || account.registrationKey !== stored.registrationKey) {
      await Preferences.remove({ key: TOKEN }); active = null; cleanup?.(); cleanup = undefined;
      return;
    }
    await request("/device", { method: "DELETE", signal, headers: account.csrfToken ? {"X-Broker-CSRF":account.csrfToken} : undefined, body: JSON.stringify({ token: stored.token, principal: stored.principal, registrationKey: stored.registrationKey }) });
    if (Capacitor.isNativePlatform()) await nativeMessaging.deleteToken();
    else {
      const sw = await navigator.serviceWorker?.getRegistration("/");
      if (sw?.active?.scriptURL.includes("/ff-push-sw.js")) {
        // Only an instance enrolled in this document knows our custom worker.
        // A fresh Firebase instance tries to create a different default worker.
        if (active?.token === stored.token && typeof Notification !== "undefined" && Notification.permission === "granted") {
          const [{ getApps }, { getMessaging, deleteToken }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
          const app = getApps().find(a => a.name === "factorflux-push");
          if (app) await deleteToken(getMessaging(app));
        }
        const sub = await sw.pushManager.getSubscription();
        if (sub && !await sub.unsubscribe() && await sw.pushManager.getSubscription()) throw new Error("Could not remove the browser subscription. Please retry.");
        await sw.unregister();
      }
    }
    await Preferences.remove({ key: TOKEN });
    active = null;
  }
  cleanup?.(); cleanup = undefined;
}
