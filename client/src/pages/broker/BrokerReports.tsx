import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  ClipboardCheck,
  MessageSquareWarning,
  History,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Files,
} from "lucide-react";
import {
  brokerBands,
  kinds,
  definitions,
  heading,
  display,
  type Kind,
  type Result,
  type Column,
} from "@shared/brokerReports";
import type { BrokerPortalSession } from "@shared/broker-portal";
import { ReportControls } from "@/components/portal-reports/ReportControls";
import { brokerRequest } from "./useBrokerPortal";
import "../../client-portal/reports.css";
import "./brokerReports.css";

const icons = {
  aging: CalendarClock,
  pending: ClipboardCheck,
  disputes: MessageSquareWarning,
  activity: History,
};
const metrics = {
  aging: ["Invoices", "Confirmed", "Pending"],
  pending: ["Pending invoices", "Awaiting acknowledgment", "Documents pending"],
  disputes: ["Records", "Invoice disputes", "Ticket corrections"],
  activity: ["Invoices", "With confirmation date", "With applied payments"],
};
const empty = {
  aging: "No invoices to age",
  pending: "No pending confirmations",
  disputes: "No disputes or corrections recorded",
  activity: "No invoice activity recorded",
};
function initial(kind: Kind) {
  return {
    kind,
    page: 1,
    from: "",
    to: "",
    q: "",
    band: "",
    sort: (kind === "aging" ? "band" : "date") as Column,
    direction: kind === "aging" ? "asc" : "desc",
  };
}
type Filters = ReturnType<typeof initial>;
function reportPath(f: Filters) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) params.set(k, String(v));
  return "/api/broker/reports?" + params;
}
function reportQuery(f: Filters, session: BrokerPortalSession) {
  const path = reportPath(f);
  return {
    queryKey: ["broker-portal", "reports", session.user.id, path],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      brokerRequest<Result>(path, { signal, headers: { "X-Broker-CSRF": session.csrfToken } }),
    staleTime: 15000,
    retry: false,
  };
}
export function BrokerReports({
  session,
  navigate,
}: {
  session: BrokerPortalSession;
  navigate: (url: string) => void;
}) {
  const cache = useQueryClient();
  const [filters, set] = useState(() => initial("aging"));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const downloadRequest = useRef<AbortController>();
  useEffect(() => () => downloadRequest.current?.abort(), [session.csrfToken]);
  const { kind, from, to, q, page, band, sort, direction } = filters;
  const { title, description, date, columns } = definitions[kind];
  const invalid = !!(from && to && from > to);
  const change = (patch: Partial<Filters>) => {
    set((f) => ({ ...f, page: 1, ...patch }));
    setError("");
  };
  const reset = (k: Kind) => {
    setSearch("");
    change(initial(k));
  };
  useEffect(() => {
    if (search.trim() === q) return;
    const t = setTimeout(() => change({ q: search.trim() }), 250);
    return () => clearTimeout(t);
  }, [search, q]);
  const options = reportQuery(filters, session);
  const query = useQuery({ ...options, enabled: !invalid });
  const data = invalid || query.isError ? undefined : query.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 15));
  const warmPage = (next: number) => {
    if (next > 0 && next <= pages) void cache.prefetchQuery(reportQuery({ ...filters, page: next }, session));
  };
  async function download(format: "csv" | "pdf") {
    const controller = new AbortController();
    downloadRequest.current = controller;
    setBusy(format);
    setError("");
    try {
      const response = await fetch(reportPath(filters) + "&format=" + format, {
        cache: "no-store",
        credentials: "include",
        headers: { "X-Broker-CSRF": session.csrfToken },
        signal: controller.signal,
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith(format === "csv" ? "text/csv" : "application/pdf")
      )
        throw Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `TPF-broker-${kind}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      if (!controller.signal.aborted) setError("Download failed. Refresh and try again.");
    } finally {
      setBusy("");
    }
  }
  return (
    <main className="bp-page bp-reports cp-reports">
      <div className="bp-heading-row">
        <div>
          <div className="bp-eyebrow">
            <Files size={15} /> Broker Workspace
          </div>
          <h1 className="bp-title">Reports</h1>
        </div>
        <button
          className="bp-button quiet"
          disabled={invalid || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>
      <nav className="cr-kinds" aria-label="Choose report">
        {kinds.map((k) => {
          const Icon = icons[k];
          const warm = () => {
            if (k !== kind) void cache.prefetchQuery(reportQuery(initial(k), session));
          };
          return (
            <button
              key={k}
              aria-pressed={kind === k}
              onPointerEnter={warm}
              onFocus={warm}
              onClick={() => {
                if (k !== kind) reset(k);
              }}
            >
              <Icon size={17} />
              {definitions[k].title}
            </button>
          );
        })}
      </nav>
      <div className="bp-metric-strip">
        {metrics[kind].map((label, i) => (
          <div key={label} className="bp-metric">
            <span>{label}</span>
            <strong>{[data?.total, data?.first, data?.second][i]?.toLocaleString() ?? "—"}</strong>
          </div>
        ))}
      </div>
      <section className="bp-card cr-report" aria-label={title}>
        <ReportControls
          {...{ title, description, date, search, setSearch, from, to, busy, change, download }}
          buttonClass="bp-button quiet cp-btn"
          placeholder="Invoice, carrier or load"
          disabled={!data?.total || search.trim() !== q}
          reset={() => reset(kind)}
        />
        {error && (
          <p className="bp-error" role="alert">
            {error}
          </p>
        )}
        {invalid ? (
          <p className="bp-error" role="alert">
            End date must be on or after the start date.
          </p>
        ) : query.isError ? (
          <p className="bp-error" role="alert">
            Report unavailable. Refresh to retry.
          </p>
        ) : !data ? (
          <p role="status">Loading report…</p>
        ) : (
          <>
            {kind === "aging" && (data.groups.length > 0 || band) && (
              <div className="cr-bands" role="group" aria-label="Filter by age">
                {brokerBands.map((label, i) => {
                  const count = data.groups.find((g) => g.band === label)?.count ?? 0;
                  if (i > 4 && !count && label !== band) return null;
                  return (
                    <button
                      key={label}
                      aria-pressed={band === label}
                      onClick={() => change({ band: label === band ? "" : label })}
                    >
                      {label}
                      <strong>{count}</strong>
                    </button>
                  );
                })}
              </div>
            )}
            {data.rows.length ? (
              <div className="cr-scroll" tabIndex={0} role="region" aria-label={title + " table"}>
                <table aria-label={title}>
                  <thead>
                    <tr>
                      {columns.map((k) => {
                        const Icon = sort !== k ? ArrowUpDown : direction === "asc" ? ArrowUp : ArrowDown;
                        return (
                          <th
                            key={k}
                            aria-sort={sort !== k ? "none" : direction === "asc" ? "ascending" : "descending"}
                          >
                            <button
                              onClick={() =>
                                change({
                                  sort: k,
                                  direction: sort === k && direction === "asc" ? "desc" : "asc",
                                })
                              }
                            >
                              {heading(kind, k)}
                              <Icon size={13} />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={`${row.ticket}:${row.id}`}>
                        {columns.map((k) => (
                          <td key={k} className={"br-" + k}>
                            {k === "invoice" ? (
                              row.ticket ? (
                                <span>{row.invoice}</span>
                              ) : (
                                <button
                                  className="bp-link"
                                  onClick={() => navigate("/broker/invoices/" + row.id)}
                                >
                                  {row.invoice}
                                </button>
                              )
                            ) : k === "status" ? (
                              <span className="br-status-badge">{row.status}</span>
                            ) : (
                              display(row, k)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="br-empty">
                <h3>
                  {page > 1
                    ? "No more records"
                    : q || band || from || to
                      ? "No matching records"
                      : empty[kind]}
                </h3>
                <p>
                  {page > 1 || q || band || from || to
                    ? "Reset filters to return to the first page."
                    : "Records will appear when available for your company."}
                </p>
              </div>
            )}
            <footer>
              <span role="status">
                {data.total} {data.total === 1 ? "record" : "records"} · As of {data.today} (Denver)
              </span>
              <div className="cr-actions">
                <button
                  className="bp-button quiet"
                  aria-label="Previous page"
                  onFocus={() => warmPage(page - 1)}
                  onPointerEnter={() => warmPage(page - 1)}
                  disabled={page <= 1}
                  onClick={() => change({ page: page - 1 })}
                >
                  <ChevronLeft size={16} />
                </button>
                Page {page} of {Math.max(page, pages)}
                <button
                  className="bp-button quiet"
                  aria-label="Next page"
                  onFocus={() => warmPage(page + 1)}
                  onPointerEnter={() => warmPage(page + 1)}
                  disabled={page >= pages}
                  onClick={() => change({ page: page + 1 })}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </main>
  );
}
