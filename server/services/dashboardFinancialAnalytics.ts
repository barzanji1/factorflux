import type { DashboardFinancialAnalytics, FinancialMonth } from "../../shared/dashboard-analytics";
import { LOAD_TYPE_LABELS, type LoadType } from "../../shared/load-types";

export type DashboardAnalyticsSource = {
  applicationCount: number;
  legacyClosedWithoutCashCount: number;
  portfolioRows: { key: string; amount: number; count: number }[];
  agingRows: { key: string; amount: number; count: number }[];
  cashFlowRows: { month: string; confirmedAdvances: number }[];
};
const amount = (value: unknown) => {
  if ((typeof value !== "number" && typeof value !== "string") || value === "" || !Number.isFinite(Number(value)))
    throw Error("Financial aggregate is unavailable or invalid");
  return Number(value);
};
const count = (value: unknown) => {
  const n = amount(value);
  if (!Number.isInteger(n) || n < 0) throw Error("Financial aggregate count is invalid");
  return n;
};
const change = (current: number, previous: number) => previous > 0 ? (current - previous) / previous * 100 : null;
const agingLabels = [
  ["current", "Current"], ["1-30", "1–30 days"], ["31-60", "31–60 days"], ["61-90", "61–90 days"], ["90+", "90+ days"],
] as const;

/** Bounded aggregate projections only; no inferred receipts or capital denominators. */
export function buildDashboardFinancialAnalytics(months: FinancialMonth[], source: DashboardAnalyticsSource, now: Date): DashboardFinancialAnalytics {
  if (!source || months.length !== 6 || source.cashFlowRows.length !== 6) throw Error("Six-month financial aggregates are unavailable");
  const normalized = months.map(row => ({ month: row.month, invoiced: amount(row.invoiced), collected: amount(row.collected) }));
  const cashFlow = normalized.map(point => {
    const matches = source.cashFlowRows.filter(row => row.month === point.month);
    if (matches.length !== 1) throw Error("Funding and collections periods do not match");
    const confirmedAdvances = amount(matches[0].confirmedAdvances);
    return { month: point.month, collected: point.collected, confirmedAdvances, net: point.collected - confirmedAdvances };
  });
  const last = normalized[4], prior = normalized[3];
  const rows = source.portfolioRows.map(row => ({
    key: row.key, label: LOAD_TYPE_LABELS[row.key as LoadType] || (row.key === "unclassified" ? "Unclassified" : row.key),
    amount: amount(row.amount), count: count(row.count),
  })).sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));
  if (rows.some(row => row.amount < 0)) throw Error("Outstanding receivables cannot be negative");
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  const segments = rows.length <= 5 ? rows : [...rows.slice(0, 4), {
    key: "__other__", label: "Other load types", amount: rows.slice(4).reduce((sum, row) => sum + row.amount, 0),
    count: rows.slice(4).reduce((sum, row) => sum + row.count, 0),
  }];
  if (source.agingRows.some(row => !agingLabels.some(([key]) => key === row.key))) throw Error("Unknown funded-aging bucket");
  const buckets = agingLabels.map(([key, label]) => {
    const matches = source.agingRows.filter(row => row.key === key);
    if (matches.length > 1) throw Error("Duplicate aging aggregate");
    const row = matches[0];
    return { key, label, amount: row ? amount(row.amount) : 0, count: row ? count(row.count) : 0 };
  });
  const agingTotal = buckets.reduce((sum, row) => sum + row.amount, 0);
  if (buckets.some(row => row.amount < 0) || Math.abs(agingTotal - total) > .01 ||
    buckets.reduce((sum, row) => sum + row.count, 0) !== rows.reduce((sum, row) => sum + row.count, 0))
    throw Error("Portfolio and aging aggregates do not reconcile");
  const legacyClosedWithoutCashCount = count(source.legacyClosedWithoutCashCount);
  return {
    period: { start: `${normalized[0].month}-01T00:00:00.000Z`, end: now.toISOString(), timezone: "UTC", includesPartialMonth: true },
    totals: {
      invoiced: normalized.reduce((sum, point) => sum + point.invoiced, 0),
      collected: normalized.reduce((sum, point) => sum + point.collected, 0),
      confirmedAdvances: cashFlow.reduce((sum, point) => sum + point.confirmedAdvances, 0),
      netReceivableCashFlow: cashFlow.reduce((sum, point) => sum + point.net, 0),
    },
    comparison: { currentMonth: last.month, previousMonth: prior.month,
      currentCollected: last.collected, previousCollected: prior.collected, collectedChangePercent: change(last.collected, prior.collected),
      currentInvoiced: last.invoiced, previousInvoiced: prior.invoiced, invoicedChangePercent: change(last.invoiced, prior.invoiced) },
    collections: { applicationCount: count(source.applicationCount), legacyClosedWithoutCashCount,
      note: `${legacyClosedWithoutCashCount ? `${legacyClosedWithoutCashCount} closed-status invoices have no posted cash records in the authorized portfolio. ` : ""}Collections use dated cash applications only, never invoice statuses, write-offs or reserve adjustments.` },
    portfolio: { total, invoiceCount: rows.reduce((sum, row) => sum + row.count, 0),
      segments: segments.map(row => ({ ...row, percent: total > 0 ? row.amount / total * 100 : 0 })) },
    aging: { total: agingTotal, buckets: buckets.map(row => ({ ...row, percent: total > 0 ? row.amount / total * 100 : 0 })),
      basis: "Open funded receivables, aged by America/Denver funding calendar days; excludes closed invoices, charged-back balances and written-off amounts." },
    cashFlow,
    capital: { capacity: null, deployed: null, utilizationPercent: null,
      note: "A verified firm-capital capacity and deployed-capital source is not configured. Carrier and broker credit limits are not treasury capital." },
  };
}
