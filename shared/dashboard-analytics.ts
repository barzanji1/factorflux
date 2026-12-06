export type FinancialMonth = { month: string; invoiced: number; collected: number };
export type FinancialComparison = {
  currentMonth: string; previousMonth: string;
  currentCollected: number; previousCollected: number; collectedChangePercent: number | null;
  currentInvoiced: number; previousInvoiced: number; invoicedChangePercent: number | null;
};
export type DashboardFinancialAnalytics = {
  period: { start: string; end: string; timezone: "UTC"; includesPartialMonth: true };
  totals: { invoiced: number; collected: number; confirmedAdvances: number; netReceivableCashFlow: number };
  comparison: FinancialComparison;
  collections: { applicationCount: number; legacyClosedWithoutCashCount: number; note: string };
  portfolio: { total: number; invoiceCount: number; segments: { key: string; label: string; amount: number; count: number; percent: number }[] };
  aging: { total: number; buckets: { key: string; label: string; amount: number; count: number; percent: number }[]; basis: string };
  cashFlow: { month: string; collected: number; confirmedAdvances: number; net: number }[];
  capital: { capacity: number | null; deployed: number | null; utilizationPercent: number | null; note: string };
};
