import type { Notification } from "@shared/schema";

export type NotificationTarget = Pick<Notification, "entityType" | "entityId" | "actionUrl" | "metadata">;
const id = (value: unknown) => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};
export function notificationMetadata(value: string | null): Record<string, unknown> {
  try {
    const data = value ? JSON.parse(value) : null;
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}
function localUrl(value: string | null) {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return null;
  try {
    const parsed = new URL(value, "https://notification.invalid");
    if (parsed.origin !== "https://notification.invalid") return null;
    if (parsed.pathname === "/carrier-messages") parsed.pathname = "/portal-submissions";
    return parsed;
  } catch { return null; }
}
/** Entity identities beat old broad queue URLs; explicit record context survives. */
export function notificationTarget(notification: NotificationTarget): string | null {
  const metadata = notificationMetadata(notification.metadata);
  const url = localUrl(notification.actionUrl);
  const type = notification.entityType?.toLowerCase();
  const entityId = id(notification.entityId);
  const invoiceTypes = ["invoice", "funding", "chargeback", "aging", "invoice_aging_alert", "invoice_funded", "invoice_aging", "chargeback_warning"];
  const invoiceId = type === "invoice" ? entityId
    : invoiceTypes.includes(type ?? "") ? id(metadata.invoiceId) : null;
  const paths: Record<string, string> = {
    task: "/tasks", client: "/clients", carrier: "/clients", broker: "/brokers",
    payout: "/payouts", load: "/loads", fuel_advance: "/fuel-advance", "fuel-advance": "/fuel-advance",
  };
  const prefix = type && Object.hasOwn(paths, type) ? paths[type] : null;
  const path = invoiceId ? `/invoices/${invoiceId}` : entityId && prefix ? `${prefix}/${entityId}` : null;
  if (path) return path + (url?.pathname === path ? url.search + url.hash : "");
  if (url) return url.pathname + url.search + url.hash;
  const pages: Record<string, string> = {
    invoice: "/invoices", task: "/tasks", funding: "/factoring", chargeback: "/reports?tab=chargebacks",
    aging: "/follow-up", broker_response: "/broker-activity", carrier_submission: "/portal-submissions",
    portal_chat: "/portal-submissions", chat_mention: "/chat", announcement: "/chat",
    calendar_event: "/calendar", it_support: "/it-support", payout: "/payouts",
  };
  // Notifications without an associated destination retain their full-message dialog.
  return type && Object.hasOwn(pages, type) ? pages[type] : null;
}
