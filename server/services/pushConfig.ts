import { ECDH } from "node:crypto";
import { getApps } from "firebase-admin/app";
import "../firebase";

export function webPushConfig(project: string | null) {
  const apiKey = process.env.PUSH_WEB_API_KEY?.trim();
  const appId = process.env.PUSH_WEB_APP_ID?.trim();
  const messagingSenderId = process.env.PUSH_WEB_SENDER_ID?.trim();
  const vapidKey = process.env.PUSH_WEB_VAPID_KEY?.trim();
  if (!project || !apiKey || !appId || !messagingSenderId || !vapidKey ||
      !/^\d+$/.test(messagingSenderId) || !appId.startsWith(`1:${messagingSenderId}:web:`) ||
      !/^[A-Za-z0-9_-]{87}$/.test(vapidKey)) return null;
  const key = Buffer.from(vapidKey, 'base64url');
  if (key.length !== 65 || key[0] !== 4) return null;
  try {
    ECDH.convertKey(key, 'prime256v1');
  } catch { return null; }
  return { projectId: project, apiKey, appId, messagingSenderId, vapidKey };
}
export function notificationRuntime() {
  const environment = process.env.PUSH_ENVIRONMENT;
  const project = process.env.PUSH_FIREBASE_PROJECT_ID;
  const adminMatches = !!project && getApps().some(app => app.name === "[DEFAULT]" && app.options.projectId === project);
  const valid = ["development", "production"].includes(environment || "") && !!project &&
    (environment !== "production" || (process.env.NODE_ENV === "production" && adminMatches));
  // Registration-only release. Do not let a stale environment setting unlock
  // either sender. A separately reviewed release must authorize delivery.
  const enabled = valid && process.env.UNIFIED_NOTIFICATIONS_ENABLED === "true" &&
    process.env.UNIFIED_PUSH_LIVE_ENABLED === "false";
  return { environment: valid ? environment! : "unconfigured", project: valid ? project! : null,
    enabled, live: false };
}

export function pushReadiness() {
  const runtime = notificationRuntime();
  return {
    mode: "registration-only",
    projectMatches: runtime.environment === "production" && runtime.project === "factorflux-d7795",
    webConfigValid: !!webPushConfig(runtime.project),
    registrationEnabled: runtime.enabled,
    liveExplicitlyOff: process.env.UNIFIED_PUSH_LIVE_ENABLED === "false",
    deliveryEnabled: runtime.live,
  };
}
