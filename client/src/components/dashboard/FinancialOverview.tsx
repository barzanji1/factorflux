import { useId, useMemo, useSyncExternalStore, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, CircleDollarSign, ClipboardCheck, Clock3, RotateCcw, TrendingUp, WalletCards } from "lucide-react";
import { NeuBadge, NeuButton, NeuCard, NeuStatCard } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { KpiCarousel } from "./KpiCarousel";
import { DashboardOverviewSkeleton } from "@/components/loading/DashboardOverviewSkeleton";
import type { DashboardFinancial } from "@shared/agent-dashboard";

export type FinancialDashboardData = DashboardFinancial;

type Props = {
  data?: FinancialDashboardData;
  isLoading: boolean;
  error?: unknown;
  onRetry: () => void;
  agentName: string;
  children?: ReactNode;
};

type WorkShortcutsProps = {
  followupCount?: number;
  onViewFollowups: () => void;
  pendingActions?: number;
  onViewActions: () => void;
};

const currency = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const compactCurrency = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
const reducedMotionQuery = "(prefers-reduced-motion: reduce)";
function subscribeToMotionPreference(onChange: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
function getMotionPreference() {
  return window.matchMedia(reducedMotionQuery).matches;
}
function useReducedMotionPreference() {
  return useSyncExternalStore(subscribeToMotionPreference, getMotionPreference, () => true);
}

function shortMonth(value: string) {
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
}

export function CylinderBar(props: { x?: number; y?: number; width?: number; height?: number; fill?: string; value?: number }) {
  const gradientId = `collections-cylinder-${useId().replace(/:/g, "")}`;
  const { x = 0, y = 0, width = 0, height = 0 } = props;
  if (height <= 0 || width <= 0 || (props.value !== undefined && props.value <= 0)) return null;
  const radius = Math.min(width / 2, 8);
  return (
    <g aria-hidden="true">
      <defs>
        <linearGradient id={`${gradientId}-body`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="#168a91" />
          <stop offset="42%" stopColor="#4fd1c5" />
          <stop offset="75%" stopColor="#27aab8" />
          <stop offset="100%" stopColor="#147d86" />
        </linearGradient>
        <linearGradient id={`${gradientId}-cap`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#79e0d4" />
          <stop offset="100%" stopColor="#2cb8b5" />
        </linearGradient>
      </defs>
      <rect x={x} y={y + radius} width={width} height={Math.max(0, height - radius)} fill={`url(#${gradientId}-body)`} />
      <ellipse cx={x + width / 2} cy={y + radius} rx={width / 2} ry={radius} fill={`url(#${gradientId}-cap)`} />
      <ellipse cx={x + width / 2} cy={y + height} rx={width / 2} ry={Math.max(1, radius * 0.52)} fill="#167f86" opacity="0.38" />
    </g>
  );
}

function FinancialCharts({ months }: { months: FinancialDashboardData["months"] }) {
  const reducedMotion = useReducedMotionPreference();
  const chartId = `financial-chart-${useId().replace(/:/g, "")}`;
  const plotData = useMemo(() => months.map(point => ({ ...point, label: shortMonth(point.month) })), [months]);
  const hasValues = plotData.length > 0;
  const totals = useMemo(() => plotData.reduce(
    (sum, point) => ({ invoiced: sum.invoiced + point.invoiced, collected: sum.collected + point.collected }),
    { invoiced: 0, collected: 0 },
  ), [plotData]);
  const activityTotal = totals.invoiced + totals.collected;
  const activityMixAvailable = hasValues && activityTotal > 0;
  return (
    <section className="mt-7" aria-labelledby="financial-overview-heading" data-testid="financial-overview">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <p className="ff-neu-eyebrow">Capital in motion</p>
          <h2 id="financial-overview-heading" className="ff-neu-section-title">Financial Overview</h2>
        </div>
        {hasValues && <NeuBadge tone="accent" className="hidden sm:inline-flex">{plotData.length} months</NeuBadge>}
      </div>
      <div className="grid gap-5 xl:grid-cols-[.95fr_1.2fr]">
        <NeuCard pressed className="ff-neu-chart-card">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div><p className="ff-neu-card-kicker">Monthly Collections</p><p className="ff-neu-chart-caption">Collected invoice value</p></div>
            <span className="ff-neu-chart-mark"><CircleDollarSign aria-hidden="true" /></span>
          </div>
          {hasValues ? (
            <div className="h-[250px] w-full" role="img" aria-label="Monthly collected amounts shown as a bar chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={plotData} margin={{ top: 18, right: 4, left: 0, bottom: 2 }}>
                  <CartesianGrid vertical={false} stroke="#8c9995" strokeOpacity={0.18} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "#888", fontSize: 11 }} dy={8} />
                  <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={54} tick={{ fill: "#888", fontSize: 10 }} />
                  <Tooltip
                    cursor={{ fill: "#27aab8", opacity: 0.08 }}
                    formatter={value => [currency.format(Number(value)), "Collected"]}
                    labelStyle={{ color: "var(--ff-chart-ink)", fontWeight: 700 }}
                    contentStyle={{ border: "1px solid var(--ff-chart-border)", borderRadius: 10, background: "var(--ff-chart-tooltip)", color: "var(--ff-chart-ink)", boxShadow: "0 12px 28px rgba(2, 12, 27, .28)" }}
                  />
                  <Bar dataKey="collected" shape={<CylinderBar />} maxBarSize={34} isAnimationActive={!reducedMotion} animationDuration={650} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="ff-neu-chart-empty">No monthly collections to display yet.</p>}
        </NeuCard>
        <NeuCard pressed className="ff-neu-chart-card">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <p className="ff-neu-card-kicker">Invoiced vs collected activity</p>
              <p className="ff-neu-chart-caption">Separate invoice-date and payment-date volumes · not outstanding or collection rate</p>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-semibold text-[#8495a9]">
                <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot invoiced" />Invoiced activity</span>
                <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot activity-collected" />Collected activity</span>
              </div>
            </div>
            <span className="ff-neu-chart-mark"><TrendingUp aria-hidden="true" /></span>
          </div>
          {activityMixAvailable ? (
            <div className="relative h-[250px] w-full" role="img" aria-label={`Dated activity volume comparison. Invoiced ${currency.format(totals.invoiced)}; collected ${currency.format(totals.collected)}; combined activity denominator ${currency.format(activityTotal)}. These are not matched invoice cohorts.`}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { name: "Invoiced activity (invoice date)", value: totals.invoiced },
                      { name: "Collected activity (payment date)", value: totals.collected },
                    ]}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="69%"
                    outerRadius="88%"
                    paddingAngle={2}
                    stroke="none"
                    isAnimationActive={!reducedMotion}
                    animationDuration={650}
                  >
                    <Cell fill="#42c7c1" />
                    <Cell fill="#766c9d" />
                  </Pie>
                  <Tooltip
                    formatter={(value, name) => [currency.format(Number(value)), name]}
                    contentStyle={{ border: "1px solid var(--ff-chart-border)", borderRadius: 10, background: "var(--ff-chart-tooltip)", color: "var(--ff-chart-ink)", boxShadow: "0 12px 28px rgba(2, 12, 27, .28)" }}
                    itemStyle={{ color: "var(--ff-chart-ink)" }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="ff-neu-donut-center" aria-hidden="true">
                <strong>{compactCurrency.format(activityTotal)}</strong>
                <span>combined activity</span>
              </div>
            </div>
          ) : (
            <p className="ff-neu-chart-empty">No monthly activity volumes are available to compare.</p>
          )}
          {activityMixAvailable && <p className="ff-neu-chart-caption ff-neu-donut-basis">Invoiced activity {currency.format(totals.invoiced)} + collected activity {currency.format(totals.collected)} = {currency.format(activityTotal)} combined activity</p>}
        </NeuCard>
        <NeuCard pressed className="ff-neu-chart-card">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div><p className="ff-neu-card-kicker">Invoiced vs Collected</p><p className="ff-neu-chart-caption">Monthly volume, side by side</p></div>
            <div className="flex items-center gap-3 pt-1 text-[10px] font-semibold text-[#7b8783]">
              <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot invoiced" />Invoiced</span>
              <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot collected" />Collected</span>
            </div>
          </div>
          {hasValues ? (
            <div className="h-[250px] w-full" role="img" aria-label="Monthly invoiced and collected amounts shown as area lines">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={plotData} margin={{ top: 12, right: 4, left: 0, bottom: 2 }}>
                  <defs>
                    <linearGradient id={`${chartId}-invoiced`} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#9b8be8" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#9b8be8" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id={`${chartId}-collected`} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#4fd1c5" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#4fd1c5" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#8c9995" strokeOpacity={0.18} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "#888", fontSize: 11 }} dy={8} />
                  <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={54} tick={{ fill: "#888", fontSize: 10 }} />
                  <Tooltip
                    formatter={(value, name) => [currency.format(Number(value)), name === "invoiced" ? "Invoiced" : "Collected"]}
                    labelStyle={{ color: "var(--ff-chart-ink)", fontWeight: 700 }}
                    contentStyle={{ border: "1px solid var(--ff-chart-border)", borderRadius: 10, background: "var(--ff-chart-tooltip)", color: "var(--ff-chart-ink)", boxShadow: "0 12px 28px rgba(2, 12, 27, .28)" }}
                  />
                  <Area type="monotone" dataKey="invoiced" stroke="#9b8be8" strokeWidth={2.25} fill={`url(#${chartId}-invoiced)`} isAnimationActive={!reducedMotion} animationDuration={650} />
                  <Area type="monotone" dataKey="collected" stroke="#42c7c1" strokeWidth={2.5} fill={`url(#${chartId}-collected)`} isAnimationActive={!reducedMotion} animationDuration={650} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="ff-neu-chart-empty">No monthly financial history to display yet.</p>}
        </NeuCard>
      </div>
    </section>
  );
}

function FinancialChartsLoading() {
  return <DashboardOverviewSkeleton part="charts" />;
}

const metrics = [
  { key: "readyToFund", label: "Ready to Fund", href: "/sheets", icon: WalletCards, money: true },
  { key: "inReview", label: "In Review", href: "/invoices?status=under_review", icon: ClipboardCheck },
  { key: "openFollowups", label: "Open Follow-ups", href: "/follow-up", icon: RotateCcw },
  { key: "aging60Plus", label: "Aging 60+", href: "/reports?tab=aging", icon: Clock3 },
  { key: "fundedThisWeek", label: "Funded This Week", href: "/invoices?status=funded", icon: TrendingUp, money: true },
] as const;

export function FinancialSummary({ data, isLoading, error, onRetry, agentName, children }: Props) {
  const metricCards = data ? metrics.map(metric => {
    const Icon = metric.icon;
    const value = data.kpis[metric.key];
    const isMoney = "money" in metric && metric.money;
    return (
      {
        key: metric.key,
        href: metric.href,
        label: metric.label,
        content: <NeuStatCard
          label={metric.label}
          value={isMoney ? currency.format(value) : value.toLocaleString()}
          detail={isMoney ? "USD" : "Open work"}
          icon={<Icon aria-hidden="true" className="h-5 w-5" />}
          className="ff-neu-kpi-card"
        />
      }
    );
  }) : null;

  return (
    <>
      <div className="ff-neu-dashboard-intro">
        <div>
          <p className="ff-neu-eyebrow">Trucking Pros Financial · Work Queue</p>
          <p className="ff-neu-dashboard-summary" aria-live="polite">
            {agentName} — {data ? data.kpis.openFollowups.toLocaleString() : "—"} open follow-ups · {data ? currency.format(data.kpis.fundedThisWeek) : "—"} funded this week
          </p>
        </div>
      </div>
      <section aria-label="Financial key performance indicators" className="mt-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="ff-neu-eyebrow">At a glance</span>
            {data && <span className="ff-neu-live-dot" aria-label="Live data" />}
          </div>
        </div>
        {isLoading ? <DashboardOverviewSkeleton part="metrics" /> :
          error ? <NeuNotice severity="block" role="alert" className="flex items-center justify-between gap-3"><span>Financial summary could not be loaded.</span><NeuButton onClick={onRetry} className="!min-h-9 !px-3"><RotateCcw className="h-4 w-4" /> Retry</NeuButton></NeuNotice> :
          data && metricCards ? <KpiCarousel items={metricCards} speedPixelsPerSecond={30} /> : null}
      </section>
      {children}
      {isLoading && <FinancialChartsLoading />}
      {data && <FinancialCharts months={data.months} />}
      {error && !isLoading && <section className="mt-7" role="status"><p className="ff-neu-eyebrow">Financial Overview</p><p className="mt-2 text-sm text-[#8a6558]">Financial charts are unavailable until the summary can be loaded.</p></section>}
    </>
  );
}

export function WorkShortcuts({ followupCount, onViewFollowups, pendingActions, onViewActions }: WorkShortcutsProps) {
  return (
    <section className="mt-7 grid gap-4 sm:grid-cols-2" aria-label="Work shortcuts" data-testid="work-shortcuts">
      <NeuCard className="ff-neu-bottom-card">
        <div className="ff-neu-bottom-icon"><RotateCcw aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <p className="ff-neu-card-kicker">Upcoming Follow-ups</p>
          <p className="ff-neu-bottom-count">{followupCount?.toLocaleString() ?? "—"}</p>
        </div>
        <NeuButton onClick={onViewFollowups} className="ff-neu-link-button">View all <ArrowRight aria-hidden="true" /></NeuButton>
      </NeuCard>
      <NeuCard className="ff-neu-bottom-card">
        <div className="ff-neu-bottom-icon actions"><ClipboardCheck aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <p className="ff-neu-card-kicker">Pending Actions</p>
          <p className="ff-neu-bottom-count">{pendingActions?.toLocaleString() ?? "—"}</p>
        </div>
        <NeuButton onClick={onViewActions} className="ff-neu-link-button">View all <ArrowRight aria-hidden="true" /></NeuButton>
      </NeuCard>
    </section>
  );
}
