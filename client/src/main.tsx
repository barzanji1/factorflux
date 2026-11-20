import { createRoot } from "react-dom/client";
import * as Sentry from "@sentry/react";
import { sentryDataCollection, scrubSentryBreadcrumb, scrubSentryEvent } from "@shared/sentry-privacy";
import "./index.css";
import "./styles/loading-continuity.css";
import { initialStaffPath } from "./lib/staff-entry";
import { Capacitor } from "@capacitor/core";
import { initializeNativePlatform } from "./lib/native-platform";
const initialPathname = location.pathname;

// Only select the anonymous entry page here. Server authentication and route
// permission checks remain the authority for all protected content.
try {
  const entry = initialStaffPath(location.pathname, localStorage.getItem("isAuthenticated"), localStorage.getItem("user"));
  if (entry !== location.pathname) history.replaceState(history.state, "", entry);
} catch {
  // Storage can be unavailable in private/restricted browsers.
  if (location.pathname === "/") history.replaceState(history.state, "", "/login");
}

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: Boolean(import.meta.env.VITE_SENTRY_DSN),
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
  await initializeNativePlatform();
  if (Capacitor.isNativePlatform()) {
    const { Preferences } = await import("@capacitor/preferences");
    const session = await Preferences.get({ key: "ff-client-session" });
    if (session.value) localStorage.setItem("ff-client-portal", "1");
    // Native first launch opens client access; staff can explicitly choose the
    // existing staff sign-in and retain the unchanged dashboard session.
    if (initialPathname === "/" && localStorage.getItem("isAuthenticated") !== "true")
      history.replaceState(history.state, "", "/portal");
  }
  const path = location.pathname;
  if (path === "/broker" || path.startsWith("/broker/")) return import("./pages/broker");
  const legacy = new URLSearchParams(location.search).get("legacy") === "1" || path === "/portal/chat";
  const clientMode = localStorage.getItem("ff-client-portal") === "1";
  const portal = path === "/portal" || path === "/register" || path === "/portal/sign-in" ||
    path === "/portal/tracker" || path === "/portal/notifications" || /^\/portal\/submissions\/\d+$/.test(path) ||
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
    notice.textContent = Capacitor.isNativePlatform() && error instanceof Error
      ? `Unable to open FactorFlux: ${error.message}`
      : "Unable to load the application. Please refresh.";
    root.replaceChildren(notice);
  }
});
