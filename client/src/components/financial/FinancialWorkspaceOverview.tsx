import { memo, useEffect, useId, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertCircle, ChevronDown, RotateCcw } from "lucide-react";
import type { PageInsights as PageInsightsData } from "@shared/page-insights";
import { CylinderBar } from "./MetallicCylinder";
import "./financial-workspace.css";

type FinancialChart = Omit<NonNullable<PageInsightsData["charts"]>[number], "kind"> & { kind: "cylinder" | "donut" | "area" | "stacked" };
type FinancialData = Omit<PageInsightsData, "charts"> & { charts?: FinancialChart[] };
type Props = {
  entity: "expenses" | "payouts" | "sheets";
  title: string;
  data?: FinancialData;
  loading?: boolean;
  error?: unknown;
  retry?: () => void;
  onRetry?: () => void;
  compact?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  afterKpis?: ReactNode;
  toolbar?: ReactNode;
  subtitle?: string;
};

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat("en-US");
const chartColors = [
  "var(--ff-user-accent-chart, var(--ff-backoffice-cyan, #4fc4c4))",
  "var(--ff-chart-cylinder-top, #aecbd5)",
  "var(--ff-fin-success, #55a787)",
  "var(--ff-fin-warning, #dfaa60)",
  "var(--ff-fin-danger, #ce7773)",
  "var(--ff-backoffice-muted, #829ba7)",
];

function metricText(value: number, format: string) {
  if (format === "currency") return usd.format(value);
  if (format === "percent") return `${count.format(value)}%`;
  if (format === "days") return `${count.format(value)} days`;
  if (format === "hours") return `${count.format(value)} hrs`;
  if (format === "datetime") return value ? new Date(value).toLocaleString() : "No run recorded";
  return count.format(value);
}

function chartValue(value: number, format?: string) {
  if (format === "currency") return usd.format(value);
  if (format === "percent") return `${count.format(value)}%`;
  return count.format(value);
}

function humanLabel(value: unknown) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
  return String(value ?? "Other").replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function semanticColor(value: unknown) {
  const label = String(value).toLowerCase();
  if(label==="advance_paid") return "var(--ff-status-info-accent)";
  if(label==="reserve_pending") return "var(--ff-backoffice-violet)";
  if (/reject|failed|cancel|overdue/.test(label)) return "var(--ff-backoffice-danger)";
  if (/pending|review|submitted|draft|scheduled/.test(label)) return "var(--ff-backoffice-warning)";
  if (/paid|complete|approved|reimbursed|released|ready/.test(label)) return "var(--ff-backoffice-success)";
  if (/held/.test(label)) return "var(--ff-backoffice-violet)";
  return undefined;
}

function EmptyChart({ message }: { message: string }) {
  return <div className="ff-fw-empty" role="status"><span className="ff-fw-empty-mark" aria-hidden="true">—</span><p>{message}</p></div>;
}

function ChartTooltip({ active, payload, label, series }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string; payload?: Record<string, unknown> }>; label?: string; series: FinancialChart["series"] }) {
  if (!active || !payload?.length) return null;
  return <div className="ff-fw-tooltip"><strong>{humanLabel(label)}</strong>{payload.map((item, index) => {
    const meta = series.find(entry => entry.label === item.name || entry.key === item.name);
    const formatted = meta?.format === "currency" ? usd.format(Number(item.value ?? 0)) : meta?.format === "percent" ? `${count.format(Number(item.value ?? 0))}%` : count.format(Number(item.value ?? 0));
    return <div key={`${item.name}-${index}`}><i style={{ background: item.color }} /><span>{humanLabel(meta?.label ?? item.name)}</span><b>{formatted}</b></div>;
  })}</div>;
}

function DonutChart({ chart }: { chart: FinancialChart }) {
  const uid = useId().replace(/:/g, "");
  const xKey = chart.xKey ?? "name";
  const valueKey = chart.series[0]?.key ?? "value";
  const slices: Array<Record<string, string | number> & {name:string;color:string}> = chart.data.map((row, index) => ({ ...row, name: humanLabel(row[xKey]), color: semanticColor(row[xKey]) ?? chartColors[index % chartColors.length] }));
  const sum = slices.reduce((amount, row) => amount + Number(row[valueKey] ?? 0), 0);
  const centerValue = sum;
  const centerFormat = chart.series[0]?.format === "currency" ? usd.format(centerValue) : chart.series[0]?.format === "percent" ? `${count.format(centerValue)}%` : count.format(centerValue);
  if (!slices.length || sum <= 0) return <EmptyChart message="No distribution data is available for this period." />;
  return <div className="ff-fw-donut-layout">
    <div className="ff-fw-donut" role="img" aria-label={`${chart.title}, totaling ${centerFormat}`}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <defs>{slices.map((slice,index)=><linearGradient key={index} id={`fw-donut-${uid}-${index}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={`color-mix(in srgb, ${slice.color} 75%, var(--ff-backoffice-ink))`} /><stop offset="100%" stopColor={slice.color} /></linearGradient>)}</defs>
          <Pie data={slices} dataKey={valueKey} nameKey="name" innerRadius="58%" outerRadius="82%" cy="48%" paddingAngle={2} stroke="none" isAnimationActive={false}>
            {slices.map((slice, index) => <Cell key={`${slice.name}-${index}`} fill={`url(#fw-donut-${uid}-${index})`} />)}
          </Pie>
          <Pie data={slices} dataKey={valueKey} nameKey="name" innerRadius="82%" outerRadius="87%" cy="48%" stroke="none" isAnimationActive={false}>
            {slices.map((slice, index) => <Cell key={`rim-${slice.name}-${index}`} fill="var(--ff-chart-cylinder-edge, #446d7c)" />)}
          </Pie>
          <Tooltip formatter={(value, name) => [chartValue(Number(value ?? 0),chart.series[0]?.format), humanLabel(name)]} />
        </PieChart>
      </ResponsiveContainer>
      <div className="ff-fw-donut-center"><strong>{centerFormat}</strong><span>Total</span></div>
    </div>
    <ul className="ff-fw-legend" aria-label={`${chart.title} legend`}>
      {slices.map((slice, index) => <li key={`${slice.name}-${index}`}><i style={{ background: slice.color }} /><span>{slice.name}</span><b>{chartValue(Number(slice[valueKey] ?? 0), chart.series[0]?.format)}<small>{sum ? `${(Number(slice[valueKey] ?? 0) / sum * 100).toFixed(1)}%` : "—"}</small></b></li>)}
    </ul>
  </div>;
}

function InsightChart({ chart }: { chart: FinancialChart }) {
  chart = {...chart, series:chart.series.map((entry,index)=>({...entry,color:chartColors[index % chartColors.length]}))};
  const uid = useId().replace(/:/g, "");
  const xKey = chart.xKey ?? "period";
  const populated = chart.data.length > 0 && chart.data.some(row => chart.series.some(item => Number(row[item.key] ?? 0) !== 0));
  const formatter = (value: number, key: string) => {
    const format = chart.series.find(item => item.key === key)?.format;
    return format === "currency" ? compactUsd.format(value) : format === "percent" ? `${count.format(value)}%` : count.format(value);
  };
  return <article className="ff-fw-chart">
    <div className="ff-fw-chart-heading"><h3>{chart.title}</h3><p>{chart.kind === "donut" ? "Share of the full authorized dataset" : "Full-dataset financial activity"}</p></div>
    {!populated ? <EmptyChart message="No recorded activity is available for this chart." /> : chart.kind === "donut" ? <DonutChart chart={chart} /> :
      <div className="ff-fw-plot" role="img" aria-label={chart.title}>
        <ResponsiveContainer width="100%" height="100%">
          {chart.kind === "area" ? <AreaChart data={chart.data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
            <defs>{chart.series.map((entry, index) => <linearGradient key={entry.key} id={`fw-area-${uid}-${index}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={entry.color ?? chartColors[index % chartColors.length]} stopOpacity=".3" /><stop offset="100%" stopColor={entry.color ?? chartColors[index % chartColors.length]} stopOpacity=".025" /></linearGradient>)}</defs>
            <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" strokeOpacity=".22" /><XAxis dataKey={xKey} tickFormatter={value=>humanLabel(value).replace(/, \d{4}$/,"")} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} /><YAxis tickFormatter={value => formatter(Number(value), chart.series[0]?.key ?? "")} tickLine={false} axisLine={false} width={54} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip content={<ChartTooltip series={chart.series} />} />
            {chart.series.map((entry, index) => <Area key={entry.key} type="monotone" dataKey={entry.key} name={entry.label} stroke={entry.color ?? chartColors[index % chartColors.length]} strokeWidth={2.2} fill={`url(#fw-area-${uid}-${index})`} isAnimationActive={false} />)}
          </AreaChart> : <BarChart data={chart.data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
          <defs>{chart.series.map((entry,index)=><linearGradient key={entry.key} id={`fw-stack-${uid}-${index}`} x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stopColor={entry.color} stopOpacity=".65"/><stop offset="48%" stopColor={entry.color}/><stop offset="54%" stopColor={`color-mix(in srgb, ${entry.color} 75%, var(--ff-backoffice-ink))`}/><stop offset="100%" stopColor={entry.color}/></linearGradient>)}</defs>
          <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" strokeOpacity=".22" /><XAxis dataKey={xKey} tickFormatter={value=>humanLabel(value).replace(/, \d{4}$/,"")} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} /><YAxis tickFormatter={value => formatter(Number(value), chart.series[0]?.key ?? "")} tickLine={false} axisLine={false} width={54} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip content={<ChartTooltip series={chart.series} />} />
            {chart.series.map((entry, index) => <Bar key={entry.key} dataKey={entry.key} name={entry.label} stackId={chart.kind === "stacked" ? "financial" : undefined} shape={chart.kind === "cylinder" ? <CylinderBar fill={entry.color} /> : undefined} fill={chart.kind==="stacked" ? `url(#fw-stack-${uid}-${index})` : entry.color} radius={chart.kind === "stacked" ? [0, 0, 0, 0] : [5, 5, 0, 0]} maxBarSize={chart.kind === "cylinder" ? 28 : 34} isAnimationActive={false} />)}
          </BarChart>}
        </ResponsiveContainer>
      </div>}
    {chart.kind === "donut" ? null : <div className="ff-fw-chart-legend">{chart.series.map((entry, index) => <span key={entry.key}><i style={{ background: entry.color ?? chartColors[index % chartColors.length] }} />{entry.label}</span>)}</div>}
  </article>;
}

async function loadOverview(entity: "payouts" | "sheets", signal?: AbortSignal): Promise<FinancialData> {
  const response = await fetch(`/api/${entity}/stats?insights=1`, { credentials: "include", signal });
  if (!response.ok) throw new Error(`Unable to load ${entity} financial overview (${response.status})`);
  return response.json();
}

const FinancialChartView = memo(InsightChart);
export function useFinancialOverview(entity: "payouts" | "sheets", enabled = true) {
  const client = useQueryClient();
  useEffect(() => {
    const aliases: Record<string, string[]> = {
      payouts: ["/api/payouts"],
      sheets: ["/api/invoices/funding/queue", "/api/invoices"],
    };
    return client.getQueryCache().subscribe(event => {
      if (event.type !== "updated" || event.action.type !== "invalidate") return;
      const root = event.query.queryKey[0];
      const prefixes = [`/api/${entity}`, ...(aliases[entity] ?? [])];
      if (typeof root === "string" && prefixes.some(prefix => root === prefix || root.startsWith(`${prefix}/`) || root.startsWith(`${prefix}?`))) {
        void client.invalidateQueries({ queryKey: ["page-insights", entity, null, null, null] });
      }
    });
  }, [client, entity]);
  return useQuery<FinancialData>({
    queryKey: ["page-insights", entity, null, null, null],
    queryFn: ({ signal }) => loadOverview(entity, signal),
    enabled,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    gcTime: 60_000,
    retry: 1,
  });
}

export function FinancialWorkspaceOverview({
  entity, title, data, loading = false, error, retry, onRetry, compact = false,
  collapsible = false, defaultOpen = true, afterKpis, toolbar, subtitle,
}: Props) {
  const [opened, setOpened] = useState(defaultOpen);
  const retryAction = retry ?? onRetry;
  const metrics = data?.extraMetrics ?? (data ? [
    { label: "Total", value: data.total, format: "number" as const },
    { label: data.openLabel ?? "Open", value: data.open, format: "number" as const },
    { label: data.keyMetric.label, value: data.keyMetric.value, format: data.keyMetric.format },
  ] : []);
  const charts = error ? [] : data?.charts ?? [];
  return <section className={`ff-financial-workspace${compact ? " is-compact" : ""}`} aria-label={`${title} financial overview`} aria-busy={loading} data-financial-entity={entity}>
    <header className="ff-fw-header">
      <div><p className="ff-fw-eyebrow">Financial overview</p><h1>{title}</h1>{subtitle && <p className="ff-fw-subtitle">{subtitle}</p>}</div>
      {toolbar && <div className="ff-fw-toolbar">{toolbar}</div>}
    </header>
    {loading ? <div className="ff-fw-kpis" data-count={entity==="expenses"?5:entity==="payouts"?8:4} aria-label="Loading financial metrics">{Array.from({length:entity==="expenses"?5:entity==="payouts"?8:4},(_,item) => <div key={item} className="ff-fw-kpi-skeleton" />)}</div>
      : error ? <div className="ff-fw-error" role="alert"><AlertCircle size={17} /><span>Financial overview is unavailable.</span>{retryAction && <button type="button" onClick={retryAction}><RotateCcw size={14} /> Retry</button>}</div>
      : data ? <div className="ff-fw-kpis" data-count={metrics.length}>{metrics.map((metric, index) => <article key={`${metric.label}-${index}`} className="ff-fw-kpi"><span>{metric.label}</span><strong style={{color:semanticColor(metric.label)}}>{metricText(Number(metric.value), metric.format)}</strong></article>)}</div>
      : <div className="ff-fw-error" role="status">Financial overview data is not available yet.</div>}
    {afterKpis}
    {collapsible ? <details className="ff-fw-analytics" open={opened} onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary><span><strong>Funding analytics</strong><small>Full-queue activity and distribution</small></span><ChevronDown size={17} aria-hidden="true" /></summary>
      {opened && <div className="ff-fw-charts">{charts.length ? charts.map((chart, index) => <FinancialChartView key={`${chart.title}-${index}`} chart={chart} />) : <EmptyChart message={data ? "No financial analytics are available for this view yet." : "Analytics are unavailable until the overview loads."} />}</div>}
    </details> : <div className="ff-fw-charts">{charts.length ? charts.map((chart, index) => <FinancialChartView key={`${chart.title}-${index}`} chart={chart} />) : data && !loading && !error ? <EmptyChart message="No financial analytics are available for this view yet." /> : null}</div>}
    {data && !error && <p className="ff-fw-source">{entity==="expenses" ? `${data.total} matching authorized records · totals and charts include every matching page.` : entity==="payouts" ? `${data.total} authorized payment records · cash uses dated net advances and reserve releases; fees use dated paid advances. Undated or planned payments are not cash activity.` : "Full authorized portfolio · queue filters apply to records below. Funding volume uses invoice face amounts and Denver funding dates."}</p>}
  </section>;
}
