import { NeuCard } from "@/styles/neu";
import "./loading.css";

type DashboardOverviewSkeletonProps = {
  part: "metrics" | "charts";
};

const metricLabels = ["Ready to Fund", "In Review", "Open Follow-ups", "Aging 60+", "Funded This Week"];

export function DashboardOverviewSkeleton({ part }: DashboardOverviewSkeletonProps) {
  if (part === "metrics") {
    return (
      <div className="ff-loading-metrics" data-dashboard-overview-loading role="status" aria-label="Loading financial key performance indicators" aria-busy="true">
        <div className="ff-loading-metrics__track" aria-hidden="true">
          {metricLabels.map(label => (
            <NeuCard key={label} className="ff-neu-kpi-card ff-loading-metric-card">
              <span className="ff-neu-eyebrow">{label}</span>
              <span aria-label="Loading value">—</span>
            </NeuCard>
          ))}
        </div>
      </div>
    );
  }

  return (
    <section className="ff-loading-charts" aria-label="Loading financial overview" role="status" aria-busy="true" data-testid="financial-overview-loading">
      <div className="ff-loading-charts__heading">
        <p className="ff-neu-eyebrow">Capital in motion</p>
        <h2 id="financial-overview-heading" className="ff-neu-section-title">Financial Overview</h2>
      </div>
      <div className="min-h-72 py-4 text-xs" data-content-pending>Loading financial charts…</div>
    </section>
  );
}

export default DashboardOverviewSkeleton;
