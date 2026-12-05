import { useMemo } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CircleDollarSign, TrendingUp } from "lucide-react";
import { NeuBadge, NeuCard } from "@/styles/neu";
import { CylinderBar, type FinancialDashboardData } from "./FinancialOverview";

const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compactCurrency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
function shortMonth(value: string) {
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
}

export default function FinancialCharts({ months }: { months: FinancialDashboardData["months"] }) {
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
                  <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 11 }} dy={8} />
                  <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={54} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
                  <Tooltip formatter={value => [currency.format(Number(value)), "Collected"]} />
                  <Bar dataKey="collected" shape={<CylinderBar />} maxBarSize={34} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="ff-neu-chart-empty">No monthly collections to display yet.</p>}
        </NeuCard>
        <NeuCard pressed className="ff-neu-chart-card">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div><p className="ff-neu-card-kicker">Invoiced vs Collected</p><p className="ff-neu-chart-caption">Monthly volume, side by side</p></div>
            <div className="flex items-center gap-3 pt-1 text-[10px] font-semibold text-[var(--ff-backoffice-muted)]">
              <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot invoiced" />Invoiced</span>
              <span className="flex items-center gap-1.5"><i className="ff-neu-legend-dot collected" />Collected</span>
            </div>
          </div>
          {hasValues ? (
            <div className="h-[250px] w-full" role="img" aria-label="Monthly invoiced and collected amounts shown as area lines">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={plotData} margin={{ top: 12, right: 4, left: 0, bottom: 2 }}>
                  <CartesianGrid vertical={false} stroke="var(--ff-chart-grid)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted)", fontSize: 11 }} dy={8} />
                  <YAxis tickFormatter={value => compactCurrency.format(Number(value))} tickLine={false} axisLine={false} width={54} tick={{ fill: "var(--ff-chart-muted)", fontSize: 10 }} />
                  <Tooltip formatter={(value, name) => [currency.format(Number(value)), name === "invoiced" ? "Invoiced" : "Collected"]} />
                  <Area type="monotone" dataKey="invoiced" stroke="var(--ff-backoffice-muted)" strokeWidth={2.25} fill="none" isAnimationActive={false} />
                  <Area type="monotone" dataKey="collected" stroke="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" strokeWidth={2.5} fill="none" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="ff-neu-chart-empty">No monthly financial history to display yet.</p>}
        </NeuCard>
        <NeuCard pressed className="ff-neu-chart-card">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <p className="ff-neu-card-kicker">Invoiced vs collected activity</p>
              <p className="ff-neu-chart-caption">Separate invoice-date and payment-date volumes · not outstanding or collection rate</p>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-semibold text-[var(--ff-backoffice-muted)]">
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
                  <Pie data={[
                    { name: "Invoiced activity (invoice date)", value: totals.invoiced },
                    { name: "Collected activity (payment date)", value: totals.collected },
                  ]} dataKey="value" nameKey="name" innerRadius="69%" outerRadius="88%" paddingAngle={2} stroke="none" isAnimationActive={false}>
                    <Cell fill="var(--ff-user-accent-chart, var(--ff-backoffice-cyan))" />
                    <Cell fill="var(--ff-backoffice-muted)" />
                  </Pie>
                  <Tooltip formatter={(value, name) => [currency.format(Number(value)), name]} />
                </PieChart>
              </ResponsiveContainer>
              <div className="ff-neu-donut-center" aria-hidden="true">
                <strong>{compactCurrency.format(activityTotal)}</strong><span>combined activity</span>
              </div>
            </div>
          ) : <p className="ff-neu-chart-empty">No monthly activity volumes are available to compare.</p>}
          {activityMixAvailable && <p className="ff-neu-chart-caption ff-neu-donut-basis">Invoiced activity {currency.format(totals.invoiced)} + collected activity {currency.format(totals.collected)} = {currency.format(activityTotal)} combined activity</p>}
        </NeuCard>
      </div>
    </section>
  );
}
