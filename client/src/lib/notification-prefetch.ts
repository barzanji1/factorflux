import type { Notification } from "@shared/schema";
import { notificationTarget } from "./notification-target";
import { loadPage } from "./lazy-page";
import { queryClient } from "./queryClient";
import { loadRecord, recordForHref, recordQuery } from "./record-query";

/** Pointer/focus intent only: normal authenticated GETs, never acknowledgement. */
export function prefetchNotification(notification: Pick<Notification, "entityType" | "entityId" | "actionUrl" | "metadata" | "createdAt">) {
  const connection = typeof navigator === "undefined" ? undefined
    : (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const href = notificationTarget(notification);
  if (!href || connection?.saveData || connection?.effectiveType?.includes("2g")) return Promise.resolve();
  const code = loadPage(href).catch(() => undefined);
  const record = recordForHref(href);
  if (!record) return code.then(() => undefined);
  const options = recordQuery(record.kind, record.id);
  // A newer event is explicit evidence that the old record snapshot is stale.
  const changedAt = notification.createdAt ? new Date(notification.createdAt).getTime() : NaN;
  const state = queryClient.getQueryState(options.queryKey);
  if (state && changedAt > state.dataUpdatedAt && !state.isInvalidated) {
    void queryClient.invalidateQueries({ queryKey: options.queryKey, exact: true, refetchType: "none" });
  }
  const data = queryClient.prefetchQuery({ ...options, retry: false,
    queryFn: ({ signal }) => loadRecord(record.kind, record.id, signal, true) });
  return Promise.all([code, data]).then(() => undefined);
}
