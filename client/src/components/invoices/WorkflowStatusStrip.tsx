import { Activity, ChevronRight } from "lucide-react";
import "./workflow-status-strip.css";

/** Shared invoice presentation; no workflow transitions or financial decisions. */
export function WorkflowStatusStrip({ status, description }: { status: string; description?: string }) {
  return <div className="ff-workflow-strip" data-ff-surface="workflow" role="group" aria-label="Current invoice workflow">
    <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    <span>Current workflow</span>
    <ChevronRight className="h-3.5 w-3.5 shrink-0 ff-workflow-separator" aria-hidden="true" />
    <span className="ff-workflow-status" data-workflow-status={status.toLowerCase().replace(/\s+/g, "_")}>{status.replace(/_/g, " ")}</span>
    <span className="ff-workflow-description">{description}</span>
  </div>;
}
