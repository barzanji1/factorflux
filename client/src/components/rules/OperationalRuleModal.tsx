import { useEffect, useMemo, useState } from "react";
import { Check, Search, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  OPERATIONAL_ACCESS_POINTS,
  type AuthorizationLevel,
  type EnrichedOperationalRule,
  type OperationalAccessPointDefinition,
  type PortfolioScope,
  type ResponsibilityType,
} from "@shared/operational-rules";
import type { AgentSummary, CategorySummary } from "@shared/rules-engine";

const RESPONSIBILITY_LABELS: Record<ResponsibilityType, { label: string; hint: string }> = {
  primary_owner: { label: "Primary Owner", hint: "Default operational owner for routed work" },
  reviewer: { label: "Reviewer", hint: "Reviews and verifies queued records" },
  backup: { label: "Backup", hint: "Secondary coverage when primary is unavailable" },
  escalation: { label: "Escalation", hint: "Handles escalations and exceptions" },
  observer: { label: "Observer", hint: "Read/visibility oversight without ownership" },
};

const LEVEL_LABELS: Record<AuthorizationLevel, string> = {
  view: "View",
  review: "Review",
  manage: "Manage",
  approve: "Approve",
  assign: "Assign",
  export: "Export",
};

interface SelectedAccessPoint {
  authorizationLevels: AuthorizationLevel[];
  grantsAccess: boolean;
}

export function OperationalRuleModal({
  open,
  onClose,
  initial,
  agents,
  agentCategories,
  carrierCategories,
  brokerCategories = [],
  accessPoints = OPERATIONAL_ACCESS_POINTS,
  preselectedAgentId,
  onSubmit,
  saving,
}: {
  open: boolean;
  onClose: () => void;
  initial?: EnrichedOperationalRule | null;
  agents: AgentSummary[];
  agentCategories: CategorySummary[];
  carrierCategories: CategorySummary[];
  brokerCategories?: CategorySummary[];
  accessPoints?: readonly OperationalAccessPointDefinition[];
  preselectedAgentId?: string | null;
  onSubmit: (payload: Record<string, unknown>) => void;
  saving: boolean;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [selectedAgentCatIds, setSelectedAgentCatIds] = useState<number[]>([]);
  const [selectedAccess, setSelectedAccess] = useState<Record<string, SelectedAccessPoint>>({});
  const [portfolioScope, setPortfolioScope] = useState<PortfolioScope>("all");
  const [allCarrierCategories, setAllCarrierCategories] = useState(true);
  const [selectedCarrierCatIds, setSelectedCarrierCatIds] = useState<number[]>([]);
  const [allBrokerCategories, setAllBrokerCategories] = useState(true);
  const [selectedBrokerCatIds, setSelectedBrokerCatIds] = useState<number[]>([]);
  const [carrierCatQuery, setCarrierCatQuery] = useState("");
  const [brokerCatQuery, setBrokerCatQuery] = useState("");
  const [responsibilityType, setResponsibilityType] = useState<ResponsibilityType>("primary_owner");
  const [requiresManagementApproval, setRequiresManagementApproval] = useState(false);
  const [active, setActive] = useState(true);
  const [priority, setPriority] = useState(100);
  const [agentQuery, setAgentQuery] = useState("");
  const [accessQuery, setAccessQuery] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValidationError(null);
    setAgentQuery("");
    setAccessQuery("");
    setCarrierCatQuery("");
    setBrokerCatQuery("");
    if (initial) {
      setName(initial.name);
      setDescription(initial.description ?? "");
      setSelectedAgentIds(initial.agentIds);
      setSelectedAgentCatIds(initial.agentCategoryIds);
      const map: Record<string, SelectedAccessPoint> = {};
      for (const ap of initial.accessPoints) {
        map[ap.accessPointKey] = {
          authorizationLevels: ap.authorizationLevels,
          grantsAccess: ap.grantsAccess,
        };
      }
      setSelectedAccess(map);
      setPortfolioScope(initial.portfolioScope);
      setAllCarrierCategories(initial.allCarrierCategories ?? true);
      setSelectedCarrierCatIds(initial.carrierCategoryIds ?? []);
      setAllBrokerCategories(initial.allBrokerCategories ?? true);
      setSelectedBrokerCatIds(initial.brokerCategoryIds ?? []);
      setResponsibilityType(initial.responsibilityType);
      setRequiresManagementApproval(initial.requiresManagementApproval);
      setActive(initial.active);
      setPriority(initial.priority);
    } else {
      setName("");
      setDescription("");
      setSelectedAgentIds(preselectedAgentId ? [preselectedAgentId] : []);
      setSelectedAgentCatIds([]);
      setSelectedAccess({});
      setPortfolioScope("all");
      setAllCarrierCategories(true);
      setSelectedCarrierCatIds([]);
      setAllBrokerCategories(true);
      setSelectedBrokerCatIds([]);
      setResponsibilityType("primary_owner");
      setRequiresManagementApproval(false);
      setActive(true);
      setPriority(100);
    }
  }, [open, initial, preselectedAgentId]);

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(a => `${a.name} ${a.email} ${a.role}`.toLowerCase().includes(q));
  }, [agents, agentQuery]);

  const effectiveAccessPoints = accessPoints.length > 0 ? accessPoints : OPERATIONAL_ACCESS_POINTS;

  const groupedAccessPoints = useMemo(() => {
    const q = accessQuery.trim().toLowerCase();
    const groups = new Map<string, OperationalAccessPointDefinition[]>();
    for (const ap of effectiveAccessPoints) {
      if (q && !`${ap.label} ${ap.category} ${ap.description} ${ap.permission}`.toLowerCase().includes(q)) {
        continue;
      }
      const list = groups.get(ap.category) ?? [];
      list.push(ap);
      groups.set(ap.category, list);
    }
    return Array.from(groups.entries());
  }, [effectiveAccessPoints, accessQuery]);

  const toggleAgent = (id: string) => {
    setSelectedAgentIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleAgentCategory = (id: number) => {
    setSelectedAgentCatIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleCarrierCategory = (id: number) => {
    setSelectedCarrierCatIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleBrokerCategory = (id: number) => {
    setSelectedBrokerCatIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const filteredCarrierCategories = useMemo(() => {
    const q = carrierCatQuery.trim().toLowerCase();
    return carrierCategories
      .filter(c => c.active)
      .filter(c => !q || `${c.name} ${c.slug} ${c.description ?? ""}`.toLowerCase().includes(q));
  }, [carrierCategories, carrierCatQuery]);

  const filteredBrokerCategories = useMemo(() => {
    const q = brokerCatQuery.trim().toLowerCase();
    return brokerCategories
      .filter(c => c.active)
      .filter(c => !q || `${c.name} ${c.slug} ${c.description ?? ""}`.toLowerCase().includes(q));
  }, [brokerCategories, brokerCatQuery]);

  const toggleAccessPoint = (def: OperationalAccessPointDefinition) => {
    setSelectedAccess(prev => {
      const next = { ...prev };
      if (next[def.key]) {
        delete next[def.key];
      } else {
        next[def.key] = {
          authorizationLevels: ["view"],
          grantsAccess: true,
        };
      }
      return next;
    });
  };

  const toggleAccessLevel = (def: OperationalAccessPointDefinition, level: AuthorizationLevel) => {
    setSelectedAccess(prev => {
      const cur = prev[def.key] ?? { authorizationLevels: [], grantsAccess: true };
      const exists = cur.authorizationLevels.includes(level);
      const nextLevels = exists
        ? cur.authorizationLevels.filter(l => l !== level)
        : [...cur.authorizationLevels, level];
      if (nextLevels.length === 0) {
        const next = { ...prev };
        delete next[def.key];
        return next;
      }
      return {
        ...prev,
        [def.key]: { ...cur, authorizationLevels: nextLevels },
      };
    });
  };

  const toggleGrantsAccess = (key: string) => {
    setSelectedAccess(prev => {
      const cur = prev[key];
      if (!cur) return prev;
      return {
        ...prev,
        [key]: { ...cur, grantsAccess: !cur.grantsAccess },
      };
    });
  };

  const selectedAccessKeys = Object.keys(selectedAccess);
  const hasFinancialGate = selectedAccessKeys.some(k => {
    const def = accessPoints.find(a => a.key === k);
    return Boolean(def?.requiresManagementApprovalByDefault);
  });

  const handleSave = () => {
    setValidationError(null);
    if (name.trim().length < 2) {
      setValidationError("Enter a rule name (at least 2 characters).");
      return;
    }
    if (selectedAgentIds.length === 0 && selectedAgentCatIds.length === 0) {
      setValidationError("Select at least one staff agent or agent category.");
      return;
    }
    if (selectedAccessKeys.length === 0) {
      setValidationError("Select at least one operational access point.");
      return;
    }
    if (!allCarrierCategories && selectedCarrierCatIds.length === 0) {
      setValidationError("Select at least one carrier category or switch to All Carrier Categories.");
      return;
    }
    if (!allBrokerCategories && selectedBrokerCatIds.length === 0) {
      setValidationError("Select at least one broker category or switch to All Broker Categories.");
      return;
    }

    const derivedScope: PortfolioScope = !allCarrierCategories || !allBrokerCategories ? "carrier_categories" : portfolioScope;

    onSubmit({
      name: name.trim(),
      description: description.trim() || null,
      agentIds: selectedAgentIds,
      agentCategoryIds: selectedAgentCatIds,
      accessPoints: selectedAccessKeys.map(key => ({
        accessPointKey: key,
        authorizationLevels: selectedAccess[key].authorizationLevels,
        grantsAccess: selectedAccess[key].grantsAccess,
      })),
      portfolioScope: derivedScope,
      allCarrierCategories,
      carrierCategoryIds: allCarrierCategories ? [] : selectedCarrierCatIds,
      allBrokerCategories,
      brokerCategoryIds: allBrokerCategories ? [] : selectedBrokerCatIds,
      responsibilityType,
      requiresManagementApproval: requiresManagementApproval || hasFinancialGate,
      active,
      priority: Number.isFinite(priority) ? Math.max(1, Math.min(1000, Math.round(priority))) : 100,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="ff-rules-dialog max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-white">
            {initial ? "Edit Operational Rule" : "Add Operational Rule"}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            Assign staff agents and groups to operational access points, granular authorization levels, carrier portfolio scope, and responsibility boundaries.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2">
          {validationError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {validationError}
            </div>
          )}

          {/* 1. Identity & Status */}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="ff-rules-label mb-1">Rule Name *</label>
              <input
                type="text"
                className="ff-rules-input"
                placeholder="e.g. AR Reviews & Collections Specialist"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label className="ff-rules-label mb-1">Status & Priority</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActive(v => !v)}
                  className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    active
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                      : "border-slate-600 bg-slate-800/70 text-slate-300"
                  }`}
                >
                  {active ? "Active" : "Inactive"}
                </button>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  className="ff-rules-input w-20 text-center"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  title="Lower priority numbers resolve first"
                />
              </div>
            </div>
            <div className="md:col-span-3">
              <label className="ff-rules-label mb-1">Description</label>
              <textarea
                rows={2}
                className="ff-rules-input"
                placeholder="Describe operational scope, escalation expectations, or handoff notes"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>

          {/* 2. Staff Agents & Agent Categories */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-700/70 bg-[#0a1626]/70 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="ff-rules-label flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[var(--ff-user-accent,#54D3D2)]" />
                  Active Staff Agents ({selectedAgentIds.length} selected)
                </span>
              </div>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  className="ff-rules-input ff-rules-input--search text-xs"
                  placeholder="Search active staff by name, email, or role..."
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                />
              </div>
              <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                {filteredAgents.length === 0 ? (
                  <p className="py-3 text-center text-xs text-slate-400">No active staff agents match your search.</p>
                ) : (
                  filteredAgents.map(agent => {
                    const checked = selectedAgentIds.includes(agent.id);
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => toggleAgent(agent.id)}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                          checked
                            ? "border-[var(--ff-user-accent,#54D3D2)]/60 bg-[var(--ff-user-accent,#54D3D2)]/12 text-white"
                            : "border-transparent bg-slate-900/40 text-slate-300 hover:bg-slate-800/60"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{agent.name}</div>
                          <div className="truncate text-[11px] text-slate-400">{agent.email} · {agent.role}</div>
                        </div>
                        <span className={`ml-2 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-[var(--ff-user-accent,#54D3D2)] bg-[var(--ff-user-accent,#54D3D2)] text-[#081a2b]" : "border-slate-600"}`}>
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-700/70 bg-[#0a1626]/70 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="ff-rules-label">Agent Categories / Groups ({selectedAgentCatIds.length} selected)</span>
              </div>
              <p className="ff-rules-hint mb-2">
                Assigning an agent category automatically applies this rule to all active members of that group.
              </p>
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {agentCategories.filter(c => c.active).length === 0 ? (
                  <p className="py-3 text-center text-xs text-slate-400">No active agent categories configured yet.</p>
                ) : (
                  agentCategories.filter(c => c.active).map(cat => {
                    const checked = selectedAgentCatIds.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => toggleAgentCategory(cat.id)}
                        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                          checked
                            ? "border-[var(--ff-user-accent,#54D3D2)]/60 bg-[var(--ff-user-accent,#54D3D2)]/12 text-white"
                            : "border-transparent bg-slate-900/40 text-slate-300 hover:bg-slate-800/60"
                        }`}
                      >
                        <div>
                          <div className="font-medium">{cat.name}</div>
                          <div className="text-[11px] text-slate-400">{cat.memberCount} agent(s)</div>
                        </div>
                        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-[var(--ff-user-accent,#54D3D2)] bg-[var(--ff-user-accent,#54D3D2)] text-[#081a2b]" : "border-slate-600"}`}>
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* 3. Operational Access Points & Granular Authorization Levels */}
          <div className="rounded-xl border border-slate-700/70 bg-[#0a1626]/70 p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="ff-rules-label flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--ff-user-accent,#54D3D2)]" />
                  Operational Access Points ({selectedAccessKeys.length} selected)
                </span>
                <p className="ff-rules-hint">
                  Choose real FactorFlux capabilities, per-point authorization levels, and whether each entry grants module access or assigns responsibility only.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  className="ff-rules-input ff-rules-input--search text-xs"
                  placeholder="Search access points..."
                  value={accessQuery}
                  onChange={(e) => setAccessQuery(e.target.value)}
                />
              </div>
            </div>

            <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
              {groupedAccessPoints.map(([category, items]) => (
                <div key={category}>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {category}
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {items.map(def => {
                      const sel = selectedAccess[def.key];
                      const isSelected = Boolean(sel);
                      return (
                        <div
                          key={def.key}
                          className={`rounded-lg border p-2.5 transition ${
                            isSelected
                              ? "border-[var(--ff-user-accent,#54D3D2)]/55 bg-[var(--ff-user-accent,#54D3D2)]/10"
                              : "border-slate-700/60 bg-slate-900/40"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleAccessPoint(def)}
                              className="flex-1 text-left"
                            >
                              <div className="text-xs font-semibold text-white">{def.label}</div>
                              <div className="mt-0.5 text-[11px] text-slate-400">{def.description}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleAccessPoint(def)}
                              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isSelected ? "border-[var(--ff-user-accent,#54D3D2)] bg-[var(--ff-user-accent,#54D3D2)] text-[#081a2b]" : "border-slate-600"}`}
                              aria-label={`Toggle ${def.label}`}
                            >
                              {isSelected && <Check className="h-3 w-3" />}
                            </button>
                          </div>

                          {isSelected && sel && (
                            <div className="mt-2.5 space-y-2 border-t border-slate-700/60 pt-2">
                              <div className="flex flex-wrap gap-1">
                                {def.supportedLevels.map(lvl => {
                                  const activeLvl = sel.authorizationLevels.includes(lvl);
                                  return (
                                    <button
                                      key={lvl}
                                      type="button"
                                      onClick={() => toggleAccessLevel(def, lvl)}
                                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition ${
                                        activeLvl
                                          ? "border-[var(--ff-user-accent,#54D3D2)] bg-[var(--ff-user-accent,#54D3D2)] text-[#081a2b]"
                                          : "border-slate-600/80 bg-slate-800/70 text-slate-300 hover:border-slate-400"
                                      }`}
                                    >
                                      {LEVEL_LABELS[lvl]}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => toggleGrantsAccess(def.key)}
                                  className={`rounded border px-2 py-0.5 font-medium ${
                                    sel.grantsAccess
                                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                      : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                  }`}
                                >
                                  {sel.grantsAccess ? "Grants Access + Responsibility" : "Responsibility Only (No New Access)"}
                                </button>
                                {def.minRoleForApprove && (
                                  <span className="text-[10px] text-amber-300">Approve: {def.minRoleForApprove}+</span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. Responsibility, Portfolio Scope & Management Approval */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-700/70 bg-[#0a1626]/70 p-3">
              <div>
                <label className="ff-rules-label mb-1">Responsibility Assignment</label>
                <select
                  className="ff-rules-select text-xs"
                  value={responsibilityType}
                  onChange={(e) => setResponsibilityType(e.target.value as ResponsibilityType)}
                >
                  {(Object.keys(RESPONSIBILITY_LABELS) as ResponsibilityType[]).map(key => (
                    <option key={key} value={key}>
                      {RESPONSIBILITY_LABELS[key].label} — {RESPONSIBILITY_LABELS[key].hint}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="ff-rules-label mb-1">Management Approval Requirement</label>
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-700/70 bg-slate-900/50 p-2.5 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={requiresManagementApproval || hasFinancialGate}
                    disabled={hasFinancialGate}
                    onChange={(e) => setRequiresManagementApproval(e.target.checked)}
                  />
                  <span>
                    Require manager/admin approval before finalizing sensitive actions
                    {hasFinancialGate && (
                      <span className="mt-1 flex items-center gap-1 text-[11px] text-amber-300">
                        <ShieldAlert className="h-3 w-3" />
                        Auto-enforced for selected financial/legal approval access points (separation of duties).
                      </span>
                    )}
                  </span>
                </label>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-700/70 bg-[#0a1626]/70 p-3">
              {/* Independent Carrier Categories Multi-Select */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="ff-rules-label">Carrier Categories ({allCarrierCategories ? "All" : `${selectedCarrierCatIds.length} selected`})</label>
                  <select
                    className="ff-rules-select ff-rules-select--compact py-1 text-[11px]"
                    value={allCarrierCategories ? "all" : "specific"}
                    onChange={(e) => setAllCarrierCategories(e.target.value === "all")}
                  >
                    <option value="all">All Carrier Categories</option>
                    <option value="specific">Specific Carrier Categories</option>
                  </select>
                </div>
                {!allCarrierCategories && (
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        className="ff-rules-input ff-rules-input--search py-1 text-xs"
                        placeholder="Search carrier categories..."
                        value={carrierCatQuery}
                        onChange={(e) => setCarrierCatQuery(e.target.value)}
                      />
                    </div>
                    <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
                      {filteredCarrierCategories.length === 0 ? (
                        <p className="text-xs text-slate-400">No active carrier categories match.</p>
                      ) : (
                        filteredCarrierCategories.map(cat => {
                          const checked = selectedCarrierCatIds.includes(cat.id);
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => toggleCarrierCategory(cat.id)}
                              className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs ${
                                checked
                                  ? "border-[var(--ff-user-accent,#54D3D2)]/60 bg-[var(--ff-user-accent,#54D3D2)]/12 text-white"
                                  : "border-transparent bg-slate-900/40 text-slate-300"
                              }`}
                            >
                              <span>{cat.name} ({cat.memberCount})</span>
                              {checked && <Check className="h-3 w-3 text-[var(--ff-user-accent,#54D3D2)]" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Independent Broker Categories Multi-Select */}
              <div className="space-y-2 border-t border-slate-800 pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="ff-rules-label">Broker Categories ({allBrokerCategories ? "All" : `${selectedBrokerCatIds.length} selected`})</label>
                  <select
                    className="ff-rules-select ff-rules-select--compact py-1 text-[11px]"
                    value={allBrokerCategories ? "all" : "specific"}
                    onChange={(e) => setAllBrokerCategories(e.target.value === "all")}
                  >
                    <option value="all">All Broker Categories</option>
                    <option value="specific">Specific Broker Categories</option>
                  </select>
                </div>
                {!allBrokerCategories && (
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        className="ff-rules-input ff-rules-input--search py-1 text-xs"
                        placeholder="Search broker categories..."
                        value={brokerCatQuery}
                        onChange={(e) => setBrokerCatQuery(e.target.value)}
                      />
                    </div>
                    <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
                      {filteredBrokerCategories.length === 0 ? (
                        <p className="text-xs text-slate-400">No active broker categories configured yet.</p>
                      ) : (
                        filteredBrokerCategories.map(cat => {
                          const checked = selectedBrokerCatIds.includes(cat.id);
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => toggleBrokerCategory(cat.id)}
                              className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs ${
                                checked
                                  ? "border-[var(--ff-user-accent,#54D3D2)]/60 bg-[var(--ff-user-accent,#54D3D2)]/12 text-white"
                                  : "border-transparent bg-slate-900/40 text-slate-300"
                              }`}
                            >
                              <span>{cat.name} ({cat.memberCount})</span>
                              {checked && <Check className="h-3 w-3 text-[var(--ff-user-accent,#54D3D2)]" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 pt-2">
          <button type="button" className="ff-rules-btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="ff-rules-btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? "Saving..." : initial ? "Save Changes" : "Create Rule"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
