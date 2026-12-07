import { memo, useId, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { FactoringAnalytics as FactoringAnalyticsData } from "@shared/factoring-analytics";
import { CylinderBar } from "@/components/dashboard/FinancialOverview";
import { CarrierAgingSnapshot } from "@/components/carriers/carrier-aging-snapshot";
import { NeuCard, NeuButton } from "@/styles/neu";
import { apiRequest } from "@/lib/queryClient";
import "./factoring-analytics.css";

const usd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat();
const statusColors: Record<string, string> = {
  funded: "var(--ff-backoffice-success, #48a787)",
  paid: "var(--ff-backoffice-success, #48a787)",
  settled: "var(--ff-backoffice-success, #48a787)",
  submitted: "var(--ff-backoffice-info, #4a94b5)",
  docs_pending: "var(--ff-backoffice-warning, #d3a94d)",
  under_review: "var(--ff-backoffice-info, #4a94b5)",
  approved: "var(--ff-backoffice-success, #48a787)",
  rejected: "var(--ff-backoffice-danger, #c56a65)",
  charged: "var(--ff-backoffice-danger, #c56a65)",
  held: "var(--ff-backoffice-warning, #d3a94d)",
  collected: "var(--ff-backoffice-success, #48a787)",
};
const agingColors = [
  "#48a787", "#8da65b", "#d3b04d", "#d18a49", "#c56a65",
];
const monthLabel = (value: string) => {
  const [year, month] = value.split("-");
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
};

function Empty({ children }: { children: string }) {
  return <div className="ff-fx-empty" role="status"><span aria-hidden="true">—</span><p>{children}</p></div>;
}

function Heading({ title, detail }: { title: string; detail: string }) {
  return <div className="ff-fx-heading"><h3>{title}</h3><p>{detail}</p></div>;
}

function MoneyTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return <div className="ff-fx-tooltip"><strong>{label}</strong>{payload.map((item, index) =>
    <div key={`${item.name}-${index}`}><i style={{ background: item.color }} />{item.name}: <b>{usd.format(Number(item.value ?? 0))}</b></div>,
  )}</div>;
}

function FactoringAnalytics() {
  const query = useQuery<FactoringAnalyticsData>({
    queryKey: ["/api/factoring/analytics"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/factoring/analytics");
      if (!response.ok) throw new Error("Unable to load factoring analytics");
      return response.json();
    },
    staleTime: 30_000,
  });
  const uid = useId().replace(/:/g, "");
  const data = query.data;
  const months = useMemo(() => data?.months.map(row => ({ ...row, label: monthLabel(row.month) })) ?? [], [data?.months]);
  const aging = data?.aging.buckets ?? [];
  const brokers = data?.brokers ?? [];
  const statusRows = (data?.distribution ?? []).filter(row => row.count > 0);
  const hasFunding = months.some(row => row.fundedVolume !== 0);
  const hasVolume = months.some(row => row.fundedVolume !== 0 || row.collected !== 0);
  const hasFees = Boolean(data?.revenue.available && data.totals.earnedFees !== null && months.some(row => row.earnedFees !== null));
  const hasAging = Boolean(data && data.aging.total > 0 && aging.length);

  if (query.isLoading) return <section className="ff-fx-analytics" aria-label="Factoring financial analytics" aria-busy="true">
    <div className="ff-fx-grid">{Array.from({ length: 6 }, (_, index) => <div className="ff-fx-skeleton" key={index} />)}</div>
  </section>;
  if (query.error || !data) return <section className="ff-fx-analytics" aria-label="Factoring financial analytics">
    <div className="ff-fx-error" role="alert"><div><strong>Financial charts unavailable</strong><p>Verified factoring analytics could not be loaded.</p></div><NeuButton onClick={() => void query.refetch()}>Retry</NeuButton></div>
  </section>;

  return <section className="ff-fx-analytics" aria-labelledby="ff-fx-title">
    <div className="ff-fx-section-head"><div><span>Portfolio intelligence</span><h2 id="ff-fx-title">Factoring Financials</h2></div><small>Authorized portfolio · USD</small></div>
    <div className="ff-fx-grid">
      <NeuCard pressed className="ff-fx-card">
        <Heading title="Monthly Factoring Volume" detail={`${usd.format(data.totals.fundedVolume)} funded face value · six months (UTC)`} />
        {hasFunding ? <div className="ff-fx-chart" role="img" aria-label="Monthly funded factoring volume shown as dimensional cylinders">
          <ResponsiveContainer width="100%" height="100%"><BarChart accessibilityLayer data={months} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
            <YAxis tickFormatter={value => compactUsd.format(Number(value))} tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip isAnimationActive={false} content={<MoneyTooltip />} />
            <Bar dataKey="fundedVolume" name="Funded" shape={<CylinderBar />} maxBarSize={30} isAnimationActive={false} />
          </BarChart></ResponsiveContainer>
        </div> : <Empty>{months.length ? "No funded volume recorded in this period." : "Monthly funding history is unavailable."}</Empty>}
      </NeuCard>

      <NeuCard pressed className="ff-fx-card">
        <Heading title="Funding vs. Collections" detail="Monthly funded value and recorded collections" />
        <div className="ff-fx-legend"><span><i className="funded" />Funding</span><span><i className="collected" />Collections</span></div>
        {hasVolume ? <div className="ff-fx-chart" role="img" aria-label="Monthly funded amounts and recorded collections">
          <ResponsiveContainer width="100%" height="100%"><AreaChart accessibilityLayer data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={`fx-funding-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-chart-cylinder-top)" stopOpacity=".38" /><stop offset="100%" stopColor="var(--ff-chart-cylinder-top)" stopOpacity=".025" /></linearGradient>
              <linearGradient id={`fx-collections-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".4" /><stop offset="100%" stopColor="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" stopOpacity=".025" /></linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
            <YAxis tickFormatter={value => compactUsd.format(Number(value))} tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip isAnimationActive={false} content={<MoneyTooltip />} />
            <Area type="monotone" dataKey="fundedVolume" name="Funding" stroke="var(--ff-chart-cylinder-top)" strokeWidth={2} fill={`url(#fx-funding-${uid})`} isAnimationActive={false} />
            <Area type="monotone" dataKey="collected" name="Collections" stroke="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" strokeWidth={2} fill={`url(#fx-collections-${uid})`} isAnimationActive={false} />
          </AreaChart></ResponsiveContainer>
        </div> : <Empty>{months.length ? "No funding or collection activity recorded." : "Monthly financial activity is unavailable."}</Empty>}
      </NeuCard>

      <NeuCard pressed className="ff-fx-card">
        <Heading title="Invoice Distribution" detail="Invoice count · by workflow status" />
        {!statusRows.length ? <Empty>No invoices are available in this portfolio.</Empty> : <div className="ff-fx-donut-layout">
          <div className="ff-fx-donut" role="img" aria-label={`Distribution of ${count.format(statusRows.reduce((sum, row) => sum + row.count, 0))} invoices`}>
            <ResponsiveContainer width="100%" height="100%"><PieChart accessibilityLayer>
              <defs>{statusRows.map((row, index) => <linearGradient key={row.key} id={`fx-status-${uid}-${index}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={statusColors[row.key.toLowerCase()] ?? "var(--ff-chart-legend)"} />
                <stop offset="100%" stopColor={statusColors[row.key.toLowerCase()] ?? "var(--ff-chart-legend)"} stopOpacity=".68" />
              </linearGradient>)}</defs>
              <Pie data={statusRows} dataKey="count" nameKey="label" innerRadius="58%" outerRadius="80%" cy="48%" paddingAngle={2} stroke="none" isAnimationActive={false}>
                {statusRows.map((row, index) => <Cell key={row.key} fill={`url(#fx-status-${uid}-${index})`} />)}
              </Pie>
              <Pie data={statusRows} dataKey="count" nameKey="label" innerRadius="80%" outerRadius="85%" cy="48%" stroke="none" isAnimationActive={false}>
                {statusRows.map(row => <Cell key={`rim-${row.key}`} fill="var(--ff-chart-cylinder-edge)" />)}
              </Pie>
              <Tooltip isAnimationActive={false} formatter={value => `${count.format(Number(value))} invoices`} />
            </PieChart></ResponsiveContainer>
            <div className="ff-fx-donut-total"><b>{count.format(statusRows.reduce((sum, row) => sum + row.count, 0))}</b><span>invoices</span></div>
          </div>
          <ul className="ff-fx-status-list">{statusRows.map(row => <li key={row.key}>
            <i style={{ background: statusColors[row.key.toLowerCase()] ?? "var(--ff-chart-legend)" }} />
            <span>{row.label}<small>{count.format(row.count)} invoices</small></span><b>{row.percent.toFixed(1)}%</b>
          </li>)}</ul>
        </div>}
      </NeuCard>

      <NeuCard pressed className="ff-fx-card">
        <Heading title="Receivables Aging" detail="Open funded receivables · funding age" />
        {!hasAging ? <Empty>{aging.length ? "No open receivables in the aging view." : "Aging data is unavailable."}</Empty> :
          <CarrierAgingSnapshot aging={aging.map(row => ({ bucket: row.label, amount: row.amount }))} total={data.aging.total} colors={agingColors} carrierProfile />}
      </NeuCard>

      <NeuCard pressed className="ff-fx-card">
        <Heading title="Factoring Revenue" detail="Monthly earned factoring fees" />
        {!hasFees ? <Empty>{data.revenue.note || "Earned fee recognition is unavailable; assessed fees are not treated as revenue."}</Empty> : <div className="ff-fx-chart" role="img" aria-label="Monthly earned factoring fees">
          <ResponsiveContainer width="100%" height="100%"><AreaChart accessibilityLayer data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs><linearGradient id={`fx-fees-${uid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--ff-user-accent-chart)" stopOpacity=".4" /><stop offset="100%" stopColor="var(--ff-user-accent-chart)" stopOpacity=".025" /></linearGradient></defs>
            <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
            <YAxis tickFormatter={value => compactUsd.format(Number(value))} tickLine={false} axisLine={false} width={52} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <Tooltip isAnimationActive={false} content={<MoneyTooltip />} />
            <Area type="monotone" dataKey="earnedFees" name="Earned fees" stroke="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" strokeWidth={2} fill={`url(#fx-fees-${uid})`} connectNulls={false} isAnimationActive={false} />
          </AreaChart></ResponsiveContainer>
        </div>}
      </NeuCard>

      <NeuCard pressed className="ff-fx-card">
        <Heading title="Broker Concentration" detail="Outstanding receivables exposure · by broker" />
        {!brokers.some(row => row.amount > 0) ? <Empty>No outstanding broker exposure is available.</Empty> : <div className="ff-fx-broker-chart" role="img" aria-label="Outstanding receivables exposure by broker">
          <ResponsiveContainer width="100%" height="100%"><BarChart accessibilityLayer data={brokers.filter(row => row.amount > 0)} layout="vertical" margin={{ top: 2, right: 8, bottom: 2, left: 8 }}>
            <CartesianGrid horizontal={false} stroke="var(--ff-chart-grid)" />
            <XAxis type="number" tickFormatter={value => compactUsd.format(Number(value))} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 9 }} />
            <YAxis type="category" dataKey="label" width={112} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
            <Tooltip isAnimationActive={false} content={<MoneyTooltip />} />
            <Bar dataKey="amount" name="Outstanding AR" fill="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" radius={[0, 4, 4, 0]} maxBarSize={18} isAnimationActive={false} />
          </BarChart></ResponsiveContainer>
        </div>}
      </NeuCard>
    </div>
  </section>;
}

// Queue selection/search must not recalculate six unrelated financial charts.
export default memo(FactoringAnalytics);
