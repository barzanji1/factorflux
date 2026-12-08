import { useMemo, useState } from "react";
import { Eye, Plus, Search, ShieldAlert, ShieldCheck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AgentAssignmentOverview } from "@shared/operational-rules";

export function AgentAssignmentsPanel({
  agents,
  loading,
  isManager,
  onAssignRuleForAgent,
}: {
  agents: AgentAssignmentOverview[];
  loading: boolean;
  isManager: boolean;
  onAssignRuleForAgent: (agentId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [assignmentFilter, setAssignmentFilter] = useState<"all" | "assigned" | "unassigned">("all");
  const [previewAgent, setPreviewAgent] = useState<AgentAssignmentOverview | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter(a => {
      if (roleFilter !== "all" && a.role !== roleFilter) return false;
      const hasActive = a.assignedRules.some(r => r.active);
      if (assignmentFilter === "assigned" && !hasActive) return false;
      if (assignmentFilter === "unassigned" && (hasActive || a.role === "admin")) return false;
      if (q) {
        const hay = [
          a.name,
          a.email,
          a.role,
          ...a.assignedRules.map(r => r.name),
          ...a.accessPoints.map(ap => ap.label),
          ...a.agentCategories.map(c => c.name),
          ...a.carrierCategories.map(c => c.name),
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [agents, search, roleFilter, assignmentFilter]);

  return (
    <div className="space-y-4">
      <div className="ff-rules-arctic-card flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            className="ff-rules-input ff-rules-input--search text-xs"
            placeholder="Search agents, rules, access points, or categories..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="ff-rules-select ff-rules-select--compact text-xs"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
        >
          <option value="all">All Roles</option>
          <option value="admin">Admins</option>
          <option value="manager">Managers</option>
          <option value="employee">Agents / Employees</option>
        </select>
        <select
          className="ff-rules-select ff-rules-select--compact text-xs"
          value={assignmentFilter}
          onChange={(e) => setAssignmentFilter(e.target.value as "all" | "assigned" | "unassigned")}
        >
          <option value="all">All Assignment States</option>
          <option value="assigned">Has Active Rule(s)</option>
          <option value="unassigned">Unassigned Agents</option>
        </select>
      </div>

      <div className="ff-rules-arctic-card overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-400">Loading agent assignments...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">No staff agents match your filters.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-700/70 bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Staff Agent</th>
                  <th className="px-4 py-3">Assigned Rules</th>
                  <th className="px-4 py-3">Operational Access & Responsibilities</th>
                  <th className="px-4 py-3">Carrier Scope</th>
                  <th className="px-4 py-3">Pending Work</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filtered.map(agent => {
                  const activeRules = agent.assignedRules.filter(r => r.active);
                  return (
                    <tr key={agent.id} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-white">{agent.name}</div>
                        <div className="text-[11px] text-slate-400">{agent.email}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                            {agent.role}
                          </span>
                          {agent.agentCategories.map(c => (
                            <span
                              key={c.id}
                              className="rounded border border-[var(--ff-user-accent,#54D3D2)]/35 bg-[var(--ff-user-accent,#54D3D2)]/10 px-1.5 py-0.5 text-[10px] text-slate-200"
                            >
                              {c.name}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        {activeRules.length === 0 ? (
                          <span className="text-[11px] text-slate-400">
                            {agent.role === "admin" ? "Full admin access" : "No active rules"}
                          </span>
                        ) : (
                          <div className="space-y-1">
                            {activeRules.map(r => (
                              <div key={`${r.id}-${r.viaCategory ?? "direct"}`} className="flex flex-wrap items-center gap-1">
                                <span className="font-medium text-slate-100">{r.name}</span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                  {r.responsibilityType.replace(/_/g, " ")}
                                </span>
                                {r.viaCategory && (
                                  <span className="text-[10px] text-slate-400">via {r.viaCategory}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1">
                          {agent.accessPoints.slice(0, 4).map(ap => (
                            <span
                              key={ap.accessPointKey}
                              className="rounded border border-slate-700 bg-slate-900/60 px-2 py-0.5 text-[11px] text-slate-200"
                              title={`Levels: ${ap.levels.join(", ")}`}
                            >
                              {ap.label}
                              <span className="ml-1 text-[10px] text-[var(--ff-user-accent,#54D3D2)]">
                                ({ap.levels.join("/")})
                              </span>
                            </span>
                          ))}
                          {agent.accessPoints.length > 4 && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                              +{agent.accessPoints.length - 4} more
                            </span>
                          )}
                          {agent.accessPoints.length === 0 && (
                            <span className="text-[11px] text-slate-400">
                              {agent.effectivePermissions.length} base module permission(s)
                            </span>
                          )}
                        </div>
                        {agent.ceilingNotes.length > 0 && (
                          <div className="mt-1 flex items-center gap-1 text-[10px] text-amber-300">
                            <ShieldAlert className="h-3 w-3 shrink-0" />
                            <span>{agent.ceilingNotes.length} role ceiling guard(s) active</span>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top text-slate-300">
                        <div className="space-y-1">
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400">Carriers: </span>
                            {agent.allCarrierCategories || !agent.carrierCategories?.length ? (
                              <span>All</span>
                            ) : (
                              <span className="inline-flex flex-wrap gap-1">
                                {agent.carrierCategories.map(c => (
                                  <span key={c.id} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">
                                    {c.name}
                                  </span>
                                ))}
                              </span>
                            )}
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-slate-400">Brokers: </span>
                            {agent.allBrokerCategories !== false || !agent.brokerCategories?.length ? (
                              <span>All</span>
                            ) : (
                              <span className="inline-flex flex-wrap gap-1">
                                {agent.brokerCategories.map(c => (
                                  <span key={c.id} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">
                                    {c.name}
                                  </span>
                                ))}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-white">{agent.pendingWork.total} open</div>
                        <div className="text-[10px] text-slate-400">
                          {agent.pendingWork.openTasks} tasks · {agent.pendingWork.pendingInvoices} inv · {agent.pendingWork.openFollowUps} f/u
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right align-top">
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            className="ff-rules-btn-secondary px-2.5 py-1 text-[11px]"
                            onClick={() => setPreviewAgent(agent)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Preview
                          </button>
                          {isManager && (
                            <button
                              type="button"
                              className="ff-rules-btn-primary px-2.5 py-1 text-[11px]"
                              onClick={() => onAssignRuleForAgent(agent.id)}
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Assign
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Effective Permissions Preview Dialog */}
      <Dialog open={Boolean(previewAgent)} onOpenChange={(v) => { if (!v) setPreviewAgent(null); }}>
        <DialogContent className="ff-rules-dialog max-h-[85vh] max-w-2xl overflow-y-auto">
          {previewAgent && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
                  <ShieldCheck className="h-4 w-4 text-[var(--ff-user-accent,#54D3D2)]" />
                  Effective Permissions — {previewAgent.name}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-300">
                  {previewAgent.email} · Role: {previewAgent.role} · Deterministic union of base RBAC permissions and active operational rules.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2 text-xs">
                {previewAgent.ceilingNotes.length > 0 && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200">
                    <div className="mb-1 font-semibold">Security Ceilings Applied</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
                      {previewAgent.ceilingNotes.map((note, idx) => <li key={idx}>{note}</li>)}
                    </ul>
                  </div>
                )}

                <div>
                  <div className="mb-1.5 font-semibold text-slate-200">
                    Effective Module Permissions ({previewAgent.effectivePermissions.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {previewAgent.effectivePermissions.map(perm => {
                      const fromRule = previewAgent.ruleGrantedPermissions.includes(perm) && !previewAgent.basePermissions.includes(perm);
                      return (
                        <span
                          key={perm}
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            fromRule
                              ? "border-[var(--ff-user-accent,#54D3D2)]/60 bg-[var(--ff-user-accent,#54D3D2)]/15 text-white"
                              : "border-slate-700 bg-slate-900/60 text-slate-300"
                          }`}
                        >
                          {perm}{fromRule ? " (via rule)" : ""}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 font-semibold text-slate-200">
                    Governed Operational Access Points ({previewAgent.accessPoints.length})
                  </div>
                  {previewAgent.accessPoints.length === 0 ? (
                    <p className="text-slate-400">No operational rules currently target this agent.</p>
                  ) : (
                    <div className="space-y-2">
                      {previewAgent.accessPoints.map(ap => (
                        <div key={ap.accessPointKey} className="rounded-lg border border-slate-700/70 bg-slate-900/50 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-white">{ap.label}</span>
                            <span className="text-[11px] text-slate-400">Module: {ap.permission}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {ap.levels.map(l => (
                              <span key={l} className="rounded bg-[var(--ff-user-accent,#54D3D2)]/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
                                {l}
                              </span>
                            ))}
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                              {ap.grantsAccess ? "Grants Access" : "Responsibility Only"}
                            </span>
                            {ap.managementApprovalRequired && (
                              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                                Management Approval Required
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[10px] text-slate-400">
                            Sources: {ap.sourceRuleNames.join(", ")}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
