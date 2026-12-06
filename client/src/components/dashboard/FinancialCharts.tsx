import { useId, useMemo } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CircleDollarSign } from "lucide-react";
import type { DashboardFinancialAnalytics } from "@shared/dashboard-analytics";
import { NeuBadge, NeuCard } from "@/styles/neu";
import { CylinderBar, type FinancialDashboardData } from "./FinancialOverview";
import { CapitalUtilization, FundingCashFlow, PeriodComparison, PortfolioDistribution, ReceivablesAging } from "./FinancialAnalyticsCharts";
import "./financial-charts.css";

const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compactCurrency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const utcDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
function readableUtcDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : utcDate.format(date);
}
function shortMonth(value: string) {
  const [year, month] = value.split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
}

function FullCurrencyTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return <div className="ff-fin-tooltip"><strong>{label}</strong>{payload.map((item, index) => <div key={`${item.name}-${index}`}><i style={{ background: item.color }} />{item.name}: <b>{currency.format(Number(item.value ?? 0))}</b></div>)}</div>;
}

export default function FinancialCharts({ months, analytics }: { months: FinancialDashboardData["months"]; analytics?: DashboardFinancialAnalytics }) {
  const gradientId = useId().replace(/:/g, "");
  const plotData = useMemo(() => months.map(point => ({ ...point, label: shortMonth(point.month) })), [months]);
  const hasValues = plotData.length > 0;
  const hasVolume = plotData.some(point => point.invoiced !== 0 || point.collected !== 0) ||
    (analytics?.collections.applicationCount ?? 0) > 0;
  const monthTotals = useMemo(() => plotData.reduce(
    (sum, point) => ({ invoiced: sum.invoiced + point.invoiced, collected: sum.collected + point.collected }),
    { invoiced: 0, collected: 0 },
  ), [plotData]);
  const hasCashRecords = analytics ? analytics.collections.applicationCount > 0 || monthTotals.collected > 0 : monthTotals.collected > 0;
  const collectionCount = analytics?.collections.applicationCount;
  const comparison = analytics?.comparison;
  const periodStart = analytics?.period.start;
  const periodEnd = analytics?.period.end;

  return (
    <section className="ff-financial-overview mt-6" aria-labelledby="financial-overview-heading" data-testid="financial-overview">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <p className="ff-neu-eyebrow">Capital in motion</p>
          <h2 id="financial-overview-heading" className="ff-neu-section-title">Financial Overview</h2>
        </div>
        <div className="flex items-center gap-2">
          {periodStart && periodEnd && <span className="ff-fin-period-label">UTC period {readableUtcDate(periodStart)} — {readableUtcDate(periodEnd)} · includes current partial month</span>}
          {hasValues && <NeuBadge tone="accent" className="hidden sm:inline-flex">{plotData.length} months</NeuBadge>}
        </div>
      </div>
      <div className="ff-fin-overview-summary">
        <div className="ff-fin-total-strip" aria-label="Period totals">
          {analytics ? <>
            <div className="ff-fin-total-cell"><span>Invoiced · period total</span><strong>{currency.format(analytics.totals.invoiced)}</strong><small>Through {periodEnd ? readableUtcDate(periodEnd) : "—"} UTC · current month is partial</small></div>
            <div className="ff-fin-total-cell"><span>Collected · period total</span><strong>{currency.format(analytics.totals.collected)}</strong><small>{numberText(collectionCount ?? 0)} applied payment lines</small></div>
            <div className="ff-fin-total-cell"><span>Confirmed PAID net advances</span><strong>{currency.format(analytics.totals.confirmedAdvances)}</strong><small>Cash-flow basis</small></div>
          </> : <div className="ff-fin-total-cell ff-fin-no-analytics" role="status"><span>Analytics unavailable</span><strong>—</strong><small>Totals are not estimated from invoice status.</small></div>}
        </div>
        <PeriodComparison analytics={analytics} />
      </div>
      {analytics?.collections.legacyClosedWithoutCashCount ? <p className="ff-fin-legacy-note">{numberText(analytics.collections.legacyClosedWithoutCashCount)} legacy closed invoices have no cash-applied line; they are excluded from collection values.</p> : null}

      <div className="ff-fin-grid">
        <NeuCard pressed className="ff-neu-chart-card ff-fin-card ff-fin-collections">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div><p className="ff-neu-card-kicker">Monthly Collections</p><p className="ff-neu-chart-caption">Collected value by payment month</p></div>
            <span className="ff-neu-chart-mark"><CircleDollarSign aria-hidden="true" /></span>
          </div>
          {analytics && !hasCashRecords ? (
            <div className="ff-fin-no-cash" role="status"><span className="ff-fin-no-cash-mark" aria-hidden="true">—</span><div><strong>No applied payment lines in this period</strong><p>{analytics.collections.note}</p><small>Applied payment lines: {numberText(analytics.collections.applicationCount)}</small></div></div>
          ) : hasValues ? (
            <div className="ff-fin-monthly-chart" role="img" aria-label="Monthly collected amounts shown as dimensional cylindrical bars">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart accessibilityLayer data={plotData} margin={{ top: 15, right: 5, left: 0, bottom: 1 }}>
                  <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} dy={6} />
                  <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
                  <Tooltip content={<FullCurrencyTooltip />} />
                  <Bar dataKey="collected" name="Collected" shape={<CylinderBar />} maxBarSize={32} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="ff-fin-chart-empty" role="status">{analytics ? "No monthly collection history to display." : "Monthly collection analytics are unavailable."}</p>}
          {hasCashRecords && analytics && <p className="ff-fin-chart-footnote">{numberText(collectionCount ?? 0)} applied payment lines · {analytics.collections.note}</p>}
        </NeuCard>

        <NeuCard pressed className="ff-neu-chart-card ff-fin-card ff-fin-invoiced">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div><p className="ff-neu-card-kicker">Invoiced vs Collected</p><p className="ff-neu-chart-caption">Monthly activity · invoice date vs payment date</p></div>
            <div className="ff-fin-legend-inline"><span><i className="ff-neu-legend-dot invoiced" />Invoiced</span><span><i className="ff-neu-legend-dot collected" />Collected</span></div>
          </div>
          {hasVolume ? <div className="ff-fin-area-chart" role="img" aria-label="Layered monthly invoiced and collected amounts, not matched invoice cohorts">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart accessibilityLayer data={plotData} margin={{ top: 8, right: 6, left: 0, bottom: 1 }}>
                <defs>
                  <linearGradient id={`invoiced-fill-${gradientId}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-chart-cylinder-top, #a5cbd5)" stopOpacity=".38" /><stop offset="100%" stopColor="var(--ff-chart-cylinder-top, #a5cbd5)" stopOpacity=".025" /></linearGradient>
                  <linearGradient id={`collected-fill-${gradientId}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".42" /><stop offset="100%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".025" /></linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} dy={6} />
                <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
                <Tooltip content={<FullCurrencyTooltip />} />
                <Area type="monotone" dataKey="invoiced" name="Invoiced" stroke="var(--ff-chart-cylinder-top, #a5cbd5)" strokeWidth={2} fill={`url(#invoiced-fill-${gradientId})`} isAnimationActive={false} />
                <Area type="monotone" dataKey="collected" name="Collected" stroke="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" strokeWidth={2.2} fill={`url(#collected-fill-${gradientId})`} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div> : <p className="ff-fin-chart-empty" role="status">Monthly financial history is unavailable.</p>}
          <p className="ff-fin-chart-footnote">Separate invoice-date and payment-date activity; not an outstanding balance or collection rate.</p>
        </NeuCard>

        <PortfolioDistribution analytics={analytics} />
        <ReceivablesAging analytics={analytics} />
        <FundingCashFlow analytics={analytics} />
        <CapitalUtilization analytics={analytics} />
      </div>
      {comparison && <span className="sr-only">Last complete month {shortMonth(comparison.currentMonth)} is compared with prior complete month {shortMonth(comparison.previousMonth)}.</span>}
    </section>
  );
}

function numberText(value: number) {
  return new Intl.NumberFormat().format(value);
}
