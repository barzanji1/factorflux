import type { DashboardFinancialAnalytics } from "./dashboard-analytics";

/** Aggregated authorized portfolio; money is USD, months use UTC. */
export type FactoringAnalytics = {
  period: DashboardFinancialAnalytics["period"];
  months: { month: string; fundedVolume: number; collected: number; confirmedAdvances: number; earnedFees: number | null }[];
  distribution: { key: string; label: string; count: number; amount: number; percent: number }[];
  aging: DashboardFinancialAnalytics["aging"];
  brokers: { id: number | null; label: string; amount: number; percent: number }[];
  totals: { fundedVolume: number; collected: number; outstanding: number; earnedFees: number | null };
  revenue: { available: boolean; note: string };
};
