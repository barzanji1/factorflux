import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

/** No bearer URL is logged, stored or forwarded to another origin. */
export function accessDeepLinkPath(raw: string): string | null {
  try {
    const url = new URL(raw);
    const web = url.protocol === "https:" && url.hostname === "factorflux.io" && !url.port;
    const native = url.protocol === "factorflux:" && url.hostname === "access";
    if ((!web && !native) || url.username || url.password || !["/activate", "/reset-password"].includes(url.pathname)) return null;
    const token = new URLSearchParams(url.hash.slice(1)).get("token") ?? url.searchParams.get("token");
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return `${url.pathname}#${new URLSearchParams({ token })}`;
  } catch { return null; }
}
export async function initializeAccessLinks() {
  if (!Capacitor.isNativePlatform()) return;
  const open = (raw: string) => {
    const path = accessDeepLinkPath(raw);
    if (path) window.location.replace(path);
  };
  await App.addListener("appUrlOpen", event => open(event.url));
  const launch = await App.getLaunchUrl();
  // A cold-start launch must not recursively reload the same activation page.
  if (launch?.url && !["/activate", "/reset-password"].includes(location.pathname)) open(launch.url);
}
