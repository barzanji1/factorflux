import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Download,
  FileClock,
  FileSpreadsheet,
  FileText,
  History,
  Search,
} from "lucide-react";
import {
  ageBands,
  columnTitle,
  monetary,
  reportKinds,
  reports,
  type ReportColumn,
  type ReportKind,
  type ReportResult,
  type ReportRow,
} from "@shared/carrierReports";
import { request } from "./api";
import { EmptyState, ErrorBox, LoadingRows, Topline } from "./shared";

const icons = { aging: CalendarClock, outstanding: FileClock, funded: History, payments: CircleDollarSign };
const initial = (kind: ReportKind) => ({
  kind,
  from: "",
  to: "",
  q: "",
  band: "",
  page: 1,
  sort: (kind === "aging" ? "band" : "date") as ReportColumn,
  direction: kind === "aging" ? "asc" : "desc",
});
type Filters = ReturnType<typeof initial>;
function url(identity: string, options: Filters) {
  const params = new URLSearchParams({ expected: identity });
  for (const [k, v] of Object.entries(options)) if (v) params.set(k, String(v));
  return `/reports?${params}`;
}
function reportQuery(identity: string, options: Filters) {
  const path = url(identity, options);
  return {
    queryKey: ["client-portal", "reports", identity, path],
    queryFn: () => request<ReportResult>(path),
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: true,
  };
}
export const firstReport = (identity: string) => reportQuery(identity, initial("aging"));
const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
function money(value: string, currency: string) {
  return /^[A-Z]{3}$/.test(currency)
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(value))
    : `${value} ${currency}`;
}
function cell(row: ReportRow, key: ReportColumn) {
  const v = row[key];
  if (key === "invoice")
    return (
      <>
        <strong>{v}</strong>
        {row.reference && <small>Ref: {row.reference}</small>}
        {row.load && <small>Load: {row.load}</small>}
      </>
    );
  if (!v) return <span className="cr-missing">{key === "due" ? "Missing due date" : "Not recorded"}</span>;
  if (key === "date" || key === "due") return dateFormat.format(new Date(v));
  if (key === "status")
    return (
      <span
        className={
          "cp-status " +
          (v === "Disputed" ? "rejected" : v === "Paid" || v === "Funded" ? "funded" : "review")
        }
      >
        {v}
      </span>
    );
  if (monetary.has(key)) return money(v, row.currency);
  return v;
}
function Totals({ kind, data }: { kind: ReportKind; data?: ReportResult }) {
  const keys =
    kind === "payments"
      ? (["net", "collected"] as const)
      : kind === "funded"
        ? (["amount", "net"] as const)
        : (["balance", "overdue"] as const);
  const labels = {
    net: "Net paid to carrier",
    collected: "Invoice collections",
    amount: "Invoice volume",
    balance: "Open balance",
    overdue: "Past due",
  };
  return (
    <div className="cp-stat-grid">
      <div className="cp-card cp-stat">
        <div className="cp-stat-label">{kind === "payments" ? "Payment events" : "Invoices"}</div>
        <div className="cp-stat-value">{data?.total.toLocaleString() ?? "—"}</div>
      </div>
      {keys.map((k) => (
        <div key={k} className="cp-card cp-stat">
          <div className="cp-stat-label">{labels[k]}</div>
          <div className="cp-stat-value">
            {data?.totals.length
              ? data.totals.map((t) => (
                  <div key={t.currency}>{t[k] == null ? "—" : money(t[k], t.currency)}</div>
                ))
              : "—"}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ReportsPage({ identity }: { identity: string }) {
  const qc = useQueryClient();
  const [filters, set] = useState(() => initial("aging"));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const { kind, from, to, page, sort, direction, band } = filters;
  const { title, columns, description, date } = reports[kind];
  const invalid = !!(from && to && from > to);
  const typing = search.trim() !== filters.q;
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => set((f) => ({ ...f, q: search.trim(), page: 1 })), 260);
    return () => clearTimeout(timer);
  }, [search, typing]);
  const query = useQuery({ ...reportQuery(identity, filters), enabled: !invalid });
  const data = invalid || query.isError ? undefined : query.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 15));
  const change = (patch: Partial<Filters>) => {
    setError("");
    set((f) => ({ ...f, page: 1, ...patch }));
  };
  function reset(next: ReportKind) {
    setSearch("");
    change(initial(next));
  }
  async function download(format: "csv" | "pdf") {
    setBusy(format);
    setError("");
    try {
      const file = await request<Blob>(url(identity, filters) + "&format=" + format, {}, true);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = `TPF-${kind}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      setError("Download failed. Refresh the report and try again.");
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="cp-reports">
      <Topline
        eyebrow="Carrier workspace"
        title="Reports"
        refresh={invalid ? undefined : () => void query.refetch()}
      />
      <nav aria-label="Choose report" className="cr-kinds">
        {reportKinds.map((k) => {
          const Icon = icons[k];
          const warm = () => {
            if (k !== kind) void qc.prefetchQuery(reportQuery(identity, initial(k)));
          };
          return (
            <button
              key={k}
              aria-pressed={k === kind}
              onClick={() => {
                if (kind !== k) reset(k);
              }}
              onPointerEnter={warm}
              onFocus={warm}
            >
              <Icon size={17} />
              {reports[k].title}
            </button>
          );
        })}
      </nav>
      <Totals data={data} kind={kind} />
      <section className="cp-card cr-report" aria-label={title}>
        <div className="cr-heading">
          <div>
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
          <div className="cr-actions">
            {(["csv", "pdf"] as const).map((format) => (
              <button
                key={format}
                className="cp-btn outline"
                disabled={!data?.total || !!busy || typing}
                onClick={() => void download(format)}
                aria-label={`Export ${format.toUpperCase()}`}
              >
                {format === "csv" ? <FileSpreadsheet size={16} /> : <FileText size={16} />}
                {busy === format ? "Saving…" : format.toUpperCase()}
                <Download size={13} />
              </button>
            ))}
          </div>
        </div>
        <div className="cr-filters">
          <label>
            Search
            <div>
              <Search size={15} />
              <input
                type="search"
                maxLength={100}
                value={search}
                placeholder="Invoice, reference or load"
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </label>
          <label>
            {date} date from
            <input
              type="date"
              value={from}
              max={to || "9999-12-31"}
              onChange={(e) => change({ from: e.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={to}
              min={from}
              max="9999-12-31"
              onChange={(e) => change({ to: e.target.value })}
            />
          </label>
          <button className="cp-btn outline" onClick={() => reset(kind)}>
            Reset
          </button>
        </div>
        {invalid && (
          <p className="cp-error" role="alert">
            End date must be on or after the start date.
          </p>
        )}
        {error && (
          <p role="alert" className="cp-error">
            {error}
          </p>
        )}
        {kind === "aging" && data && !!data.groups.length && (
          <div className="cr-bands" role="group" aria-label="Filter by age group">
            {ageBands.map((label) => {
              const entries = data.groups.filter((g) => g.band === label);
              const count = entries.reduce((n, e) => n + e.count, 0);
              return (
                <button
                  key={label}
                  aria-pressed={band === label}
                  onClick={() => change({ band: band === label ? "" : label })}
                >
                  <span>{label}</span>
                  <strong>
                    {entries.length
                      ? entries.map((e) => <span key={e.currency}>{money(e.balance, e.currency)}</span>)
                      : "—"}
                  </strong>
                  <small>
                    {count} {count === 1 ? "invoice" : "invoices"}
                  </small>
                </button>
              );
            })}
          </div>
        )}
        {query.isError && !invalid ? (
          <ErrorBox error={query.error} retry={() => void query.refetch()} />
        ) : query.isLoading && !invalid ? (
          <LoadingRows />
        ) : (
          data && (
            <>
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
                              aria-sort={
                                sort !== k ? "none" : direction === "asc" ? "ascending" : "descending"
                              }
                            >
                              <button
                                onClick={() =>
                                  change({
                                    sort: k,
                                    direction: sort === k && direction === "asc" ? "desc" : "asc",
                                  })
                                }
                              >
                                {columnTitle(kind, k)} <Icon size={13} />
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((r, i) => (
                        <tr key={i}>
                          {columns.map((k) => (
                            <td key={k} className={monetary.has(k) ? "cr-money" : ""}>
                              {cell(r, k)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  title={
                    page > 1
                      ? "This page has no more results"
                      : from || to || band || search
                        ? "No matching records"
                        : `No ${kind === "funded" ? "verified funding" : kind === "payments" ? "verified payments" : "outstanding invoices"} yet`
                  }
                  text={
                    page > 1
                      ? "Return to the first page to see current records."
                      : from || to || band || search
                        ? "Try a wider date range or reset the filters."
                        : "Records will appear here when they are available for your company."
                  }
                  action={
                    page > 1 ? (
                      <button className="cp-btn" onClick={() => change({ page: 1 })}>
                        First page
                      </button>
                    ) : null
                  }
                />
              )}
              <footer>
                <span role="status">
                  {data.total} {data.total === 1 ? "record" : "records"} · As of {data.today} (Denver)
                </span>
                <div className="cr-actions">
                  <button
                    aria-label="Previous page"
                    className="cp-btn outline"
                    disabled={page === 1}
                    onClick={() => change({ page: page - 1 })}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  Page {page} of {Math.max(page, pages)}
                  <button
                    aria-label="Next page"
                    className="cp-btn outline"
                    disabled={page >= pages}
                    onClick={() => change({ page: page + 1 })}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </footer>
            </>
          )
        )}
      </section>
    </div>
  );
}
