import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, memo, Suspense, useEffect } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";
import type { PageInsights as PageInsightsData, InsightEntity } from "@shared/page-insights";
import { NeuButton, NeuCard, NeuStatCard } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import type { InsightChart } from "./PageInsightsCharts";
import "./page-insights.css";

const PageInsightsCharts = lazy(() => import("./PageInsightsCharts"));

type Props = {
  entity: InsightEntity | "loads";
  entityId?: string | number;
  clientId?: string | number;
  title?: string;
  enabled?: boolean;
  section?: string;
};

type MetricFormat = "number" | "currency" | "days" | "hours" | "datetime" | "percent";
type ExtraMetric = { label: string; value: number; format: MetricFormat };
type ExtendedInsights = PageInsightsData & {
  extraMetrics?: ExtraMetric[];
  totalLabel?: string;
  seriesLabel?: string;
  breakdownLabel?: string;
  charts?: InsightChart[];
};

const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat();
const entityLabels: Partial<Record<InsightEntity | "loads", { total: string; series: string; breakdown: string; totalDetail: string }>> = {
  "client-email": { total: "Messages sent", series: "Email volume", breakdown: "Messages by type", totalDetail: "Outbound client communications" },
  "cash-application": { total: "Cash applications", series: "Applied payment volume", breakdown: "Application status mix", totalDetail: "Recorded remittance applications" },
  factoring: { total: "Invoices in factoring", series: "Invoice flow", breakdown: "Invoice status mix", totalDetail: "Factoring pipeline" },
  sheets: { total: "Funding queue items", series: "Funding volume", breakdown: "Queue status mix", totalDetail: "Ready and in-review sheets" },
  payouts: { total: "Payment records", series: "Payment volume", breakdown: "Payment status mix", totalDetail: "Recorded carrier payments" },
  lockbox: { total: "Lockbox entries", series: "Lockbox volume", breakdown: "Match status mix", totalDetail: "Incoming payment records" },
  "fuel-advance": { total: "Fuel advances", series: "Advance volume", breakdown: "Advance status mix", totalDetail: "Fuel advance ledger" },
  "bank-transfers": { total: "Bank transfers", series: "Transfer volume", breakdown: "Transfer status mix", totalDetail: "Recorded transfers" },
  dispatchers: { total: "Dispatchers", series: "Dispatcher activity", breakdown: "Dispatcher status mix", totalDetail: "Dispatcher roster" },
  trucks: { total: "Trucks", series: "Fleet activity", breakdown: "Fleet status mix", totalDetail: "Registered trucks" },
  "release-letters": { total: "Release letters", series: "Letters generated", breakdown: "Letter type mix", totalDetail: "Generated carrier letters" },
  "credit-checks": { total: "Credit reviews", series: "Review volume", breakdown: "Review outcomes", totalDetail: "Broker credit reviews" },
  "fmcsa-authority": { total: "Authority checks", series: "Check activity", breakdown: "Authority status mix", totalDetail: "Carrier authority monitoring" },
  held: { total: "Held invoices", series: "Hold activity", breakdown: "Hold reason mix", totalDetail: "Invoices currently held or reviewed" },
  "audit-log": { total: "Audit events", series: "Events by day", breakdown: "Actions by type", totalDetail: "Recorded system and user activity" },
  followups: { total: "Follow-up items", series: "Follow-up trend", breakdown: "Work type mix", totalDetail: "Manual tasks and broker automations" },
  reports: { total: "Report records", series: "Reported activity", breakdown: "Portfolio mix", totalDetail: "Records represented in this report" },
  admin: { total: "Administrative records", series: "Team activity", breakdown: "Activity by section", totalDetail: "Current administrative view" },
  payroll: { total: "Payroll entries", series: "Payroll by period", breakdown: "Payroll composition", totalDetail: "Recorded payroll activity" },
  expenses: { total: "Expense entries", series: "Monthly spend", breakdown: "Expenses by category", totalDetail: "Submitted and approved expenses" },
  vault: { total: "Vault documents", series: "Document activity", breakdown: "Documents by category", totalDetail: "Selected carrier documents" },
  "document-rules": { total: "Document rules", series: "Rule activity", breakdown: "Rules by status", totalDetail: "Configured document requirements" },
  "workflow-builder": { total: "Workflow stages", series: "Workflow activity", breakdown: "Stages by status", totalDetail: "Configured workflow stages" },
  collections: { total: "Collection items", series: "Collection activity", breakdown: "Collection status mix", totalDetail: "Open recovery work" },
  brokers: { total: "Broker records", series: "Broker activity", breakdown: "Broker status mix", totalDetail: "Broker portfolio" },
};

export async function loadInsights(entity: InsightEntity | "loads", entityId?: string | number, clientId?: string | number, signal?: AbortSignal, section?: string) {
  const params = new URLSearchParams({ insights: "1" });
  if (entityId !== undefined && entityId !== "") params.set("entityId", String(entityId));
  if (clientId !== undefined && clientId !== "") params.set("clientId", String(clientId));
  if (section) params.set("section", section);
  const response = await fetch(`/api/${entity}/stats?${params}`, { credentials: "include", signal });
  if (!response.ok) throw new Error(`Insights request failed (${response.status})`);
  return response.json() as Promise<PageInsightsData>;
}

function PageInsightsChartsPlaceholder({ labels }: { labels: { series: string } }) {
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2" aria-hidden="true">
      {[labels.series, `${labels.series} trend`].map(label => (
        <NeuCard key={label} pressed className="insight-chart min-w-0 p-3 sm:p-4">
          <div className="mb-2">
            <p className="text-xs font-bold text-[#3d5751]">{label}</p>
            <p className="text-[10px] text-[#75847f]">Waiting for current data</p>
          </div>
          <div className="flex h-[210px] items-center justify-center text-xs text-[#75847f]">
            Loading chart…
          </div>
        </NeuCard>
      ))}
    </div>
  );
}

function PageInsightsContent({ entity, entityId, clientId, title = "Operational pulse", enabled = true, section }: Props) {
  const queryClient = useQueryClient();
  useEffect(() => {
    const aliases: Partial<Record<InsightEntity, string[]>> = {
      sheets: ["/api/funding/queue"], factoring: ["/api/invoices"], held: ["/api/invoices"],
      "fuel-advance": ["/api/fuel-advances"], "fmcsa-authority": ["/api/authority-checks"],
      "audit-log": ["/api/audit"], exceptions: ["/api/chargebacks"],
      followups: ["/api/follow-ups", "/api/broker-collections"],
      reports: ["/api/invoices", "/api/reports"], collections: ["/api/invoices", "/api/broker-collections"],
    };
    const roots = [`/api/${entity}`, ...(aliases[entity] ?? [])];
    return queryClient.getQueryCache().subscribe(event => {
      if (event.type !== "updated" || event.action.type !== "invalidate") return;
      const root = event.query.queryKey[0];
      if (typeof root === "string" && roots.some(prefix => root === prefix || root.startsWith(`${prefix}/`))) {
        void queryClient.invalidateQueries({ queryKey: ["page-insights", entity] });
      }
    });
  }, [entity, queryClient]);
  const query = useQuery({
    queryKey: ["page-insights", entity, entityId ?? null, clientId ?? null, section ?? null],
    queryFn: ({ signal }) => loadInsights(entity, entityId, clientId, signal, section),
    enabled: enabled && (entity !== "vault" || clientId !== undefined && clientId !== ""),
    staleTime: 60_000,
    refetchInterval: 60_000,
    // Keep an inactive snapshot beyond its freshness window for background revalidation.
    gcTime: 10 * 60_000,
    retry: 1,
  });
  const data = query.data as ExtendedInsights | undefined;
  const labels = entityLabels[entity] ?? { total: "Operational items", series: "Activity by period", breakdown: "Records by status", totalDetail: "Records in this operational view" };
  const value = (amount: number, format: "number" | "currency") =>
    format === "currency" ? money.format(amount) : number.format(amount);
  const metricValue = (metric: ExtraMetric) => {
    if (metric.format === "datetime") return metric.value === 0 ? "No run recorded" : new Date(metric.value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    if (metric.format === "currency") return money.format(metric.value);
    if (metric.format === "percent") return `${number.format(metric.value)}%`;
    if (metric.format === "days") return `${number.format(metric.value)} days`;
    if (metric.format === "hours") return `${number.format(metric.value)} hrs`;
    return number.format(metric.value);
  };

  return (
    <section className="mb-5 space-y-3" aria-label={`${title} insights`} aria-busy={query.isPending} data-insights-entity={entity}>
      <div className="flex items-end justify-between gap-3">
        <div>
          {entity !== "client-email" && <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#63807a]">Full {labels.total.toLowerCase()} · refreshes every minute</p>}
          <h2 className="text-lg font-bold tracking-tight text-[#354b47]">{title}</h2>
        </div>
        {query.isPending ? <span role="status" className="text-[11px] text-[#71827e]">Loading insights…</span>
          : query.isFetching && <span className="text-[11px] text-[#71827e]">Updating</span>}
      </div>
      {query.isPending ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {[
              { label: labels.total, detail: labels.totalDetail },
              { label: "Open items", detail: `Open ${labels.total.toLowerCase()}` },
              { label: "Activity", detail: "Waiting for current data" },
            ].map(({ label, detail }) => (
              <NeuStatCard key={label} label={label} value={<span className="insight-number">—</span>}
                detail={detail} className="insight-stat min-h-[88px] p-3" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2" aria-hidden="true">
            {[labels.series, `${labels.series} trend`].map(label => (
              <NeuCard key={label} pressed className="insight-chart min-w-0 p-3 sm:p-4">
                <div className="mb-2">
                  <p className="text-xs font-bold text-[#3d5751]">{label}</p>
                  <p className="text-[10px] text-[#75847f]">Waiting for current data</p>
                </div>
                <div className="flex h-[210px] items-center justify-center text-xs text-[#75847f]">
                  Loading chart…
                </div>
              </NeuCard>
            ))}
          </div>
        </>
      ) : query.isError ? (
        <NeuNotice severity="block" role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-sm text-[#76594e]"><AlertCircle className="h-4 w-4" /> Insights are temporarily unavailable.</span>
          <NeuButton onClick={() => query.refetch()} className="min-h-9 px-3"><RotateCcw className="h-4 w-4" />Retry</NeuButton>
        </NeuNotice>
      ) : data ? (
        <>
          {data.extraMetrics !== undefined ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {data.extraMetrics.map((metric) => <NeuStatCard key={metric.label} label={metric.label} value={<span className="insight-number">{metricValue(metric)}</span>} className="insight-stat min-h-[88px] p-3" />)}
            </div>
          ) : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            <NeuStatCard label={data.totalLabel ?? labels.total} value={<span className="insight-number">{number.format(data.total)}</span>} detail={labels.totalDetail} className="insight-stat min-h-[88px] p-3" />
            <NeuStatCard label={data.openLabel ?? "Open items"} value={<span className="insight-number">{number.format(data.open)}</span>} detail={`Open ${labels.total.toLowerCase()}`} className="insight-stat min-h-[88px] p-3" />
            <NeuStatCard label={data.keyMetric.label} value={<span className="insight-number">{value(data.keyMetric.value, data.keyMetric.format)}</span>} detail={data.keyMetric.format === "currency" ? "Recorded value" : "Recorded activity"} className="insight-stat min-h-[88px] p-3" />
          </div>}
          <Suspense fallback={<PageInsightsChartsPlaceholder labels={labels} />}>
            <PageInsightsCharts data={data} labels={labels} />
          </Suspense>
        </>
      ) : null}
    </section>
  );
}

// Table data, search controls and unrelated auth refreshes must not repeat the
// charts' synchronous text/layout measurement. Their own query still updates.
export const PageInsights = memo(PageInsightsContent);
export default PageInsights;
