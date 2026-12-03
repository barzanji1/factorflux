export type RecordKind = "invoice" | "task" | "client" | "broker" | "payout" | "load" | "fuel";
export const RECORD_INTENT_HEADER = "X-FactorFlux-Record-Prefetch";
const endpoints: Record<RecordKind, string> = {
  invoice: "/api/invoices", task: "/api/tasks", client: "/api/clients", broker: "/api/brokers",
  payout: "/api/payouts", load: "/api/loads", fuel: "/api/fuel-advances",
};
export async function loadRecord(kind: RecordKind, id: number | string, signal: AbortSignal, speculative = false) {
  const number = Number(id);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error("Invalid record");
  const response = await fetch(`${endpoints[kind]}/${number}${kind === "invoice" ? "/detail" : ""}`, {
    credentials: "include", signal, ...(speculative ? { headers: { [RECORD_INTENT_HEADER]: "1" } } : {}),
  });
  if (!response.ok) throw new Error(`Unable to load record (${response.status})`);
  return response.json();
}
/** Identical key, cancellation and freshness for intent prefetch and page reads. */
export function recordQuery(kind: RecordKind, id: number | string) {
  const canonical = kind === "task" ? String(id) : Number(id);
  return {
    queryKey: kind === "invoice" ? [endpoints[kind], canonical, "detail"] : [endpoints[kind], canonical],
    queryFn: ({ signal }: { signal: AbortSignal }) => loadRecord(kind, id, signal),
    staleTime: 5_000,
  };
}
export function recordForHref(href: string): { kind: RecordKind; id: number } | null {
  const match = /^\/(invoices|tasks|clients|carriers|brokers|payouts|loads|fuel-advance)\/([1-9]\d*)\/?(?:[?#].*)?$/.exec(href);
  const kinds: Record<string, RecordKind> = { invoices: "invoice", tasks: "task", clients: "client",
    carriers: "client", brokers: "broker", payouts: "payout", loads: "load", "fuel-advance": "fuel" };
  return match && Number.isSafeInteger(Number(match[2])) ? { kind: kinds[match[1]], id: Number(match[2]) } : null;
}
export function isRecordPrefetch(input: RequestInfo | URL, init?: RequestInit) {
  const headers = init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
  return new Headers(headers).get(RECORD_INTENT_HEADER) === "1";
}

export type RecordRevision = { id: number; status: string };
/** Initial data arrival is not a revision; mounted queries already fetch it. */
export function recordRevisionChanged(previous: RecordRevision | undefined, next: RecordRevision) {
  return previous !== undefined && (previous.id !== next.id || previous.status !== next.status);
}
