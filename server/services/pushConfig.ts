import { ECDH } from "node:crypto";
import { getApps } from "firebase-admin/app";
import "../firebase";

type WebField = 'apiKey' | 'appId' | 'messagingSenderId' | 'vapidKey';

// Only fixed codes leave the validator. Never include input, decoded bytes,
// provider errors or hashes in diagnostics.
function inspectWebPush(project: string | null) {
  const fields: Record<WebField, string> = {
    apiKey: 'OK', appId: 'OK', messagingSenderId: 'OK', vapidKey: 'OK',
  };
  function read(field: WebField, raw: string | undefined) {
    let value = raw?.trim() ?? '';
    if (value !== raw) fields[field] = 'OK_TRIMMED';
    // Some environment editors retain one literal pair of surrounding quotes.
    // Strip only balanced wrappers; validate the complete content below.
    if (/^(["']).*\1$/.test(value)) {
      value = value.slice(1, -1).trim();
      fields[field] = 'OK_UNQUOTED';
    }
    if (!value) fields[field] = raw === undefined ? 'MISSING' : 'EMPTY';
    return value;
  }
  const apiKey = read('apiKey', process.env.PUSH_WEB_API_KEY);
  const appId = read('appId', process.env.PUSH_WEB_APP_ID);
  const messagingSenderId = read('messagingSenderId', process.env.PUSH_WEB_SENDER_ID);
  const vapidKey = read('vapidKey', process.env.PUSH_WEB_VAPID_KEY);
  if (apiKey && !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey)) fields.apiKey = 'API_KEY_FORMAT';
  if (messagingSenderId && !/^\d+$/.test(messagingSenderId)) fields.messagingSenderId = 'SENDER_NOT_NUMERIC';
  const app = /^1:(\d+):web:([a-fA-F0-9]+)$/.exec(appId);
  if (appId && !app) fields.appId = 'APP_ID_FORMAT';
  else if (app && /^\d+$/.test(messagingSenderId) && app[1] !== messagingSenderId) fields.appId = 'APP_SENDER_MISMATCH';
  if (vapidKey) {
    if (!/^[A-Za-z0-9_-]+$/.test(vapidKey)) fields.vapidKey = 'VAPID_BASE64URL';
    else if (vapidKey.length !== 87) fields.vapidKey = 'VAPID_LENGTH';
    else {
      const key = Buffer.from(vapidKey, 'base64url');
      if (key.length !== 65 || key[0] !== 4) fields.vapidKey = 'VAPID_UNCOMPRESSED_POINT_REQUIRED';
      else if (key.toString('base64url') !== vapidKey) fields.vapidKey = 'VAPID_NONCANONICAL';
      else {
        try { ECDH.convertKey(key, 'prime256v1'); }
        catch { fields.vapidKey = 'VAPID_INVALID_P256_POINT'; }
      }
    }
  }
  const config = project && Object.values(fields).every(code => code.startsWith('OK'))
    ? { projectId: project, apiKey, appId, messagingSenderId, vapidKey } : null;
  return { fields, config };
}

export function webPushConfig(project: string | null) {
  return inspectWebPush(project).config;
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
  const web = inspectWebPush(runtime.project);
  return {
    mode: "registration-only",
    projectMatches: runtime.environment === "production" && runtime.project === "factorflux-d7795",
    webConfigValid: !!web.config,
    webFields: web.fields,
    registrationEnabled: runtime.enabled,
    liveExplicitlyOff: process.env.UNIFIED_PUSH_LIVE_ENABLED === "false",
    deliveryEnabled: runtime.live,
  };
}
