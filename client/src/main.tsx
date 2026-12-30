import { bootstrap } from "./lib/portal-bootstrap";
import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import { sentryDataCollection, scrubSentryBreadcrumb, scrubSentryEvent } from "@shared/sentry-privacy";
import "./index.css";
import "./styles/loading-continuity.css";
import "./styles/accent-themes.css";
import { initialStaffPath } from "./lib/staff-entry";
import { Capacitor } from "@capacitor/core";
import { initializeNativePlatform } from "./lib/native-platform";
import { hideSplashWhenReady } from "./lib/native-splash";
import { captureAccessLink } from "./access/access-link";
import { isWorkspacePath, registrationDestination } from "./lib/portal-identity-routing";
import { installIdentityBoundary } from "./lib/identity-boundary";
captureAccessLink();
installIdentityBoundary();
// Recorded before the anonymous "/" to "/login" rewrite below.
const openedAtRoot = location.pathname === "/";
const applicationPath = /^\/(?:welcome|apply(?:\/(?:carrier|broker|status))?)\/?$/;
const publicSmsPaths = new Set(["/sms-consent", "/privacy", "/sms-terms"]);
const supportPath = /^\/support\/?$/;

// Only select the anonymous entry page here. Server authentication and route
// permission checks remain the authority for all protected content.
try {
  const entry = publicSmsPaths.has(location.pathname.replace(/\/+$/, "")) ? location.pathname : initialStaffPath(location.pathname, localStorage.getItem("isAuthenticated"), localStorage.getItem("user"));
  if (entry !== location.pathname) history.replaceState(history.state, "", entry);
} catch {
  // Storage can be unavailable in private/restricted browsers.
  if (location.pathname === "/") history.replaceState(history.state, "", "/login");
}

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: Boolean(import.meta.env.VITE_SENTRY_DSN) &&
    !["/activate", "/reset-password", "/forgot-password", "/register", "/staff-invite", ...publicSmsPaths].includes(location.pathname.replace(/\/+$/, "")) &&
    !applicationPath.test(location.pathname) && !supportPath.test(location.pathname),
  environment: import.meta.env.MODE,
  dataCollection: sentryDataCollection,
  tracePropagationTargets: [],
  beforeSendLog: () => null,
  beforeSendMetric: () => null,
  tracesSampleRate: 0,
  ignoreSpans: [/.*/],
  integrations: defaults => defaults.filter(integration => integration.name !== "BrowserSession"),
  maxBreadcrumbs: 30,
  beforeBreadcrumb: scrubSentryBreadcrumb,
  beforeSend: scrubSentryEvent,
});

// Broker entry never imports/mounts staff authentication, permissions, cache,
// navigation, or the staff-only fetch interceptor.
async function loadEntry() {
  if (publicSmsPaths.has(location.pathname.replace(/\/+$/, ""))) {
    document.documentElement.removeAttribute("data-login-entry");
    return import("./sms-public/Entry");
  }
  // Public help page: no session check or application shell.
  if (supportPath.test(location.pathname)) {
    document.documentElement.removeAttribute("data-login-entry");
    return import("./support/Entry");
  }
  await initializeNativePlatform();
  // One answer serves both startup decisions below; a failed request is retried.
  let sessionCheck: Promise<{ ok: boolean; identity: any }> | null = null;
  const checkSession = () => sessionCheck ??= fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
    .then(async response => ({ ok: response.ok, identity: response.ok ? await response.json() : null }))
    .catch((error: unknown) => { sessionCheck = null; throw error; });
  // The installed app opens on the welcome screen unless someone is signed in.
  if (Capacitor.isNativePlatform() && openedAtRoot && localStorage.getItem("isAuthenticated") !== "true") {
    const identity = (await checkSession().catch(() => null))?.identity;
    if (!identity) history.replaceState(history.state, "", "/welcome");
    else if (identity.landingPage) history.replaceState(history.state, "", identity.landingPage);
  }
  if (applicationPath.test(location.pathname)) {
    document.documentElement.removeAttribute("data-login-entry");
    return import("./apply/Entry");
  }
  if (["/activate", "/forgot-password", "/reset-password", "/register", "/staff-invite"].includes(location.pathname)) {
    document.documentElement.removeAttribute("data-login-entry");
    return import("./access/AccountEntry");
  }
  const registrationPath = registrationDestination(location.pathname);
  if (registrationPath) {
    history.replaceState(history.state, "", registrationPath);
    document.documentElement.removeAttribute("data-login-entry");
    return import("./access/AccountEntry");
  }
  if (["/broker/login", "/portal/sign-in", "/portal/login"].includes(location.pathname)) {
    history.replaceState(history.state, "", "/login?portal=1");
  }
  // Staff revisits keep their existing verification path. External/unknown entry
  // resolves a server-owned destination before mounting any role's application.
  const customerHint = localStorage.getItem("ff-access-role") || localStorage.getItem("ff-client-portal");
  const portalBoundary = /^\/(?:portal|broker)(?:\/|$)/.test(location.pathname);
  // Overlap public module loading with the same guarded API used by the
  // destination. Wrong-realm, legacy and older-server responses fall back to
  // the existing server-owned routing path; hints never grant access.
  const dashboardRole = /^\/portal\/?$/.test(location.pathname) && new URLSearchParams(location.search).get("legacy")!=="1" ? "carrier"
    : /^\/broker\/(activity|dashboard)\/?$/.test(location.pathname) ? "broker" : null;
  if (dashboardRole && !Capacitor.isNativePlatform()) {
    const verified = bootstrap(dashboardRole).catch(()=>false);
    const code = (dashboardRole === "carrier" ? import("./client-portal/Entry") : import("./pages/broker")).catch(()=>null);
    if (await verified) {
      const module = await code;
      if (module) {
        document.documentElement.removeAttribute("data-login-entry");
        return module;
      }
    }
  }
  if (location.pathname !== "/login" && (customerHint || portalBoundary || localStorage.getItem("isAuthenticated") !== "true")) {
    try {
      const { ok, identity } = await checkSession();
      if (ok) {
        if (identity.role === "carrier" || identity.role === "broker") {
          localStorage.setItem("ff-access-role", identity.role);
          const isOwnPath = isWorkspacePath(identity.role, location.pathname);
          if (!isOwnPath) history.replaceState(history.state, "", identity.landingPage);
          if (identity.role === "carrier") localStorage.setItem("ff-client-portal", "1");
          else localStorage.removeItem("ff-client-portal");
        } else if (identity.role === "staff") {
          localStorage.removeItem("ff-access-role");
          localStorage.removeItem("ff-client-portal");
          if (isWorkspacePath("broker", location.pathname) || isWorkspacePath("carrier", location.pathname)) {
            history.replaceState(history.state, "", "/");
          }
        }
      } else localStorage.removeItem("ff-access-role");
    } catch {
      // Protected entry components show their existing retry/error state;
      // a network failure never grants authentication.
    }
  }
  const path = location.pathname;
  if (path === "/broker" || path.startsWith("/broker/")) return import("./pages/broker");
  const legacy = new URLSearchParams(location.search).get("legacy") === "1" || path === "/portal/chat";
  const clientMode = localStorage.getItem("ff-client-portal") === "1";
  const portal = path === "/portal" || path === "/register" || path === "/portal/sign-in" ||
    path === "/portal/reports" || path === "/portal/tracker" || path === "/portal/notifications" || /^\/portal\/submissions\/\d+$/.test(path) ||
    ((Capacitor.isNativePlatform() || clientMode) && path.startsWith("/portal/"));
  if (portal && !legacy) {
    document.documentElement.removeAttribute("data-login-entry");
    return import("./client-portal/Entry");
  }
  // Never mount the staff shell merely because a carrier enters a staff URL.
  // Server session/permission checks remain authoritative on every staff API.
  if (clientMode && !legacy && path !== "/login" && localStorage.getItem("isAuthenticated") !== "true") {
    history.replaceState(history.state, "", "/portal");
    return import("./client-portal/Entry");
  }
  return import("./App");
}
// Also covers the startup error message below, which replaces the loading mark.
if (Capacitor.isNativePlatform()) void hideSplashWhenReady(document.getElementById("root")!);
loadEntry().then(({ default: Entry }) => {
  createRoot(document.getElementById("root")!).render(
    <Sentry.ErrorBoundary fallback={<div role="alert">Something went wrong — please refresh.</div>}>
      <Entry />
    </Sentry.ErrorBoundary>
  );
}).catch((error: unknown) => {
  const root = document.getElementById("root");
  if (root) {
    const notice = document.createElement("div");
    notice.setAttribute("role", "alert");
    // Readable on the dark startup background; unstyled text looks like a black screen.
    notice.style.cssText = "position:fixed;inset:0;display:grid;place-items:center;padding:32px;text-align:center;background:#061925;color:#edf6fb;font:16px/1.5 system-ui,sans-serif";
    notice.textContent = Capacitor.isNativePlatform() && error instanceof Error
      ? `Unable to open FactorFlux: ${error.message}`
      : "Unable to load the application. Please refresh.";
    root.replaceChildren(notice);
  }
});
