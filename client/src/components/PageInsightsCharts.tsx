import { useId } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { PageInsights as PageInsightsData } from "@shared/page-insights";
import { NeuCard } from "@/styles/neu";

export type InsightChartSeries = { key: string; label: string; color: string; format?: "number" | "currency" | "percent" };
export type InsightChart = {
  title: string;
  kind: "cylinder" | "donut" | "area";
  data: Array<Record<string, string | number>>;
  series: InsightChartSeries[];
  xKey?: string;
};
export type ExtendedInsightsChartsData = PageInsightsData & {
  seriesLabel?: string;
  breakdownLabel?: string;
  charts?: InsightChart[];
};

const colors = ["#1f9299", "#e0a44d", "#718b83", "#bc7462", "#8297a0"];
const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat();

function InsightCylinderBar(props: { x?: number; y?: number; width?: number; height?: number; fill?: string; value?: number }) {
  const id = `insight-cylinder-${useId().replace(/:/g, "")}`;
  const { x = 0, y = 0, width = 0, height = 0, fill = "#168d99" } = props;
  if (height <= 0 || width <= 0 || (props.value !== undefined && props.value <= 0)) return null;
  const radius = Math.min(width / 2, 7);
  return <g aria-hidden="true">
    <defs><linearGradient id={id} x1="0" x2="1" y1="0" y2="0"><stop offset="0%" stopColor={fill} /><stop offset="48%" stopColor={fill} stopOpacity=".65" /><stop offset="100%" stopColor={fill} /></linearGradient></defs>
    <rect x={x} y={y + radius} width={width} height={Math.max(0, height - radius)} fill={`url(#${id})`} />
    <ellipse cx={x + width / 2} cy={y + radius} rx={width / 2} ry={radius} fill={fill} opacity=".72" />
    <ellipse cx={x + width / 2} cy={y + height} rx={width / 2} ry={Math.max(1, radius * .52)} fill={fill} opacity=".38" />
  </g>;
}

type Props = {
  data: ExtendedInsightsChartsData;
  labels: { series: string; breakdown: string };
};

export default function PageInsightsCharts({ data, labels }: Props) {
  const gradientId = `insights-${useId().replace(/:/g, "")}`;
  const value = (amount: number, format: "number" | "currency") =>
    format === "currency" ? money.format(amount) : number.format(amount);
  const chartValue = (amount: number, format: InsightChartSeries["format"] = "number") =>
    format === "currency" ? money.format(amount) : format === "percent" ? `${number.format(amount)}%` : number.format(amount);

  if (data.charts !== undefined) {
    if (data.charts.length === 0) {
      return <NeuCard pressed className="p-4 text-sm text-[#657671]">No operational charts are available for this view yet.</NeuCard>;
    }
    return (
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {data.charts.map((chart, chartIndex) => {
          const chartId = `${gradientId}-custom-${chartIndex}`;
          const xKey = chart.xKey ?? "name";
          const firstSeries = chart.series[0];
          return <NeuCard key={`${chart.title}-${chartIndex}`} pressed className="insight-chart min-w-0 p-3 sm:p-4">
            <div className="mb-2"><p className="text-xs font-bold text-[#3d5751]">{chart.title}</p><p className="text-[10px] text-[#75847f]">{chart.kind === "donut" ? "Distribution across matching records" : "Full-dataset trend by period"}</p></div>
            <div className="h-[210px] w-full" role="img" aria-label={chart.title}>
              <ResponsiveContainer width="100%" height="100%">
                {chart.kind === "donut" ? <PieChart>
                  <Pie data={chart.data} dataKey={firstSeries?.key ?? "value"} nameKey={xKey} innerRadius={52} outerRadius={78} paddingAngle={2} stroke="none" isAnimationActive={false}>
                    {chart.data.map((item, index) => <Cell key={`${String(item[xKey] ?? index)}-${index}`} fill={chart.series[index]?.color ?? colors[index % colors.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v, _name, item) => [chartValue(Number(v), firstSeries?.format), String(item?.payload?.[xKey] ?? firstSeries?.label ?? "Records")]} />
                </PieChart> : chart.kind === "area" ? <AreaChart data={chart.data} margin={{ top: 12, right: 4, left: -18, bottom: 0 }}>
                  <defs>{chart.series.map((series, index) => <linearGradient key={series.key} id={`${chartId}-${index}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={series.color} stopOpacity={0.28} /><stop offset="100%" stopColor={series.color} stopOpacity={0.02} /></linearGradient>)}</defs>
                  <CartesianGrid vertical={false} stroke="var(--ff-chart-grid, #8c9995)" strokeOpacity={0.18} />
                  <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 10 }} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 9 }} />
                  <Tooltip formatter={(v, name) => { const series = chart.series.find(item => item.key === name); return [chartValue(Number(v), series?.format), series?.label ?? String(name)]; }} />
                  {chart.series.map((series, index) => <Area key={series.key} type="monotone" dataKey={series.key} name={series.label} stroke={series.color} strokeWidth={2.5} fill={`url(#${chartId}-${index})`} isAnimationActive={false} />)}
                </AreaChart> : <BarChart data={chart.data} margin={{ top: 12, right: 4, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--ff-chart-grid, #8c9995)" strokeOpacity={0.18} />
                  <XAxis dataKey={xKey} tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 10 }} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 9 }} />
                  <Tooltip formatter={(v, name) => { const series = chart.series.find(item => item.key === name); return [chartValue(Number(v), series?.format), series?.label ?? String(name)]; }} />
                  {chart.series.map(series => <Bar key={series.key} dataKey={series.key} name={series.label} shape={<InsightCylinderBar fill={series.color} />} maxBarSize={25} isAnimationActive={false} />)}
                </BarChart>}
              </ResponsiveContainer>
            </div>
            {chart.kind === "donut" && <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#697a75]">{chart.data.map((item, index) => <span key={`${String(item[xKey] ?? index)}-legend`} className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ backgroundColor: chart.series[index]?.color ?? colors[index % colors.length] }} />{String(item[xKey] ?? "Item")}: {chartValue(Number(item[firstSeries?.key ?? "value"] ?? 0), firstSeries?.format)}</span>)}</div>}
          </NeuCard>;
        })}
      </div>
    );
  }

  if (data.series.length === 0 && data.breakdown.length === 0) {
    return <NeuCard pressed className="p-4 text-sm text-[#657671]">No operational history is available for this view yet.</NeuCard>;
  }

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      {data.series.length > 0 && (
        <NeuCard pressed className="insight-chart min-w-0 p-3 sm:p-4">
          <div className="mb-2"><p className="text-xs font-bold text-[#3d5751]">{data.seriesLabel ?? labels.series}</p><p className="text-[10px] text-[#75847f]">Full dataset by period</p></div>
          <div className="h-[210px] w-full" role="img" aria-label="Activity and amount over time">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.series} margin={{ top: 12, right: 4, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ff-chart-grid, #8c9995)" strokeOpacity={0.18} />
                <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 10 }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 9 }} />
                <Tooltip formatter={(v, name) => [name === "amount" ? money.format(Number(v)) : number.format(Number(v)), name === "amount" ? "Amount" : "Records"]} />
                <Bar dataKey="count" shape={<InsightCylinderBar />} maxBarSize={25} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </NeuCard>
      )}
      {data.series.length > 0 && (
        <NeuCard pressed className="insight-chart min-w-0 p-3 sm:p-4">
          <div className="mb-2"><p className="text-xs font-bold text-[#3d5751]">{data.seriesLabel ?? labels.series} trend</p><p className="text-[10px] text-[#75847f]">Full-dataset trend by period</p></div>
          <div className="h-[210px] w-full" role="img" aria-label="Amount trend over time">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.series} margin={{ top: 12, right: 4, left: -18, bottom: 0 }}>
                <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#248f92" stopOpacity={0.28} /><stop offset="100%" stopColor="#248f92" stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="var(--ff-chart-grid, #8c9995)" strokeOpacity={0.18} />
                <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 10 }} />
                <YAxis tickFormatter={(v) => value(Number(v), data.keyMetric.format)} tickLine={false} axisLine={false} width={58} tick={{ fill: "var(--ff-chart-muted, #76837f)", fontSize: 9 }} />
                <Tooltip formatter={(v) => [value(Number(v), data.keyMetric.format), data.keyMetric.format === "currency" ? "Amount" : "Records"]} />
                <Area type="monotone" dataKey={data.keyMetric.format === "currency" ? "amount" : "count"} stroke="#248f92" strokeWidth={2.5} fill={`url(#${gradientId})`} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </NeuCard>
      )}
      {data.breakdown.length > 0 && (
        <NeuCard pressed className="insight-chart min-w-0 p-3 sm:p-4">
          <div className="mb-2"><p className="text-xs font-bold text-[#3d5751]">{data.breakdownLabel ?? labels.breakdown}</p><p className="text-[10px] text-[#75847f]">Distribution across matching records</p></div>
          <div className="h-[210px] w-full" role="img" aria-label="Operational records by status or type">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.breakdown} dataKey="value" nameKey="name" innerRadius={52} outerRadius={78} paddingAngle={2} stroke="none" isAnimationActive={false}>
                  {data.breakdown.map((item, index) => <Cell key={`${item.name}-${index}`} fill={colors[index % colors.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => number.format(Number(v))} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#697a75]">
            {data.breakdown.map((item, index) => <span key={`${item.name}-legend`} className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />{item.name}: {number.format(item.value)}</span>)}
          </div>
        </NeuCard>
      )}
    </div>
  );
}
