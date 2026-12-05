import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import type { FirebaseMessagingPlugin } from "@capacitor-firebase/messaging";

type ClientRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
const TOKEN_KEY = "ff-client-push-token";
// Native-only proxy: do not pull the optional Firebase browser SDK/service
// worker into the existing web app simply to use the installed native plugin.
export const nativeMessaging = registerPlugin<FirebaseMessagingPlugin>("FirebaseMessaging");

/** FCM, not raw APNs, tokens are required by the existing Firebase Admin sender. */
export async function enableClientPush(request: ClientRequest, onNavigate: (path: string) => void, onNotice: (message: string) => void): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) throw new Error("Push notifications are available in the installed iOS or Android app.");
  const FirebaseMessaging = nativeMessaging;
  const handles: PluginListenerHandle[] = [];
  const cleanup = () => { handles.splice(0).forEach(handle => { void handle.remove(); }); };
  const register = async (token: string) => {
    const result = await request<{ deliveryEnabled: boolean }>("/push-token", {
      method: "POST", body: JSON.stringify({ token, platform: Capacitor.getPlatform() }),
    });
    await Preferences.set({ key: TOKEN_KEY, value: token });
    if (!result.deliveryEnabled) onNotice("Device registered. Push delivery is disabled in preview.");
  };
  try {
    const permission = await FirebaseMessaging.requestPermissions();
    if (permission.receive !== "granted") throw new Error("Notifications are not allowed. You can enable them in device settings.");
    handles.push(await FirebaseMessaging.addListener("tokenReceived", event => {
      void register(event.token).catch(() => onNotice("Could not register notifications. Please enable them again."));
    }));
    handles.push(await FirebaseMessaging.addListener("notificationReceived", event => {
      onNotice(event.notification.body || event.notification.title || "You have an update from TPF.");
      window.dispatchEvent(new Event("client:notification"));
    }));
    handles.push(await FirebaseMessaging.addListener("notificationActionPerformed", event => {
      const data = event.notification.data as { submissionId?: unknown } | undefined;
      const id = String(data?.submissionId ?? "");
      onNavigate(/^[1-9]\d*$/.test(id) ? `/portal/submissions/${id}` : "/portal/notifications");
    }));
    const { token } = await FirebaseMessaging.getToken();
    await register(token);
    return cleanup;
  } catch (error) { cleanup(); throw error; }
}

type PushCleanupDependencies = {
  native: boolean;
  preferences: Pick<typeof Preferences, "get" | "remove">;
  messaging: Pick<FirebaseMessagingPlugin, "deleteToken">;
};
export async function unregisterNativePush(request: ClientRequest, dependencies?: PushCleanupDependencies): Promise<void> {
  if (!(dependencies?.native ?? Capacitor.isNativePlatform())) return;
  const preferences = dependencies?.preferences ?? Preferences;
  const { value } = await preferences.get({ key: TOKEN_KEY });
  if (value) {
    // Fail visibly while still authenticated; never silently strand a token.
    await request("/push-token", { method: "DELETE", body: JSON.stringify({ token: value }) });
    const FirebaseMessaging = dependencies?.messaging ?? nativeMessaging;
    await FirebaseMessaging.deleteToken();
    await preferences.remove({ key: TOKEN_KEY });
  }
}

/** Fail visibly before navigating when any sign-out safety step fails. */
export async function completeClientSignOut(actions: {
  unregisterDevice: () => Promise<void>;
  revokeSession: () => Promise<void>;
  clearLocal: () => Promise<void>;
  navigate: () => void;
}) {
  await actions.unregisterDevice();
  await actions.revokeSession();
  await actions.clearLocal();
  actions.navigate();
}
