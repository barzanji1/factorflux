import { useEffect } from "react";
import { Preferences } from "@capacitor/preferences";
import { Capacitor } from "@capacitor/core";
import { nativeMessaging } from "@/lib/client-native";
import { enableUnifiedPush, stopUnifiedPushListeners } from "@/lib/unified-push";

/** Resume only an explicitly enrolled device; never prompt during startup. */
export function useUnifiedPushSession(account: string | null, navigate: (path: string) => void) {
  useEffect(() => {
    if (!account) return;
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        const stored = JSON.parse((await Preferences.get({ key: "ff-unified-push" })).value || "null");
        if (!alive || stored?.principal !== account) return;
        const granted = Capacitor.isNativePlatform()
          ? (await nativeMessaging.checkPermissions()).receive === "granted"
          : typeof Notification !== "undefined" && Notification.permission === "granted";
        if (alive && granted) await enableUnifiedPush(navigate, account);
      })().catch(() => { /* Optional transport must never block authenticated pages. */ });
    }, 0);
    return () => { alive = false; clearTimeout(timer); stopUnifiedPushListeners(); };
    // The principal, not a route callback's identity, owns device listeners.
  }, [account]);
}
