import { useId } from "react";
import {
  Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { DashboardFinancialAnalytics } from "@shared/dashboard-analytics";
import { NeuCard } from "@/styles/neu";

const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat();

function unavailable(message: string) {
  return <div className="ff-fin-empty" role="status"><span className="ff-fin-empty-mark" aria-hidden="true">—</span><p>{message}</p></div>;
}

function CardHeading({ title, caption }: { title: string; caption: string }) {
  return <div className="ff-fin-card-heading"><div><h3 className="ff-neu-card-kicker">{title}</h3><p className="ff-neu-chart-caption">{caption}</p></div></div>;
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return <div className="ff-fin-tooltip"><strong>{label}</strong>{payload.map((item, index) => <div key={`${item.name}-${index}`}><i style={{ background: item.color }} />{item.name}: <b>{usd.format(Number(item.value ?? 0))}</b></div>)}</div>;
}

function PortfolioTooltip({ active, payload }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string; payload?: { percent?: number; count?: number } }> }) {
  if (!active || !payload?.length) return null;
  return <div className="ff-fin-tooltip">
    {payload.map((item, index) => <div key={`${item.name}-${index}`}>
      <i style={{ background: item.color }} />
      <span>{item.name}<small>{number.format(item.payload?.count ?? 0)} invoices</small></span>
      <b>{usd.format(Number(item.value ?? 0))}<small>{typeof item.payload?.percent === "number" ? `${item.payload.percent.toFixed(1)}%` : "Share unavailable"}</small></b>
    </div>)}
  </div>;
}

function percent(value: number | null) {
  return value === null || !Number.isFinite(value) ? "Unavailable" : `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function monthLabel(value: string) {
  const [year, month] = value.split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
}

export function PortfolioDistribution({ analytics }: { analytics?: DashboardFinancialAnalytics }) {
  const uid = useId().replace(/:/g, "");
  const segments = analytics?.portfolio.segments ?? [];
  const total = analytics?.portfolio.total ?? 0;
  const colors = ["var(--ff-user-accent-chart, var(--ff-backoffice-cyan))", "var(--ff-chart-cylinder-top, #9bcbd4)", "var(--ff-backoffice-muted, #8caab8)", "var(--ff-chart-legend, #d7e5e9)", "var(--ff-chart-cylinder-edge, #497a8d)"];
  return <NeuCard pressed className="ff-neu-chart-card ff-fin-card">
    <CardHeading title="Portfolio Distribution" caption="Funded open receivable face balance · by load type" />
    {!analytics ? unavailable("Portfolio data is unavailable for this period.") : total <= 0 || segments.length === 0 ? unavailable("No funded open receivables are available to distribute.") : <>
      <div className="ff-fin-portfolio-layout">
        <div className="ff-fin-donut-wrap" role="img" aria-label={`Portfolio distribution totaling ${usd.format(total)} across ${number.format(analytics.portfolio.invoiceCount)} open invoices`}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <defs><linearGradient id={`portfolio-depth-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" /><stop offset="100%" stopColor="var(--ff-chart-cylinder-edge, #37687b)" /></linearGradient></defs>
              <Pie data={segments} dataKey="amount" nameKey="label" innerRadius="57%" outerRadius="82%" cy="46%" paddingAngle={2} stroke="none" isAnimationActive={false}>
                {segments.map((segment, index) => <Cell key={segment.key} fill={index === 0 ? `url(#portfolio-depth-${uid})` : colors[index % colors.length]} />)}
              </Pie>
              <Pie data={segments} dataKey="amount" nameKey="label" innerRadius="82%" outerRadius="87%" cy="46%" startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false}>
                {segments.map(segment => <Cell key={`rim-${segment.key}`} fill="var(--ff-chart-cylinder-edge, #416c7b)" />)}
              </Pie>
              <Tooltip content={<PortfolioTooltip />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="ff-fin-donut-total"><strong>{usd.format(total)}</strong><span>{number.format(analytics.portfolio.invoiceCount)} open invoices</span></div>
        </div>
        <ul className="ff-fin-legend" aria-label="Portfolio shares">
          {segments.map((segment, index) => <li key={segment.key}>
            <span className="ff-fin-swatch" style={{ background: colors[index % colors.length] }} />
            <span className="ff-fin-legend-label">{segment.label}<small>{number.format(segment.count)} invoices</small></span>
            <span className="ff-fin-legend-value">{usd.format(segment.amount)}<small>{segment.percent.toFixed(1)}%</small></span>
          </li>)}
        </ul>
      </div>
      <p className="ff-fin-footnote">Shares are calculated against funded open receivable face balance.</p>
    </>}
  </NeuCard>;
}

export function ReceivablesAging({ analytics }: { analytics?: DashboardFinancialAnalytics }) {
  const buckets = analytics?.aging.buckets ?? [];
  const max = Math.max(...buckets.map(item => item.amount), 0);
  return <NeuCard pressed className="ff-neu-chart-card ff-fin-card">
    <CardHeading title="Accounts Receivable Aging" caption="Funded open AR · funding-day buckets · Denver time" />
    {!analytics ? unavailable("Aging data is unavailable for this period.") : buckets.length === 0 || analytics.aging.total <= 0 ? unavailable("No funded open receivables are in the aging view.") : <>
      <div className="ff-fin-aging-total"><strong>{usd.format(analytics.aging.total)}</strong><span>{analytics.aging.buckets.reduce((sum, item) => sum + item.count, 0)} open invoices</span></div>
      <div className="ff-fin-aging-list" role="list" aria-label="Receivables by funding age">
        {buckets.map(bucket => <div className="ff-fin-aging-row" key={bucket.key} role="listitem" aria-label={`${bucket.label}: ${usd.format(bucket.amount)}, ${bucket.percent.toFixed(1)} percent, ${bucket.count} invoices`}>
          <div className="ff-fin-aging-meta"><span>{bucket.label} <small>· {number.format(bucket.count)} invoices</small></span><span>{usd.format(bucket.amount)} <b>{bucket.percent.toFixed(1)}%</b></span></div>
          <div className="ff-fin-aging-track" title={`${bucket.label}: ${usd.format(bucket.amount)}, ${bucket.percent.toFixed(1)}% of open funded AR`}><span style={{ width: `${max > 0 ? bucket.amount / max * 100 : 0}%` }} /></div>
        </div>)}
      </div>
      <p className="ff-fin-footnote">{analytics.aging.basis} Excludes charged, closed, and written-off receivables.</p>
    </>}
  </NeuCard>;
}

export function FundingCashFlow({ analytics }: { analytics?: DashboardFinancialAnalytics }) {
  const uid = useId().replace(/:/g, "");
  const data = analytics?.cashFlow ?? [];
  const chartData = data.map(row => ({ ...row, label: monthLabel(row.month) }));
  const hasCashMovement = chartData.some(row => row.collected !== 0 || row.confirmedAdvances !== 0) ||
    (analytics?.collections.applicationCount ?? 0) > 0;
  return <NeuCard pressed className="ff-neu-chart-card ff-fin-card">
    <CardHeading title="Funding & Cash Flow" caption="Applied collections less confirmed PAID net advances" />
    <div className="ff-fin-legend-inline" aria-label="Cash flow series">
      <span><i className="ff-fin-swatch" style={{ background: "var(--ff-user-accent-chart)" }} />Applied cash</span>
      <span><i className="ff-fin-swatch" style={{ background: "var(--ff-chart-cylinder-top)" }} />Paid advances</span>
      <span><i className="ff-fin-swatch" style={{ background: "var(--ff-backoffice-ink)" }} />Net</span>
    </div>
    {!analytics ? unavailable("Cash flow data is unavailable for this period.") : !hasCashMovement ? unavailable("No recorded cash collections or confirmed paid net advances in this period.") : <>
      <div className="ff-fin-cash-summary">
        <div><span>Net receivable cash flow</span><strong>{usd.format(analytics.totals.netReceivableCashFlow)}</strong></div>
        <div><span>Applied collections</span><strong>{usd.format(analytics.totals.collected)}</strong></div>
        <div><span>Confirmed PAID net advances</span><strong>{usd.format(analytics.totals.confirmedAdvances)}</strong></div>
      </div>
      <div className="ff-fin-cash-chart" role="img" aria-label="Monthly applied collections and confirmed paid net advances with net receivable cash flow">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart accessibilityLayer data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={`cash-collected-area-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".42" /><stop offset="100%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".02" /></linearGradient>
              <linearGradient id={`cash-advance-area-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-chart-cylinder-top, #a4c7d2)" stopOpacity=".35" /><stop offset="100%" stopColor="var(--ff-chart-cylinder-top, #a4c7d2)" stopOpacity=".02" /></linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
            <YAxis tickFormatter={value => compactUsd.format(Number(value))} tickLine={false} axisLine={false} width={54} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip content={<ChartTooltip />} />
            <ReferenceLine y={0} stroke="var(--ff-chart-grid)" />
            <Area type="monotone" dataKey="collected" name="Applied collections" stroke="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" fill={`url(#cash-collected-area-${uid})`} strokeWidth={2} isAnimationActive={false} />
            <Area type="monotone" dataKey="confirmedAdvances" name="Confirmed PAID net advances" stroke="var(--ff-chart-cylinder-top, #a4c7d2)" fill={`url(#cash-advance-area-${uid})`} strokeWidth={1.6} isAnimationActive={false} />
            <Area type="monotone" dataKey="net" name="Net receivable cash flow" stroke="var(--ff-backoffice-ink)" fill="none" strokeWidth={1.5} strokeDasharray="4 4" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="ff-fin-footnote">This is receivable cash activity, not a firm treasury balance.</p>
    </>}
  </NeuCard>;
}

export function CapitalUtilization({ analytics }: { analytics?: DashboardFinancialAnalytics }) {
  const uid = useId().replace(/:/g, "");
  const capital = analytics?.capital;
  const ready = Boolean(
    capital &&
    capital.capacity !== null &&
    capital.capacity > 0 &&
    Number.isFinite(capital.capacity) &&
    capital.deployed !== null &&
    capital.deployed >= 0 &&
    Number.isFinite(capital.deployed) &&
    capital.utilizationPercent !== null &&
    Number.isFinite(capital.utilizationPercent) &&
    Math.abs(capital.utilizationPercent - capital.deployed / capital.capacity * 100) < .0001,
  );
  const pct = ready ? capital!.utilizationPercent! : 0;
  const arcPercent = Math.max(0, Math.min(100, pct));
  const circumference = 2 * Math.PI * 66;
  return <NeuCard pressed className="ff-neu-chart-card ff-fin-card">
    <CardHeading title="Capital Utilization" caption="Verified firm funding capacity" />
    {!analytics ? unavailable("Capital utilization is unavailable.") : !ready ? <>
      <div className="ff-fin-gauge-layout">
        <div className="ff-fin-gauge" role="img" aria-label="Capital utilization unavailable because capacity is unverified, zero, or missing">
          <svg viewBox="0 0 160 160" aria-hidden="true">
            <circle className="ff-fin-gauge-track" cx="80" cy="80" r="66" />
          </svg><div><strong>—</strong><span>unavailable</span></div>
        </div>
        <div className="ff-fin-gauge-copy"><b>Utilization unavailable</b><p>{capital!.note}</p><p>A zero, missing, or unverified capacity denominator is not converted to 0%.</p></div>
      </div>
      <p className="ff-fin-footnote">No broker/carrier limits, receivables, or assumed capital are used as a substitute.</p>
    </> : <>
      <div className="ff-fin-gauge-layout">
        <div className="ff-fin-gauge" role="img" aria-label={`Capital utilization ${pct.toFixed(1)} percent, ${usd.format(capital!.deployed!)} deployed of ${usd.format(capital!.capacity!)}`}>
          <svg viewBox="0 0 160 160" aria-hidden="true">
            <defs><linearGradient id={`capital-gauge-gradient-${uid}`} x1="0" x2="1"><stop offset="0%" stopColor="var(--ff-chart-cylinder-edge, #416c7b)" /><stop offset="100%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" /></linearGradient></defs>
            <circle className="ff-fin-gauge-track" cx="80" cy="80" r="66" />
            <circle className="ff-fin-gauge-value" cx="80" cy="80" r="66" stroke={`url(#capital-gauge-gradient-${uid})`} strokeDasharray={`${circumference * arcPercent / 100} ${circumference}`} />
          </svg><div><strong>{pct.toFixed(1)}%</strong><span>utilized</span></div>
        </div>
        <div className="ff-fin-gauge-copy"><div><span>Deployed</span><b>{usd.format(capital!.deployed!)}</b></div><div><span>Capacity</span><b>{usd.format(capital!.capacity!)}</b></div><p>{capital!.note}</p></div>
      </div>
    </>}
  </NeuCard>;
}

export function PeriodComparison({ analytics }: { analytics?: DashboardFinancialAnalytics }) {
  if (!analytics) return <div className="ff-fin-period-unavailable">Period comparison unavailable.</div>;
  const comparison = analytics.comparison;
  return <div className="ff-fin-comparison" aria-label="Last complete month compared with prior complete month">
    <div className="ff-fin-comparison-heading"><span>Last complete month vs prior complete month</span><small>{monthLabel(comparison.currentMonth)} vs {monthLabel(comparison.previousMonth)}</small></div>
    <div className="ff-fin-comparison-items">
      <div><span>Collected</span><b>{usd.format(comparison.currentCollected)}</b><small>prior {usd.format(comparison.previousCollected)} <em>{percent(comparison.collectedChangePercent)}</em></small></div>
      <div><span>Invoiced</span><b>{usd.format(comparison.currentInvoiced)}</b><small>prior {usd.format(comparison.previousInvoiced)} <em>{percent(comparison.invoicedChangePercent)}</em></small></div>
    </div>
  </div>;
}
