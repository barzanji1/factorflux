import { Capacitor } from "@capacitor/core";

/** Native bundles have no same-origin backend; web builds keep relative URLs. */
export function apiUrl(path: string): string {
  if (!Capacitor.isNativePlatform()) return path;
  const configured = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, "");
  if (!configured) {
    throw new Error("Build the mobile app with VITE_API_BASE_URL set to the HTTPS backend.");
  }
  const base = new URL(configured);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new Error("VITE_API_BASE_URL must be an HTTPS origin without a path or credentials.");
  }
  return `${base.origin}${path}`;
}

export async function initializeNativePlatform() {
  if (!Capacitor.isNativePlatform()) return;
  const { initializeAccessLinks } = await import("./access-deep-links");
  await initializeAccessLinks();
  // Validate the build configuration before any credential-bearing request.
  apiUrl("/api/client/profile");
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const value = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(value, location.origin);
    // URL.origin is "null" for capacitor:// (iOS), so compare protocol and host.
    if (url.protocol === location.protocol && url.host === location.host && (url.pathname === "/api" || url.pathname.startsWith("/api/"))) {
      const target = apiUrl(`${url.pathname}${url.search}`);
      return nativeFetch(input instanceof Request ? new Request(target, input) : target, init);
    }
    return nativeFetch(input, init);
  };
  const { installNativeFileHandling } = await import("./native-files");
  installNativeFileHandling();
  const platform = Capacitor.getPlatform();
  if (platform === "ios") {
    // env(safe-area-inset-*) is zero on iOS unless the page covers the screen.
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (viewport) viewport.content = `${viewport.content}, viewport-fit=cover`;
    document.documentElement.classList.add("native-ios");
  }
  if (platform === "android") {
    const { App } = await import("@capacitor/app");
    await App.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else void App.minimizeApp();
    });
  }
  const [{ StatusBar, Style }, { SplashScreen }] = await Promise.all([
    import("@capacitor/status-bar"), import("@capacitor/splash-screen"),
  ]);
  await StatusBar.setStyle({ style: Style.Dark });
  await StatusBar.setOverlaysWebView({ overlay: false });
  await SplashScreen.hide();
}
