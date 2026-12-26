import { collectionQuery, type StaffScope } from "./collection-query";
import { loadPage } from "./lazy-page";
import { queryClient } from "./queryClient";
import { loadRecord, recordForHref, recordQuery } from "./record-query";

/** Never turn downloads, portal entry or external navigation into staff routes. */
export function staffLinkTarget(href: string, base: string): string | null {
  href = href.trim();
  if (!href || href.startsWith("#") || /[\u0000-\u001f\\]/.test(href)) return null;
  try {
    const current = new URL(base), target = new URL(href, current);
    if (target.origin !== current.origin || target.username || target.password || !["http:", "https:"].includes(target.protocol)) return null;
    if (/^\/(?:api|assets|images|uploads|portal|broker|client-portal|login|logout|forgot-password|reset-password|activate|register|welcome|apply)(?:\/|$)/.test(target.pathname)) return null;
    if (/\.[a-z0-9]{2,8}$/i.test(target.pathname)) return null;
    return target.pathname + target.search + target.hash;
  } catch { return null; }
}

/** Optional intent, not an access grant or a prerequisite for navigation. */
export async function prefetchStaffRoute(href: string, viewer?: StaffScope) {
  const connection = typeof navigator === "undefined" ? undefined
    : (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
  const record = recordForHref(href);
  const [path, search] = href.split(/[?#]/);
  let collection: Promise<void> | undefined;
  if (viewer?.id && (path === "/clients" || path === "/brokers" || path === "/invoices")) {
    const endpoint = path === "/clients" ? "/api/clients" : path === "/invoices" ? "/api/invoices" : "/api/brokers";
    const status = path === "/invoices" ? new URLSearchParams(search).get("status") ?? "" : undefined;
    collection = queryClient.prefetchQuery(collectionQuery(endpoint, viewer, {status}, true));
  }
  await Promise.allSettled([
    loadPage(href), collection,
    ...(record ? [queryClient.prefetchQuery({
      ...recordQuery(record.kind, record.id), retry: false,
      queryFn: ({ signal }) => loadRecord(record.kind, record.id, signal, true),
    })] : []),
  ]);
}

export function installRouteIntent(allowed: (href: string) => boolean, viewer?: StaffScope) {
  const onIntent = (event: Event) => {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>("a[href],[data-nav-href]") : null;
    if (!element || element.hasAttribute("download") || element.getAttribute("aria-disabled") === "true"
      || element.matches(":disabled") || element.getAttribute("target") && element.getAttribute("target") !== "_self") return;
    const href = staffLinkTarget(element.getAttribute("data-nav-href") ?? element.getAttribute("href") ?? "", location.href);
    if (href && allowed(href)) void prefetchStaffRoute(href, viewer);
  };
  document.addEventListener("pointerover", onIntent);
  document.addEventListener("focusin", onIntent);
  return () => {
    document.removeEventListener("pointerover", onIntent);
    document.removeEventListener("focusin", onIntent);
  };
}
