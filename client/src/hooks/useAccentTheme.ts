import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { getAccentSnapshot, refreshAccentTheme, selectAccentTheme, subscribeAccent, syncAccentStorage } from "@/lib/accent-theme";

export function useAccentTheme() {
  const snapshot = useSyncExternalStore(subscribeAccent, getAccentSnapshot, getAccentSnapshot);
  return { ...snapshot, selectAccentTheme };
}
/** No polling: server truth on verified sign-in, foreground return and navigation. */
export function useAccentThemeSync(userId?: string) {
  const [location] = useLocation();
  useEffect(() => {
    if (!userId) return;
    const focus = () => { if (document.visibilityState !== "hidden") void refreshAccentTheme(true); };
    const storage = (event: StorageEvent) => syncAccentStorage(event);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("storage", storage);
    return () => { window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", focus); window.removeEventListener("storage", storage); };
  }, [userId]);
  useEffect(() => { if (userId) void refreshAccentTheme(); }, [userId, location]);
}
