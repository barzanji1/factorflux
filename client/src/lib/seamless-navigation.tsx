import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/hooks/useAuth";
import { useStaffEntryReady } from "./staff-entry-readiness";
import { toast } from "@/hooks/use-toast";
import { loadPage, warmPages } from "./lazy-page";
import { installRouteIntent } from "./route-intent";
import { pathToPermission } from "./routePermissions";
import { createNavigationController, navigationPath as pathname, navigationSearch, type NavigationOptions } from "./navigation-controller";

const publicPage = (href: string) => /^\/(?:login|portal(?:\/|$))/.test(href.split(/[?#]/)[0]);
const readBrowser = () => location.pathname + location.search + location.hash;
let writing = false;
let listening = false;
let subscribers = 0;
let pendingHref: string | null = null;
const pendingListeners = new Set<() => void>();
export function usePendingNavigation() {
  return useSyncExternalStore(listener => {
    pendingListeners.add(listener);
    return () => { pendingListeners.delete(listener); };
  }, () => pendingHref, () => null);
}

const controller = createNavigationController({
  read: readBrowser,
  write(href, options) {
    writing = true;
    try { history[options.replace ? "replaceState" : "pushState"](options.state ?? null, "", href); }
    finally { writing = false; }
  },
  render: commit => flushSync(commit),
  pending(href) {
    if (pendingHref === href) return;
    pendingHref = href;
    for (const listener of pendingListeners) listener();
  },
  async present(commit) {
    // Sign-in presentation is card-local and owns its readiness/cleanup.
    // Never combine it with the superseded 650ms whole-window crossfade.
    commit();
  },
  error(error) {
    toast({ title: "Page could not open", description: error instanceof Error ? error.message : "Please retry.", variant: "destructive" });
  },
});

function historyChanged() {
  if (!writing) void controller.navigate(readBrowser(), {}, true);
}
function subscribe(listener: () => void) {
  // Read lazily after main.tsx has resolved anonymous home visits to /login.
  controller.snapshot();
  const unsubscribe = controller.subscribe(listener);
  if (!listening) {
    for (const event of ["popstate", "pushState", "replaceState", "hashchange"]) addEventListener(event, historyChanged);
    listening = true;
  }
  ++subscribers;
  return () => {
    unsubscribe();
    if (--subscribers === 0) {
      for (const event of ["popstate", "pushState", "replaceState", "hashchange"]) removeEventListener(event, historyChanged);
      listening = false;
    }
  };
}
function useHref() {
  return useSyncExternalStore(subscribe, controller.snapshot, () => "/");
}
export function useSeamlessLocation(): [string, (href: string, options?: NavigationOptions) => Promise<void> | void] {
  return [pathname(useHref()), (href: string, options?: NavigationOptions) => {
    const target = new URL(href, new URL(controller.snapshot(), location.origin));
    if (target.origin !== location.origin) { location.assign(target.href); return; }
    return controller.navigate(target.pathname + target.search + target.hash, options);
  }];
}
export function useSeamlessSearch() {
  return navigationSearch(useHref());
}

/** Runs under AuthProvider, while the router's location hook stays auth-free. */
export function NavigationCoordinator() {
  const secondaryReady = useStaffEntryReady();
  const { isAuthenticated, user, permissions, permissionsLoaded } = useAuth();
  useEffect(() => {
    if (!isAuthenticated || !user || !permissionsLoaded) return;
    return installRouteIntent(href => {
      const required = pathToPermission(href);
      return user.role === "admin" || !required || permissions.includes(required);
    }, user);
  }, [isAuthenticated, user?.id, user?.role, permissions, permissionsLoaded]);
  useEffect(() => {
    if (!isAuthenticated || !user || !permissionsLoaded) return;
    const common = ["/invoices", "/clients", "/brokers", "/documents", "/tasks", "/reports", "/expenses", "/payroll"];
    if (!secondaryReady) return;
    return warmPages(common.filter(href => {
      const required = pathToPermission(href);
      return user.role === "admin" || !required || permissions.includes(required);
    }));
  }, [isAuthenticated, user?.id, user?.role, permissions, permissionsLoaded, secondaryReady]);
  useLayoutEffect(() => controller.configure(async (href, from) => {
    if (!isAuthenticated || !user || publicPage(from) || publicPage(href) || pathname(href) === pathname(from)) return;
    // Current permissions are enforced by the route guard and every API.
    // AuthProvider refreshes the verified snapshot in the background; making
    // that request a navigation prerequisite added latency even to cached pages.
    await loadPage(href);
  }), [isAuthenticated, user?.id]);
  return null;
}
