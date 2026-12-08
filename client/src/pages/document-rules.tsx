import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Sidebar from "@/components/layout/sidebar";
import { TopNav, useAdminToast } from "@/components/admin-neu/adapters";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import {
  SUPPORTED_DOCUMENT_TYPES,
  type AgentSummary,
  type BrokerSummary,
  type CarrierSummary,
  type CategorySummary,
  type EnrichedDocumentRule,
} from "@shared/rules-engine";
import {
  OPERATIONAL_ACCESS_POINTS,
  type AgentAssignmentOverview,
  type EnrichedOperationalRule,
  type OperationalAccessPointDefinition,
} from "@shared/operational-rules";
import { SearchableMultiSelect } from "@/components/rules/SearchableMultiSelect";
import { CsvImportModal } from "@/components/rules/CsvImportModal";
import { OperationalRuleModal, type AddStaffAgentInput } from "@/components/rules/OperationalRuleModal";
import { AgentAssignmentsPanel } from "@/components/rules/AgentAssignmentsPanel";
import {
  FileCheck,
  Plus,
  Pencil,
  Trash2,
  Shield,
  Users,
  Truck,
  History,
  Upload,
  Search,
  Globe,
  Filter,
  UserCheck,
  ShieldCheck,
  Building2,
} from "lucide-react";

type TabId =
  | "operational"
  | "agent_assignments"
  | "agent_categories"
  | "carrier_categories"
  | "broker_categories"
  | "document_rules"
  | "audit";

interface AuditLogEntry {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  actorId: string | null;
  actorName: string;
  summary: string;
  createdAt: string;
}

// ─── Stage badge ──────────────────────────────────────────────────────────────

function StageBadge({ stage }: { stage: "start_review" | "approve" }) {
  return stage === "start_review" ? (
    <span className="inline-flex items-center rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-200">
      Begin Review
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
      Approval
    </span>
  );
}

// ─── Rule Dialog ──────────────────────────────────────────────────────────────

function RuleDialog({
  open,
  rule,
  carrierCategories,
  agentCategories,
  agents,
  onClose,
  onSave,
  isSaving,
}: {
  open: boolean;
  rule?: EnrichedDocumentRule | null;
  carrierCategories: CategorySummary[];
  agentCategories: CategorySummary[];
  agents: AgentSummary[];
  onClose: () => void;
  onSave: (payload: Record<string, unknown>) => void;
  isSaving: boolean;
}) {
  const isEdit = !!rule;
  const [docSearch, setDocSearch] = useState("");
  const [documentType, setDocumentType] = useState(rule?.documentType ?? SUPPORTED_DOCUMENT_TYPES[0].value);
  const [label, setLabel] = useState(rule?.label ?? SUPPORTED_DOCUMENT_TYPES[0].label);
  const [description, setDescription] = useState(rule?.description ?? SUPPORTED_DOCUMENT_TYPES[0].description);
  const [required, setRequired] = useState(rule?.required ?? true);
  const [requiredForStage, setRequiredForStage] = useState<"start_review" | "approve">(rule?.requiredForStage ?? "start_review");
  const [sortOrder, setSortOrder] = useState<number>(rule?.sortOrder ?? 10);
  const [active, setActive] = useState(rule?.active ?? true);
  const [allCarrierCategories, setAllCarrierCategories] = useState(rule?.allCarrierCategories ?? true);
  const [carrierCategoryIds, setCarrierCategoryIds] = useState<string[]>(
    (rule?.carrierCategoryIds ?? []).map(String),
  );
  const [allEligibleAgents, setAllEligibleAgents] = useState(rule?.allEligibleAgents ?? true);
  const [agentCategoryIds, setAgentCategoryIds] = useState<string[]>(
    (rule?.agentCategoryIds ?? []).map(String),
  );
  const [agentIds, setAgentIds] = useState<string[]>(rule?.agentIds ?? []);

  useEffect(() => {
    if (!open) return;
    setDocSearch("");
    setDocumentType(rule?.documentType ?? SUPPORTED_DOCUMENT_TYPES[0].value);
    setLabel(rule?.label ?? SUPPORTED_DOCUMENT_TYPES[0].label);
    setDescription(rule?.description ?? SUPPORTED_DOCUMENT_TYPES[0].description);
    setRequired(rule?.required ?? true);
    setRequiredForStage(rule?.requiredForStage ?? "start_review");
    setSortOrder(rule?.sortOrder ?? 10);
    setActive(rule?.active ?? true);
    setAllCarrierCategories(rule?.allCarrierCategories ?? true);
    setCarrierCategoryIds((rule?.carrierCategoryIds ?? []).map(String));
    setAllEligibleAgents(rule?.allEligibleAgents ?? true);
    setAgentCategoryIds((rule?.agentCategoryIds ?? []).map(String));
    setAgentIds(rule?.agentIds ?? []);
  }, [open, rule]);

  const filteredDocTypes = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return SUPPORTED_DOCUMENT_TYPES;
    return SUPPORTED_DOCUMENT_TYPES.filter(
      d =>
        d.label.toLowerCase().includes(q) ||
        d.value.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q),
    );
  }, [docSearch]);

  const carrierCatOptions = useMemo(
    () =>
      carrierCategories.map(c => ({
        value: String(c.id),
        label: c.name,
        sublabel: c.description || undefined,
        badge: `${c.memberCount} carriers`,
        inactive: !c.active,
      })),
    [carrierCategories],
  );

  const agentCatOptions = useMemo(
    () =>
      agentCategories.map(c => ({
        value: String(c.id),
        label: c.name,
        sublabel: c.description || undefined,
        badge: `${c.memberCount} agents`,
        inactive: !c.active,
      })),
    [agentCategories],
  );

  const agentOptions = useMemo(
    () =>
      agents.map(a => ({
        value: a.id,
        label: a.name,
        sublabel: a.email || undefined,
        badge: a.role,
      })),
    [agents],
  );

  const canSubmit =
    Boolean(documentType && label.trim()) &&
    (allCarrierCategories || carrierCategoryIds.length > 0) &&
    (allEligibleAgents || agentCategoryIds.length > 0 || agentIds.length > 0);

  const handleSelectDocType = (val: string) => {
    setDocumentType(val);
    if (!isEdit) {
      const match = SUPPORTED_DOCUMENT_TYPES.find(d => d.value === val);
      if (match) {
        setLabel(match.label);
        setDescription(match.description);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="ff-rules-dialog max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
            <FileCheck className="h-5 w-5" style={{ color: "var(--ff-user-accent-text, #54D3D2)" }} />
            {isEdit ? "Edit Document Rule" : "Add Document Rule"}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            Select a supported document type, target carrier categories, and assign responsible agent categories or individual agents.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          {/* Supported Document Type Searchable Selector */}
          <div className="space-y-2 rounded-xl border border-slate-700/80 bg-[#0a1626] p-3.5">
            <label htmlFor="rule-doc-type-search" className="ff-rules-label">
              Supported Document Type <span className="text-red-400">*</span>
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="rule-doc-type-search"
                type="text"
                value={docSearch}
                onChange={e => setDocSearch(e.target.value)}
                placeholder="Search supported document types (Rate Confirmation, BOL, Lumper Receipt...)"
                className="ff-rules-input pl-8 py-1.5 text-xs"
              />
            </div>
            <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {filteredDocTypes.map(dt => {
                const selected = documentType === dt.value;
                return (
                  <button
                    key={dt.value}
                    type="button"
                    onClick={() => handleSelectDocType(dt.value)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left transition-colors",
                      selected
                        ? "border-transparent text-[#081a2b]"
                        : "border-slate-700/80 bg-[#0e1c2e] text-slate-100 hover:border-slate-500",
                    )}
                    style={
                      selected
                        ? {
                            backgroundColor: "var(--ff-user-accent, #54D3D2)",
                            color: "var(--ff-user-accent-foreground, #081a2b)",
                          }
                        : undefined
                    }
                  >
                    <div className="text-xs font-bold">{dt.label}</div>
                    <div className={cn("text-[11px]", selected ? "opacity-80" : "text-slate-400")}>
                      {dt.value}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="rule-label" className="ff-rules-label">
                Display Label <span className="text-red-400">*</span>
              </label>
              <input
                id="rule-label"
                value={label}
                onChange={e => setLabel(e.target.value)}
                placeholder="e.g. Rate Confirmation"
                className="ff-rules-input"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="rule-stage" className="ff-rules-label">Workflow Stage</label>
                <select
                  id="rule-stage"
                  value={requiredForStage}
                  onChange={e => setRequiredForStage(e.target.value as "start_review" | "approve")}
                  className="ff-rules-select"
                >
                  <option value="start_review">Begin Review</option>
                  <option value="approve">Approval</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="rule-sort" className="ff-rules-label">Sort Order</label>
                <input
                  id="rule-sort"
                  type="number"
                  min={0}
                  value={sortOrder}
                  onChange={e => setSortOrder(parseInt(e.target.value, 10) || 0)}
                  className="ff-rules-input"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rule-desc" className="ff-rules-label">Description</label>
            <textarea
              id="rule-desc"
              rows={2}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Explain when this document is required..."
              className="ff-rules-input"
            />
          </div>

          <div className="flex flex-wrap items-center gap-6 rounded-xl border border-slate-700/80 bg-[#0a1626] px-4 py-3">
            <label className="flex cursor-pointer items-center gap-2.5">
              <Switch checked={required} onCheckedChange={setRequired} />
              <span className="ff-rules-label">Mandatory Requirement</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5">
              <Switch checked={active} onCheckedChange={setActive} />
              <span className="ff-rules-label">Rule Active</span>
            </label>
          </div>

          {/* Carrier Category Scope */}
          <div className="space-y-3 rounded-xl border border-slate-700/80 bg-[#0a1626] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-white">Carrier Category Scope</div>
                <div className="ff-rules-hint">Apply globally to all carriers or target specific carrier categories.</div>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={allCarrierCategories} onCheckedChange={setAllCarrierCategories} />
                <span className="ff-rules-label">All Carrier Categories</span>
              </label>
            </div>
            {!allCarrierCategories && (
              <SearchableMultiSelect
                label="Target Carrier Categories *"
                options={carrierCatOptions}
                selected={carrierCategoryIds}
                onChange={setCarrierCategoryIds}
                placeholder="Search carrier categories (OTR, Dump, Hotshot...)"
                emptyMessage="No carrier categories match your search"
              />
            )}
          </div>

          {/* Agent Responsibility Scope */}
          <div className="space-y-3 rounded-xl border border-slate-700/80 bg-[#0a1626] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-white">Agent Responsibility Assignment</div>
                <div className="ff-rules-hint">
                  Routes responsibility without widening access permissions or overriding funding authorization.
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={allEligibleAgents} onCheckedChange={setAllEligibleAgents} />
                <span className="ff-rules-label">All Eligible Agents</span>
              </label>
            </div>
            {!allEligibleAgents && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <SearchableMultiSelect
                  label="Agent Categories"
                  options={agentCatOptions}
                  selected={agentCategoryIds}
                  onChange={setAgentCategoryIds}
                  placeholder="Search agent categories..."
                  emptyMessage="No agent categories created yet"
                />
                <SearchableMultiSelect
                  label="Individual Agents"
                  options={agentOptions}
                  selected={agentIds}
                  onChange={setAgentIds}
                  placeholder="Search active staff..."
                  emptyMessage="No active staff found"
                />
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <button type="button" className="ff-rules-btn-secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </button>
          <button
            type="button"
            className="ff-rules-btn-primary"
            disabled={isSaving || !canSubmit}
            onClick={() =>
              onSave({
                documentType,
                label: label.trim(),
                description: description.trim() || null,
                required,
                requiredForStage,
                sortOrder,
                active,
                allCarrierCategories,
                carrierCategoryIds: allCarrierCategories ? [] : carrierCategoryIds.map(Number),
                allEligibleAgents,
                agentCategoryIds: allEligibleAgents ? [] : agentCategoryIds.map(Number),
                agentIds: allEligibleAgents ? [] : agentIds,
              })
            }
          >
            {isSaving ? "Saving..." : isEdit ? "Save Changes" : "Add Rule"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Category Dialog ──────────────────────────────────────────────────────────

function CategoryDialog({
  open,
  kind,
  category,
  onClose,
  onSave,
  isSaving,
}: {
  open: boolean;
  kind: "carrier" | "agent" | "broker";
  category?: CategorySummary | null;
  onClose: () => void;
  onSave: (payload: { name: string; description: string | null; active: boolean }) => void;
  isSaving: boolean;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [active, setActive] = useState(category?.active ?? true);

  useEffect(() => {
    if (!open) return;
    setName(category?.name ?? "");
    setDescription(category?.description ?? "");
    setActive(category?.active ?? true);
  }, [open, category]);

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="ff-rules-dialog max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-white">
            {category ? "Edit" : "Create"} {kind === "carrier" ? "Carrier Category" : kind === "broker" ? "Broker Category" : "Agent Category"}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            {kind === "carrier"
              ? "Group carriers for operational access scoping and document rules."
              : kind === "broker"
                ? "Group brokers for independent category-scoped operational access and collections routing."
                : "Group staff agents for rule responsibility and access routing."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label htmlFor="cat-name" className="ff-rules-label">
              Category Name <span className="text-red-400">*</span>
            </label>
            <input
              id="cat-name"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={
                kind === "carrier"
                  ? "e.g. Reefer, Hazmat, Expedited"
                  : kind === "broker"
                    ? "e.g. Dump Brokers, Tier-1 OTR, Enterprise"
                    : "e.g. Senior Review, Dump Desk"
              }
              className="ff-rules-input"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="cat-desc" className="ff-rules-label">Description</label>
            <textarea
              id="cat-desc"
              rows={2}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Optional description..."
              className="ff-rules-input"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2.5">
            <Switch checked={active} onCheckedChange={setActive} />
            <span className="ff-rules-label">Active</span>
          </label>
        </div>

        <DialogFooter className="gap-2">
          <button type="button" className="ff-rules-btn-secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </button>
          <button
            type="button"
            className="ff-rules-btn-primary"
            disabled={isSaving || !name.trim()}
            onClick={() => onSave({ name: name.trim(), description: description.trim() || null, active })}
          >
            {isSaving ? "Saving..." : category ? "Save Changes" : "Create Category"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Member Assignment Dialog ─────────────────────────────────────────────────

function AssignMembersDialog({
  open,
  kind,
  category,
  carriers,
  brokers,
  agents,
  onClose,
  onSave,
  isSaving,
}: {
  open: boolean;
  kind: "carrier" | "agent" | "broker";
  category: CategorySummary | null;
  carriers: CarrierSummary[];
  brokers: BrokerSummary[];
  agents: AgentSummary[];
  onClose: () => void;
  onSave: (memberIds: string[]) => void;
  isSaving: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open || !category) return;
    setSelected((category.memberIds ?? []).map(String));
  }, [open, category]);

  const options = useMemo(() => {
    if (kind === "carrier") {
      return carriers.map(c => ({
        value: String(c.id),
        label: c.name,
        sublabel: c.mcNumber ? `MC# ${c.mcNumber}` : undefined,
        badge: c.cargoType || undefined,
      }));
    }
    if (kind === "broker") {
      return brokers.map(b => ({
        value: String(b.id),
        label: b.name,
        sublabel: b.mcNumber ? `MC# ${b.mcNumber}` : undefined,
        badge: b.status || undefined,
      }));
    }
    return agents.map(a => ({
      value: a.id,
      label: a.name,
      sublabel: a.email || undefined,
      badge: a.role,
    }));
  }, [kind, carriers, brokers, agents]);

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="ff-rules-dialog max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-white">
            Assign {kind === "carrier" ? "Carriers" : kind === "broker" ? "Brokers" : "Agents"} — {category?.name}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            Select which {kind === "carrier" ? "carriers" : kind === "broker" ? "brokers" : "agents"} belong to this category.
          </DialogDescription>
        </DialogHeader>

        <SearchableMultiSelect
          label={kind === "carrier" ? "Carriers" : kind === "broker" ? "Brokers" : "Active Staff Agents"}
          options={options}
          selected={selected}
          onChange={setSelected}
          placeholder={
            kind === "carrier"
              ? "Search carrier name or MC#..."
              : kind === "broker"
                ? "Search broker name or MC#..."
                : "Search agent name or email..."
          }
          maxHeightClass="max-h-64"
        />

        <DialogFooter className="gap-2">
          <button type="button" className="ff-rules-btn-secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </button>
          <button
            type="button"
            className="ff-rules-btn-primary"
            disabled={isSaving}
            onClick={() => onSave(selected)}
          >
            {isSaving ? "Saving..." : `Save Assignments (${selected.length})`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function DocumentRules() {
  const { user } = useAuth();
  const { toast } = useAdminToast();
  const qc = useQueryClient();
  const isAdmin = user?.role === "admin";
  const isManager = user?.role === "manager" || isAdmin;

  const [tab, setTab] = useState<TabId>("operational");

  // Operational rules filters & modals
  const [opSearch, setOpSearch] = useState("");
  const [opAccessFilter, setOpAccessFilter] = useState("all");
  const [opStatusFilter, setOpStatusFilter] = useState("all");
  const [opAgentFilter, setOpAgentFilter] = useState("all");
  const [showAddOpRule, setShowAddOpRule] = useState(false);
  const [preselectedAgentId, setPreselectedAgentId] = useState<string | null>(null);
  const [editOpRule, setEditOpRule] = useState<EnrichedOperationalRule | null>(null);
  const [deleteOpRuleId, setDeleteOpRuleId] = useState<number | null>(null);

  // Document rule filters
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [carrierCatFilter, setCarrierCatFilter] = useState("all");
  const [agentCatFilter, setAgentCatFilter] = useState("all");
  const [agentFilter, setAgentFilter] = useState("all");

  // Document rule & category modals
  const [showAddRule, setShowAddRule] = useState(false);
  const [editRule, setEditRule] = useState<EnrichedDocumentRule | null>(null);
  const [deleteRuleId, setDeleteRuleId] = useState<number | null>(null);

  const [catDialog, setCatDialog] = useState<{ kind: "carrier" | "agent" | "broker"; category?: CategorySummary | null } | null>(null);
  const [assignDialog, setAssignDialog] = useState<{ kind: "carrier" | "agent" | "broker"; category: CategorySummary } | null>(null);
  const [csvTarget, setCsvTarget] = useState<"carrier_categories" | "agent_categories" | "broker_categories" | null>(null);

  // Queries
  const { data: operationalRules = [], isLoading: loadingOpRules } = useQuery<EnrichedOperationalRule[]>({
    queryKey: ["/api/rules/operational"],
  });
  const { data: accessPoints = OPERATIONAL_ACCESS_POINTS as unknown as OperationalAccessPointDefinition[] } = useQuery<OperationalAccessPointDefinition[]>({
    queryKey: ["/api/rules/access-points"],
  });
  const { data: agentAssignmentsData, isLoading: loadingAssignments } = useQuery<{
    agents: AgentAssignmentOverview[];
    summary: {
      activeRules: number;
      totalRules: number;
      assignedAgents: number;
      unassignedAgents: number;
      governedAccessPoints: number;
      supportedAccessPoints: number;
    };
  }>({
    queryKey: ["/api/rules/agent-assignments"],
  });
  const { data: rules = [], isLoading: loadingRules } = useQuery<EnrichedDocumentRule[]>({
    queryKey: ["/api/document-rules"],
  });
  const { data: carrierCategories = [], isLoading: loadingCarrierCats } = useQuery<CategorySummary[]>({
    queryKey: ["/api/rules/carrier-categories"],
  });
  const { data: brokerCategories = [], isLoading: loadingBrokerCats } = useQuery<CategorySummary[]>({
    queryKey: ["/api/rules/broker-categories"],
  });
  const { data: agentCategories = [], isLoading: loadingAgentCats } = useQuery<CategorySummary[]>({
    queryKey: ["/api/rules/agent-categories"],
  });
  const { data: agents = [] } = useQuery<AgentSummary[]>({
    queryKey: ["/api/rules/assignable-agents"],
  });
  const { data: carriers = [] } = useQuery<CarrierSummary[]>({
    queryKey: ["/api/rules/assignable-carriers"],
  });
  const { data: brokers = [] } = useQuery<BrokerSummary[]>({
    queryKey: ["/api/rules/assignable-brokers"],
    enabled: tab === "broker_categories" || Boolean(assignDialog?.kind === "broker"),
  });
  const { data: auditLogs = [], isLoading: loadingAudit } = useQuery<AuditLogEntry[]>({
    queryKey: ["/api/rules/audit-logs"],
    enabled: isManager && tab === "audit",
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["/api/rules/operational"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/agent-assignments"] });
    qc.invalidateQueries({ queryKey: ["/api/document-rules"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/carrier-categories"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/broker-categories"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/agent-categories"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/assignable-agents"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/assignable-carriers"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/assignable-brokers"] });
    qc.invalidateQueries({ queryKey: ["/api/rules/audit-logs"] });
  };

  // Operational Rule mutations
  const createOpRuleMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest("POST", "/api/rules/operational", payload).then(r => r.json()),
    onSuccess: () => {
      toast({ title: "Operational rule created" });
      invalidateAll();
      setShowAddOpRule(false);
      setPreselectedAgentId(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not create operational rule", variant: "destructive", description: err?.message }),
  });

  const updateOpRuleMut = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Record<string, unknown> }) =>
      apiRequest("PUT", `/api/rules/operational/${id}`, payload).then(r => r.json()),
    onSuccess: () => {
      toast({ title: "Operational rule updated" });
      invalidateAll();
      setEditOpRule(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not update operational rule", variant: "destructive", description: err?.message }),
  });

  const deleteOpRuleMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/rules/operational/${id}`),
    onSuccess: () => {
      toast({ title: "Operational rule deleted" });
      invalidateAll();
      setDeleteOpRuleId(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not delete operational rule", variant: "destructive", description: err?.message }),
  });

  // Rule mutations
  const createRuleMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest("POST", "/api/document-rules", payload).then(r => r.json()),
    onSuccess: () => {
      toast({ title: "Document rule created" });
      invalidateAll();
      setShowAddRule(false);
    },
    onError: (err: any) =>
      toast({ title: "Could not create rule", variant: "destructive", description: err?.message }),
  });

  const updateRuleMut = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Record<string, unknown> }) =>
      apiRequest("PUT", `/api/document-rules/${id}`, payload).then(r => r.json()),
    onSuccess: () => {
      toast({ title: "Document rule updated" });
      invalidateAll();
      setEditRule(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not update rule", variant: "destructive", description: err?.message }),
  });

  const deleteRuleMut = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/document-rules/${id}`),
    onSuccess: () => {
      toast({ title: "Document rule deleted" });
      invalidateAll();
      setDeleteRuleId(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not delete rule", variant: "destructive", description: err?.message }),
  });

  // Category mutations
  const categoryBasePath = (kind: "carrier" | "agent" | "broker") =>
    kind === "carrier"
      ? "/api/rules/carrier-categories"
      : kind === "broker"
        ? "/api/rules/broker-categories"
        : "/api/rules/agent-categories";

  const saveCategoryMut = useMutation({
    mutationFn: async ({
      kind,
      id,
      payload,
    }: {
      kind: "carrier" | "agent" | "broker";
      id?: number;
      payload: { name: string; description: string | null; active: boolean };
    }) => {
      const base = categoryBasePath(kind);
      const res = await apiRequest(id ? "PUT" : "POST", id ? `${base}/${id}` : base, payload);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Category saved" });
      invalidateAll();
      setCatDialog(null);
    },
    onError: (err: any) =>
      toast({ title: "Could not save category", variant: "destructive", description: err?.message }),
  });

  const toggleCategoryActiveMut = useMutation({
    mutationFn: async ({ kind, id, active }: { kind: "carrier" | "agent" | "broker"; id: number; active: boolean }) => {
      const base = categoryBasePath(kind);
      const res = await apiRequest("PUT", `${base}/${id}`, { active });
      return res.json();
    },
    onSuccess: () => invalidateAll(),
    onError: (err: any) =>
      toast({ title: "Failed to update status", variant: "destructive", description: err?.message }),
  });

  const saveMembersMut = useMutation({
    mutationFn: async ({ kind, id, memberIds }: { kind: "carrier" | "agent" | "broker"; id: number; memberIds: string[] }) => {
      const base = categoryBasePath(kind);
      const body =
        kind === "carrier"
          ? { clientIds: memberIds.map(Number) }
          : kind === "broker"
            ? { brokerIds: memberIds.map(Number) }
            : { userIds: memberIds };
      const res = await apiRequest("PUT", `${base}/${id}/members`, body);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Category assignments updated" });
      invalidateAll();
      setAssignDialog(null);
    },
    onError: (err: any) =>
      toast({ title: "Failed to update assignments", variant: "destructive", description: err?.message }),
  });

  // Filtered rules
  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter(r => {
      if (stageFilter !== "all" && r.requiredForStage !== stageFilter) return false;
      if (statusFilter === "active" && !r.active) return false;
      if (statusFilter === "inactive" && r.active) return false;
      if (carrierCatFilter === "global" && !r.allCarrierCategories) return false;
      if (
        carrierCatFilter !== "all" &&
        carrierCatFilter !== "global" &&
        !r.allCarrierCategories &&
        !r.carrierCategoryIds.includes(Number(carrierCatFilter))
      ) {
        return false;
      }
      if (
        agentCatFilter !== "all" &&
        !r.allEligibleAgents &&
        !r.agentCategoryIds.includes(Number(agentCatFilter))
      ) {
        return false;
      }
      if (
        agentFilter !== "all" &&
        !r.allEligibleAgents &&
        !r.agentIds.includes(agentFilter)
      ) {
        return false;
      }
      if (q) {
        const hay = [
          r.label,
          r.documentType,
          r.description ?? "",
          ...r.carrierCategories.map(c => c.name),
          ...r.agentCategories.map(c => c.name),
          ...r.agents.map(a => a.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rules, search, stageFilter, statusFilter, carrierCatFilter, agentCatFilter, agentFilter]);

  const filteredOperationalRules = useMemo(() => {
    const q = opSearch.trim().toLowerCase();
    return operationalRules.filter(r => {
      if (opStatusFilter === "active" && !r.active) return false;
      if (opStatusFilter === "inactive" && r.active) return false;
      if (opAccessFilter !== "all" && !r.accessPoints.some(ap => ap.accessPointKey === opAccessFilter)) return false;
      if (opAgentFilter !== "all" && !r.agentIds.includes(opAgentFilter)) return false;
      if (q) {
        const hay = [
          r.name,
          r.description ?? "",
          r.responsibilityType,
          ...r.agents.map(a => `${a.name} ${a.email}`),
          ...r.agentCategories.map(c => c.name),
          ...r.carrierCategories.map(c => c.name),
          ...r.accessPoints.map(ap => `${ap.label} ${ap.authorizationLevels.join(" ")}`),
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [operationalRules, opSearch, opStatusFilter, opAccessFilter, opAgentFilter]);

  const opSummary = useMemo(() => {
    if (agentAssignmentsData?.summary) return agentAssignmentsData.summary;
    const active = operationalRules.filter(r => r.active);
    const governed = new Set<string>();
    for (const r of active) for (const ap of r.accessPoints) governed.add(ap.accessPointKey);
    return {
      activeRules: active.length,
      totalRules: operationalRules.length,
      assignedAgents: 0,
      unassignedAgents: agents.filter(a => a.role !== "admin").length,
      governedAccessPoints: governed.size,
      supportedAccessPoints: accessPoints.length,
    };
  }, [agentAssignmentsData, operationalRules, agents, accessPoints]);

  return (
    <div className="flex h-[100dvh] min-h-[100dvh] bg-[#08121e]">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav
          title="Rules & Access"
          subtitle="Admin Workspace"
          group="Admin"
        />

        <div className="ff-rules-arctic custom-scrollbar flex-1 overflow-auto">
          <div className="mx-auto w-full max-w-[1360px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
            {/* Single Primary Page Header & Upper-Right Action */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  Operational Rules &amp; Agent Access
                </h1>
                <p className="mt-1 text-sm leading-relaxed text-slate-300">
                  Manage staff operational access points, granular authorization levels, responsibility routing, and carrier/broker category scope.
                </p>
              </div>
              {isManager && (
                <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:justify-end">
                  {(tab === "operational" || tab === "agent_assignments") && (
                    <button
                      type="button"
                      className="ff-rules-btn-primary"
                      onClick={() => {
                        setPreselectedAgentId(null);
                        setShowAddOpRule(true);
                      }}
                    >
                      <Plus className="h-4 w-4" />
                      Add Rule
                    </button>
                  )}
                  {tab === "document_rules" && (
                    <button type="button" className="ff-rules-btn-primary" onClick={() => setShowAddRule(true)}>
                      <Plus className="h-4 w-4" />
                      Add Document Rule
                    </button>
                  )}
                  {tab === "carrier_categories" && (
                    <>
                      <button
                        type="button"
                        className="ff-rules-btn-secondary"
                        onClick={() => setCsvTarget("carrier_categories")}
                      >
                        <Upload className="h-4 w-4" />
                        Import CSV
                      </button>
                      <button
                        type="button"
                        className="ff-rules-btn-primary"
                        onClick={() => setCatDialog({ kind: "carrier", category: null })}
                      >
                        <Plus className="h-4 w-4" />
                        New Carrier Category
                      </button>
                    </>
                  )}
                  {tab === "broker_categories" && (
                    <>
                      <button
                        type="button"
                        className="ff-rules-btn-secondary"
                        onClick={() => setCsvTarget("broker_categories")}
                      >
                        <Upload className="h-4 w-4" />
                        Import CSV
                      </button>
                      <button
                        type="button"
                        className="ff-rules-btn-primary"
                        onClick={() => setCatDialog({ kind: "broker", category: null })}
                      >
                        <Plus className="h-4 w-4" />
                        New Broker Category
                      </button>
                    </>
                  )}
                  {tab === "agent_categories" && (
                    <>
                      <button
                        type="button"
                        className="ff-rules-btn-secondary"
                        onClick={() => setCsvTarget("agent_categories")}
                      >
                        <Upload className="h-4 w-4" />
                        Import CSV
                      </button>
                      <button
                        type="button"
                        className="ff-rules-btn-primary"
                        onClick={() => setCatDialog({ kind: "agent", category: null })}
                      >
                        <Plus className="h-4 w-4" />
                        New Agent Category
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Operational KPI Summary Row */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="ff-rules-arctic-stat">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Active Rules</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-white">{opSummary.activeRules}</span>
                  <span className="text-xs font-medium text-slate-400">/ {opSummary.totalRules} total</span>
                </div>
              </div>
              <div className="ff-rules-arctic-stat">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Assigned Agents</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-white">{opSummary.assignedAgents}</span>
                  <span className="text-xs font-medium text-slate-400">covered</span>
                </div>
              </div>
              <div className="ff-rules-arctic-stat">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Operational Access Points</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-white">{opSummary.governedAccessPoints}</span>
                  <span className="text-xs font-medium text-slate-400">/ {opSummary.supportedAccessPoints} supported</span>
                </div>
              </div>
              <div className="ff-rules-arctic-stat">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Unassigned Agents</div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-white">{opSummary.unassignedAgents}</span>
                  <span className="text-xs font-medium text-slate-400">non-admin</span>
                </div>
              </div>
            </div>

            {/* Navigation Tabs */}
            <div className="ff-rules-arctic-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                data-active={tab === "operational"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("operational")}
              >
                <ShieldCheck className="h-4 w-4" />
                Operational Rules ({operationalRules.length})
              </button>
              <button
                type="button"
                role="tab"
                data-active={tab === "agent_assignments"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("agent_assignments")}
              >
                <UserCheck className="h-4 w-4" />
                Agent Assignments ({agentAssignmentsData?.agents.length ?? agents.length})
              </button>
              <button
                type="button"
                role="tab"
                data-active={tab === "agent_categories"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("agent_categories")}
              >
                <Users className="h-4 w-4" />
                Agent Categories ({agentCategories.length})
              </button>
              <button
                type="button"
                role="tab"
                data-active={tab === "carrier_categories"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("carrier_categories")}
              >
                <Truck className="h-4 w-4" />
                Carrier Categories ({carrierCategories.length})
              </button>
              <button
                type="button"
                role="tab"
                data-active={tab === "broker_categories"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("broker_categories")}
              >
                <Building2 className="h-4 w-4" />
                Broker Categories ({brokerCategories.length})
              </button>
              <button
                type="button"
                role="tab"
                data-active={tab === "document_rules"}
                className="ff-rules-arctic-tab"
                onClick={() => setTab("document_rules")}
              >
                <Shield className="h-4 w-4" />
                Document Rules ({rules.length})
              </button>
              {isManager && (
                <button
                  type="button"
                  role="tab"
                  data-active={tab === "audit"}
                  className="ff-rules-arctic-tab"
                  onClick={() => setTab("audit")}
                >
                  <History className="h-4 w-4" />
                  Audit History
                </button>
              )}
            </div>

            {/* TAB 1: OPERATIONAL RULES */}
            {tab === "operational" && (
              <div className="space-y-4">
                <div className="ff-rules-arctic-card p-4">
                  <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                    <Filter className="h-3.5 w-3.5" style={{ color: "var(--ff-user-accent-text, #54D3D2)" }} />
                    Filter Operational Rules
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div className="relative lg:col-span-2">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={opSearch}
                        onChange={e => setOpSearch(e.target.value)}
                        placeholder="Search rule name, agent, access point, or category..."
                        className="ff-rules-input ff-rules-input--search py-1.5 text-xs"
                      />
                    </div>
                    <select
                      aria-label="Filter by operational access point"
                      value={opAccessFilter}
                      onChange={e => setOpAccessFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Access Points</option>
                      {accessPoints.map(ap => (
                        <option key={ap.key} value={ap.key}>{ap.label}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by assigned agent"
                      value={opAgentFilter}
                      onChange={e => setOpAgentFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Staff Agents</option>
                      {agents.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by operational rule status"
                      value={opStatusFilter}
                      onChange={e => setOpStatusFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active Only</option>
                      <option value="inactive">Inactive Only</option>
                    </select>
                  </div>
                </div>

                <div className="ff-rules-arctic-card overflow-hidden">
                  {loadingOpRules ? (
                    <div className="space-y-3 p-6">
                      <Skeleton className="h-12 w-full bg-slate-800/60" />
                      <Skeleton className="h-12 w-full bg-slate-800/60" />
                    </div>
                  ) : filteredOperationalRules.length === 0 ? (
                    <div className="p-10 text-center">
                      <ShieldCheck className="mx-auto h-9 w-9 text-slate-500" />
                      <div className="mt-2 text-sm font-semibold text-white">No operational rules found</div>
                      <p className="mt-1 text-xs text-slate-400">
                        Create an operational rule to assign staff agents and groups to FactorFlux access points and responsibilities.
                      </p>
                      {isManager && (
                        <button
                          type="button"
                          className="ff-rules-btn-primary mt-4"
                          onClick={() => {
                            setPreselectedAgentId(null);
                            setShowAddOpRule(true);
                          }}
                        >
                          <Plus className="h-4 w-4" />
                          Add Rule
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-700/70 bg-slate-900/40 text-[11px] uppercase tracking-wider text-slate-400">
                            <th className="px-4 py-3">Rule &amp; Responsibility</th>
                            <th className="px-4 py-3">Assigned Agents &amp; Groups</th>
                            <th className="px-4 py-3">Operational Access Points</th>
                            <th className="px-4 py-3">Carrier Scope</th>
                            <th className="px-4 py-3">Status</th>
                            {isManager && <th className="px-4 py-3 text-right">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/80">
                          {filteredOperationalRules.map(rule => (
                            <tr key={rule.id} className="hover:bg-slate-800/30">
                              <td className="px-4 py-3 align-top">
                                <div className="font-semibold text-white">{rule.name}</div>
                                {rule.description && (
                                  <div className="mt-0.5 max-w-xs text-[11px] text-slate-400">{rule.description}</div>
                                )}
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                                    {rule.responsibilityType.replace(/_/g, " ")}
                                  </span>
                                  {rule.requiresManagementApproval && (
                                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                                      Mgmt approval
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 align-top">
                                <div className="flex flex-wrap gap-1">
                                  {rule.agents.map(a => (
                                    <span key={a.id} className="rounded border border-slate-700 bg-slate-900/60 px-2 py-0.5 text-[11px] text-slate-200">
                                      {a.name}
                                    </span>
                                  ))}
                                  {rule.agentCategories.map(c => (
                                    <span key={c.id} className="rounded border border-[var(--ff-user-accent,#54D3D2)]/40 bg-[var(--ff-user-accent,#54D3D2)]/12 px-2 py-0.5 text-[11px] text-white">
                                      Group: {c.name} ({c.memberCount})
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-4 py-3 align-top">
                                <div className="flex flex-wrap gap-1">
                                  {rule.accessPoints.map(ap => (
                                    <span
                                      key={ap.accessPointKey}
                                      className="rounded border border-slate-700 bg-slate-900/60 px-2 py-0.5 text-[11px] text-slate-200"
                                    >
                                      {ap.label}
                                      <span className="ml-1 text-[10px] text-[var(--ff-user-accent,#54D3D2)]">
                                        {ap.authorizationLevels.join("/")}
                                      </span>
                                      {!ap.grantsAccess && (
                                        <span className="ml-1 text-[10px] text-amber-300">(resp-only)</span>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-4 py-3 align-top text-slate-300">
                                <div className="space-y-1">
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-slate-400">Carriers: </span>
                                    {rule.allCarrierCategories || rule.carrierCategories.length === 0 ? (
                                      <span>All</span>
                                    ) : (
                                      <span className="inline-flex flex-wrap gap-1">
                                        {rule.carrierCategories.map(c => (
                                          <span key={c.id} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">{c.name}</span>
                                        ))}
                                      </span>
                                    )}
                                  </div>
                                  <div>
                                    <span className="text-[10px] uppercase tracking-wider text-slate-400">Brokers: </span>
                                    {rule.allBrokerCategories !== false || !(rule.brokerCategories?.length) ? (
                                      <span>All</span>
                                    ) : (
                                      <span className="inline-flex flex-wrap gap-1">
                                        {rule.brokerCategories.map(c => (
                                          <span key={c.id} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px]">{c.name}</span>
                                        ))}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3 align-top">
                                {isManager ? (
                                  <Switch
                                    checked={rule.active}
                                    onCheckedChange={checked => updateOpRuleMut.mutate({ id: rule.id, payload: { active: checked } })}
                                    aria-label={`Toggle ${rule.name}`}
                                  />
                                ) : (
                                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${rule.active ? "bg-emerald-500/20 text-emerald-200" : "bg-slate-700 text-slate-300"}`}>
                                    {rule.active ? "Active" : "Inactive"}
                                  </span>
                                )}
                              </td>
                              {isManager && (
                                <td className="px-4 py-3 text-right align-top">
                                  <div className="flex justify-end gap-1.5">
                                    <button
                                      type="button"
                                      className="ff-rules-btn-secondary p-1.5"
                                      onClick={() => setEditOpRule(rule)}
                                      aria-label={`Edit ${rule.name}`}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        className="ff-rules-btn-secondary p-1.5 text-rose-300 hover:border-rose-500/50"
                                        onClick={() => setDeleteOpRuleId(rule.id)}
                                        aria-label={`Delete ${rule.name}`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: AGENT ASSIGNMENTS */}
            {tab === "agent_assignments" && (
              <AgentAssignmentsPanel
                agents={agentAssignmentsData?.agents ?? []}
                loading={loadingAssignments}
                isManager={isManager}
                onAssignRuleForAgent={(agentId) => {
                  setPreselectedAgentId(agentId);
                  setShowAddOpRule(true);
                }}
              />
            )}

            {/* TAB 6: DOCUMENT RULES (subordinate module preserved intact) */}
            {tab === "document_rules" && (
              <div className="space-y-4">
                {/* Compact Document Rules Summary (mutation-refreshed, no polling) */}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="ff-rules-arctic-stat">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Total Document Rules</div>
                    <div className="mt-2 text-xl font-bold text-white">{rules.length}</div>
                  </div>
                  <div className="ff-rules-arctic-stat">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Active Rules</div>
                    <div className="mt-2 text-xl font-bold text-white">{rules.filter(r => r.active).length}</div>
                  </div>
                  <div className="ff-rules-arctic-stat">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Global Rules</div>
                    <div className="mt-2 text-xl font-bold text-white">{rules.filter(r => r.allCarrierCategories).length}</div>
                  </div>
                  <div className="ff-rules-arctic-stat">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">Approval-Stage Gates</div>
                    <div className="mt-2 text-xl font-bold text-white">{rules.filter(r => r.requiredForStage === "approve").length}</div>
                  </div>
                </div>

                {/* Filter Bar */}
                <div className="ff-rules-arctic-card p-4">
                  <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                    <Filter className="h-3.5 w-3.5" style={{ color: "var(--ff-user-accent-text, #54D3D2)" }} />
                    Filter Document Rules
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="relative sm:col-span-2 lg:col-span-1">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        placeholder="Search rule label, doc type, category, agent..."
                        className="ff-rules-input ff-rules-input--search py-1.5 text-xs"
                      />
                    </div>
                    <select
                      aria-label="Filter by carrier category"
                      value={carrierCatFilter}
                      onChange={e => setCarrierCatFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Carrier Categories</option>
                      <option value="global">Global Rules Only</option>
                      {carrierCategories.map(c => (
                        <option key={c.id} value={String(c.id)}>{c.name}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by agent category"
                      value={agentCatFilter}
                      onChange={e => setAgentCatFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Agent Categories</option>
                      {agentCategories.map(c => (
                        <option key={c.id} value={String(c.id)}>{c.name}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by assigned agent"
                      value={agentFilter}
                      onChange={e => setAgentFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Assigned Agents</option>
                      {agents.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by workflow stage"
                      value={stageFilter}
                      onChange={e => setStageFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Stages</option>
                      <option value="start_review">Begin Review</option>
                      <option value="approve">Approval</option>
                    </select>
                    <select
                      aria-label="Filter by status"
                      value={statusFilter}
                      onChange={e => setStatusFilter(e.target.value)}
                      className="ff-rules-select py-1.5 text-xs"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active Only</option>
                      <option value="inactive">Inactive Only</option>
                    </select>
                  </div>
                </div>

                {/* Rules Table */}
                <div className="ff-rules-arctic-card overflow-hidden">
                  {loadingRules ? (
                    <div className="space-y-3 p-5">
                      {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-14 w-full bg-slate-800/70" />)}
                    </div>
                  ) : filteredRules.length === 0 ? (
                    <div className="p-10 text-center text-sm text-slate-300">
                      No rules match the current filters.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="ff-rules-table">
                        <thead>
                          <tr>
                            <th>Document Requirement</th>
                            <th>Stage</th>
                            <th>Carrier Categories</th>
                            <th>Responsible Agents</th>
                            <th>Priority</th>
                            <th>Status</th>
                            {isManager && <th className="text-right">Actions</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRules.map(rule => (
                            <tr key={rule.id} className={cn(!rule.active && "opacity-60")}>
                              <td>
                                <div className="font-semibold text-white">{rule.label}</div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[11px] text-slate-300">{rule.documentType}</span>
                                  {rule.required ? (
                                    <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-200">
                                      Mandatory
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                                      Optional
                                    </span>
                                  )}
                                </div>
                                {rule.description && (
                                  <p className="mt-1 max-w-xs text-xs text-slate-300">{rule.description}</p>
                                )}
                              </td>
                              <td>
                                <StageBadge stage={rule.requiredForStage} />
                              </td>
                              <td>
                                {rule.allCarrierCategories ? (
                                  <span className="ff-rules-chip">
                                    <Globe className="h-3 w-3" /> All Carrier Categories
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {rule.carrierCategories.map(c => (
                                      <span key={c.id} className="ff-rules-chip">
                                        {c.name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td>
                                {rule.allEligibleAgents ? (
                                  <span className="ff-rules-chip-neutral">
                                    <UserCheck className="h-3 w-3" /> All Eligible Agents
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {rule.agentCategories.map(ac => (
                                      <span key={`ac-${ac.id}`} className="ff-rules-chip">
                                        {ac.name}
                                      </span>
                                    ))}
                                    {rule.agents.map(ag => (
                                      <span key={`ag-${ag.id}`} className="ff-rules-chip-neutral">
                                        {ag.name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="font-mono text-xs text-slate-200">#{rule.sortOrder}</td>
                              <td>
                                {isManager ? (
                                  <div className="flex flex-col gap-2">
                                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                                      <Switch
                                        checked={rule.active}
                                        onCheckedChange={v =>
                                          updateRuleMut.mutate({ id: rule.id, payload: { active: v } })
                                        }
                                      />
                                      <span>{rule.active ? "Active" : "Inactive"}</span>
                                    </label>
                                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                                      <Switch
                                        checked={rule.required}
                                        onCheckedChange={v =>
                                          updateRuleMut.mutate({ id: rule.id, payload: { required: v } })
                                        }
                                      />
                                      <span>{rule.required ? "Required" : "Optional"}</span>
                                    </label>
                                  </div>
                                ) : (
                                  <span className="text-xs font-semibold text-slate-200">
                                    {rule.active ? "Active" : "Inactive"}
                                  </span>
                                )}
                              </td>
                              {isManager && (
                                <td>
                                  <div className="flex justify-end gap-1.5">
                                    <button
                                      type="button"
                                      aria-label={`Edit ${rule.label}`}
                                      className="ff-rules-btn-secondary px-2.5 py-1.5"
                                      onClick={() => setEditRule(rule)}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        aria-label={`Delete ${rule.label}`}
                                        className="rounded-lg border border-red-500/40 bg-red-950/40 px-2.5 py-1.5 text-red-200 hover:bg-red-900/50"
                                        onClick={() => setDeleteRuleId(rule.id)}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* CARRIER, BROKER & AGENT CATEGORIES */}
            {(tab === "carrier_categories" || tab === "broker_categories" || tab === "agent_categories") && (() => {
              const catKind: "carrier" | "broker" | "agent" =
                tab === "carrier_categories" ? "carrier" : tab === "broker_categories" ? "broker" : "agent";
              const catLoading =
                catKind === "carrier" ? loadingCarrierCats : catKind === "broker" ? loadingBrokerCats : loadingAgentCats;
              const catList =
                catKind === "carrier" ? carrierCategories : catKind === "broker" ? brokerCategories : agentCategories;
              const memberPlural =
                catKind === "carrier" ? "carriers" : catKind === "broker" ? "brokers" : "agents";
              const memberTitle =
                catKind === "carrier" ? "Carriers" : catKind === "broker" ? "Brokers" : "Agents";
              return (
              <div className="ff-rules-arctic-card overflow-hidden">
                {catLoading ? (
                  <div className="space-y-3 p-5">
                    {[1, 2, 3].map(i => <Skeleton key={i} className="h-14 w-full bg-slate-800/70" />)}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="ff-rules-table">
                      <thead>
                        <tr>
                          <th>Category Name</th>
                          <th>Description</th>
                          <th>Assigned {memberTitle}</th>
                          <th>Status</th>
                          {isManager && <th className="text-right">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {catList.length === 0 ? (
                          <tr>
                            <td colSpan={isManager ? 5 : 4} className="py-10 text-center text-slate-300">
                              No {catKind} categories yet. Create one or import via CSV.
                            </td>
                          </tr>
                        ) : (
                          catList.map(cat => (
                            <tr key={cat.id} className={cn(!cat.active && "opacity-60")}>
                              <td>
                                <div className="font-semibold text-white">{cat.name}</div>
                                <div className="mt-0.5 flex items-center gap-1.5">
                                  <span className="font-mono text-[11px] text-slate-400">{cat.slug}</span>
                                  {cat.cargoType && (
                                    <span className="ff-rules-chip text-[10px]">
                                      Linked Load Type: {cat.cargoType}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="max-w-md text-slate-300">{cat.description || "—"}</td>
                              <td>
                                <span className="ff-rules-chip-neutral">
                                  {cat.memberCount} {memberPlural}
                                </span>
                              </td>
                              <td>
                                {isManager ? (
                                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                                    <Switch
                                      checked={cat.active}
                                      onCheckedChange={v =>
                                        toggleCategoryActiveMut.mutate({
                                          kind: catKind,
                                          id: cat.id,
                                          active: v,
                                        })
                                      }
                                    />
                                    <span>{cat.active ? "Active" : "Inactive"}</span>
                                  </label>
                                ) : (
                                  <span>{cat.active ? "Active" : "Inactive"}</span>
                                )}
                              </td>
                              {isManager && (
                                <td>
                                  <div className="flex justify-end gap-2">
                                    <button
                                      type="button"
                                      className="ff-rules-btn-secondary text-xs"
                                      onClick={() =>
                                        setAssignDialog({
                                          kind: catKind,
                                          category: cat,
                                        })
                                      }
                                    >
                                      <Users className="h-3.5 w-3.5" />
                                      Assign {memberTitle}
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Edit ${cat.name}`}
                                      className="ff-rules-btn-secondary px-2.5 py-1.5"
                                      onClick={() =>
                                        setCatDialog({
                                          kind: catKind,
                                          category: cat,
                                        })
                                      }
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              );
            })()}

            {/* TAB 4: AUDIT HISTORY */}
            {tab === "audit" && isManager && (
              <div className="ff-rules-arctic-card overflow-hidden">
                {loadingAudit ? (
                  <div className="space-y-3 p-5">
                    {[1, 2, 3].map(i => <Skeleton key={i} className="h-12 w-full bg-slate-800/70" />)}
                  </div>
                ) : auditLogs.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-300">
                    No rule or category audit events recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="ff-rules-table">
                      <thead>
                        <tr>
                          <th>Timestamp</th>
                          <th>Actor</th>
                          <th>Entity</th>
                          <th>Action</th>
                          <th>Summary</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map(entry => (
                          <tr key={entry.id}>
                            <td className="whitespace-nowrap font-mono text-xs text-slate-300">
                              {new Date(entry.createdAt).toLocaleString()}
                            </td>
                            <td className="font-semibold text-white">{entry.actorName}</td>
                            <td>
                              <span className="ff-rules-chip-neutral">{entry.entityType}</span>
                            </td>
                            <td>
                              <span className="ff-rules-chip">{entry.action}</span>
                            </td>
                            <td className="text-slate-200">{entry.summary}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add / Edit Rule Dialog */}
      <RuleDialog
        open={showAddRule || !!editRule}
        rule={editRule}
        carrierCategories={carrierCategories}
        agentCategories={agentCategories}
        agents={agents}
        onClose={() => {
          setShowAddRule(false);
          setEditRule(null);
        }}
        onSave={payload => {
          if (editRule) updateRuleMut.mutate({ id: editRule.id, payload });
          else createRuleMut.mutate(payload);
        }}
        isSaving={createRuleMut.isPending || updateRuleMut.isPending}
      />

      {/* Delete Rule Confirmation */}
      <AlertDialog open={deleteRuleId !== null} onOpenChange={open => { if (!open) setDeleteRuleId(null); }}>
        <AlertDialogContent className="ff-rules-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Delete this document rule?</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-300">
              This rule will no longer be enforced during invoice lifecycle or portal submission checks, and the deletion will be recorded in audit history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="ff-rules-btn-secondary">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
              onClick={() => deleteRuleId !== null && deleteRuleMut.mutate(deleteRuleId)}
            >
              Delete Rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Create / Edit Category Dialog */}
      <CategoryDialog
        open={!!catDialog}
        kind={catDialog?.kind ?? "carrier"}
        category={catDialog?.category ?? null}
        onClose={() => setCatDialog(null)}
        onSave={payload => {
          if (!catDialog) return;
          saveCategoryMut.mutate({
            kind: catDialog.kind,
            id: catDialog.category?.id,
            payload,
          });
        }}
        isSaving={saveCategoryMut.isPending}
      />

      {/* Assign Members Dialog */}
      <AssignMembersDialog
        open={!!assignDialog}
        kind={assignDialog?.kind ?? "carrier"}
        category={assignDialog?.category ?? null}
        carriers={carriers}
        brokers={brokers}
        agents={agents}
        onClose={() => setAssignDialog(null)}
        onSave={memberIds => {
          if (!assignDialog) return;
          saveMembersMut.mutate({
            kind: assignDialog.kind,
            id: assignDialog.category.id,
            memberIds,
          });
        }}
        isSaving={saveMembersMut.isPending}
      />

      {/* Create / Edit Operational Rule Modal */}
      <OperationalRuleModal
        open={showAddOpRule || Boolean(editOpRule)}
        initial={editOpRule}
        agents={agents}
        agentCategories={agentCategories}
        carrierCategories={carrierCategories}
        brokerCategories={brokerCategories}
        accessPoints={accessPoints}
        preselectedAgentId={preselectedAgentId}
        canManageAgents={user?.role === "admin"}
        currentUserId={user?.id ?? null}
        onAddAgent={async (payload: AddStaffAgentInput) => {
          const res = await apiRequest("POST", "/api/admin/users", payload);
          const created = await res.json();
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["/api/rules/assignable-agents"] }),
            qc.invalidateQueries({ queryKey: ["/api/rules/agent-assignments"] }),
            qc.invalidateQueries({ queryKey: ["/api/admin/users"] }),
          ]);
          toast({ title: "Staff agent added", description: `${payload.firstName} ${payload.lastName} is now available in Active Staff Agents.` });
          return created?.id ? { id: String(created.id) } : null;
        }}
        onRemoveAgent={async (agentId: string) => {
          await apiRequest("PATCH", `/api/admin/users/${agentId}`, { status: "inactive" });
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["/api/rules/assignable-agents"] }),
            qc.invalidateQueries({ queryKey: ["/api/rules/agent-assignments"] }),
            qc.invalidateQueries({ queryKey: ["/api/rules/operational"] }),
            qc.invalidateQueries({ queryKey: ["/api/admin/users"] }),
          ]);
          toast({ title: "Staff agent deactivated", description: "The agent has been removed from Active Staff Agents." });
        }}
        onClose={() => {
          setShowAddOpRule(false);
          setEditOpRule(null);
          setPreselectedAgentId(null);
        }}
        onSubmit={payload => {
          if (editOpRule) {
            updateOpRuleMut.mutate({ id: editOpRule.id, payload });
          } else {
            createOpRuleMut.mutate(payload);
          }
        }}
        saving={createOpRuleMut.isPending || updateOpRuleMut.isPending}
      />

      {/* Delete Operational Rule Confirmation */}
      <AlertDialog open={deleteOpRuleId !== null} onOpenChange={v => { if (!v) setDeleteOpRuleId(null); }}>
        <AlertDialogContent className="ff-rules-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Delete this operational rule?</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-300">
              Assigned agents will immediately lose any access permissions granted exclusively by this rule, and the deletion will be logged in audit history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="ff-rules-btn-secondary">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
              onClick={() => deleteOpRuleId !== null && deleteOpRuleMut.mutate(deleteOpRuleId)}
            >
              Delete Rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* CSV Import Modal */}
      {csvTarget && (
        <CsvImportModal
          open={!!csvTarget}
          target={csvTarget}
          onClose={() => setCsvTarget(null)}
          onImported={res => {
            toast({
              title: "CSV import complete",
              description: `${res.createdCategories} created, ${res.updatedCategories} updated, ${res.assignmentsCreated} assignments added.`,
            });
            invalidateAll();
          }}
        />
      )}
    </div>
  );
}
