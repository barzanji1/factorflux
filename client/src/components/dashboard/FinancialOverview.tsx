import { lazy, Suspense, type ReactNode } from "react";
import { ArrowRight, ClipboardCheck, Clock3, RotateCcw, TrendingUp, WalletCards } from "lucide-react";
import { useStaffEntryReady } from "@/lib/staff-entry-readiness";
import { NeuButton, NeuCard, NeuStatCard } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { KpiCarousel } from "./KpiCarousel";
import { DashboardOverviewSkeleton } from "@/components/loading/DashboardOverviewSkeleton";
import type { DashboardFinancial } from "@shared/agent-dashboard";
import { StaffName } from "@/components/staff/AgentPresence";

export type FinancialDashboardData = DashboardFinancial;
const FinancialCharts = lazy(() => import("./FinancialCharts"));

type Props = {
  data?: FinancialDashboardData;
  isLoading: boolean;
  error?: unknown;
  onRetry: () => void;
  agentName: string;
  agentId?: string | number;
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
export {CylinderBar} from "@/components/financial/MetallicCylinder";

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

export function FinancialSummary({ data, isLoading, error, onRetry, agentName, agentId, children }: Props) {
  const secondaryReady = useStaffEntryReady();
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
            <StaffName userId={agentId}>{agentName}</StaffName> — <span className="inline-block min-w-[3ch] tabular-nums">{data ? data.kpis.openFollowups.toLocaleString() : "—"}</span> open follow-ups · <span className="inline-block min-w-[12ch] tabular-nums">{data ? currency.format(data.kpis.fundedThisWeek) : "—"}</span> funded this week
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
      {(isLoading || (data && !secondaryReady)) && <FinancialChartsLoading />}
      {data && secondaryReady && <Suspense fallback={<FinancialChartsLoading />}><FinancialCharts months={data.months} analytics={data.analytics} /></Suspense>}
      {error && !isLoading && <section className="mt-7" role="status"><p className="ff-neu-eyebrow">Financial Overview</p><p className="mt-2 text-sm text-[#8a6558]">Financial charts are unavailable until the summary can be loaded.</p></section>}
      {children}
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
