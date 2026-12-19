/// <reference lib="webworker" />
import { initializeApp } from "firebase/app";
import { getMessaging, onBackgroundMessage } from "firebase/messaging/sw";
declare const self: ServiceWorkerGlobalScope;

// Register before Firebase's handler. The payload contains only a safe generic
// preview and an authenticated local destination, never financial content.
self.addEventListener("notificationclick", event => {
  event.stopImmediatePropagation();
  event.notification.close();
  event.waitUntil((async () => {
    const data = event.notification.data?.FCM_MSG?.data ?? event.notification.data ?? {};
    let destination = "/login";
    try {
      const endpoint = String(data.principal || "").startsWith("broker:") ? "/api/broker/notification-center/config" : "/api/notification-center/config";
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      const account = response.ok ? await response.json() : null;
      const path = data.destination;
      if (typeof data.principal === "string" && data.principal && account?.principal === data.principal && typeof path === "string" && /^\/(?!\/)/.test(path) && !/[\\\u0000-\u001f]/.test(path)) destination = path;
    } catch { /* Authentication must be re-established; never open another account's record. */ }
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const window = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (window) { await window.navigate(destination); await window.focus(); }
    else await self.clients.openWindow(destination);
  })());
});
const params = new URL(self.location.href).searchParams;
if (["apiKey", "projectId", "appId", "messagingSenderId"].every(key => params.get(key))) {
  const app = initializeApp(Object.fromEntries(params));
  // Firebase displays notification payloads and collapse tags itself. Do not
  // call showNotification again and create duplicate background notifications.
  onBackgroundMessage(getMessaging(app), () => {});
}
