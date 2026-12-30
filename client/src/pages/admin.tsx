import { useEffect, useState } from "react";
import { StaffLink } from "@/components/shared/StaffLink";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAdminToast, AdminPageShell, Button, Badge, Input, Card, CardContent, CardDescription, CardHeader, CardTitle, DialogContent, AlertDialogContent, SelectContent, Tabs as NeuTabs, TabsList as NeuTabList, TabsTrigger as NeuTab, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/admin-neu/adapters";
import "@/components/admin-neu/admin-neu-page.css";
import Sidebar from "@/components/layout/sidebar";
import { TopNav } from "@/components/admin-neu/adapters";
import { PageInsights } from "@/components/PageInsights";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NeuTextarea as Textarea } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Users, Shield, UserPlus, Pencil, Trash2, Ban, CheckCircle,
  Loader2, Mail, Settings2, FileCheck, ClipboardList, Plus,
  AlertCircle, Bell, TrendingUp, Clock, Activity, Download,
  ChevronRight, ChevronLeft, Globe, ExternalLink, KeyRound, RotateCcw,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription,
} from "@/components/ui/form";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRows } from "@/components/ui/skeleton-rows";
import { cn } from "@/lib/utils";
import { ServerArrayPagination, useServerArrayPage } from "@/hooks/use-server-array-page";
import BrokerConfirmationSettings from "@/components/broker-confirmation/settings";
import { ALL_PERMISSIONS } from "@shared/schema";
import { getPermissionCatalog, getRolePresetPermissions } from "@/lib/adminPermissions";
import { StaffName } from "@/components/staff/AgentPresence";
import AccessManager from "@/access/AccessManager";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, accessExpiryDate, isAccessExpired, type AccountType } from "@shared/staff-accounts";

// ─── Types ───────────────────────────────────────────────────────────────────
interface UserRecord {
  id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role: string;
  status?: string;
  createdAt?: string;
  jobTitle?: string;
  profileImageUrl?: string;
  accountType?: AccountType;
  accessExpiresAt?: string | null;
  invitation?: "pending" | "expired" | null;
}

interface DocRequirement {
  id?: number;
  stage: string;
  documentName: string;
  required: boolean;
  description?: string;
}

interface AuditEntry {
  id: number;
  userId: string;
  userName?: string;
  userLastName?: string;
  type: string;
  description: string;
  entityType?: string;
  entityId?: number;
  createdAt?: string;
}

interface PayoutSettings {
  advanceRate: string;
  feeRate: string;
}

interface PreflightSettings {
  rules: Record<string, boolean>;
  dormantDays: number;
  nearAmountTolerance: number;
  nearServiceDateDays: number;
}

const DEFAULT_PREFLIGHT_SETTINGS: PreflightSettings = {
  rules: {
    DUPLICATE_EXACT: true,
    DUPLICATE_NEAR: true,
    CARRIER_DORMANT: true,
    CARRIER_MANUAL_ALERT: true,
    BROKER_MANUAL_ALERT: true,
    BROKER_GRADE_LOW: true,
    BROKER_CHARGEBACKS: true,
    AUTHORITY_INACTIVE: true,
    DOCS_EXPIRED: true,
    CARRIER_OPEN_CHARGEBACK: true,
  },
  dormantDays: 45,
  nearAmountTolerance: 1,
  nearServiceDateDays: 3,
};

const PREFLIGHT_RULE_LABELS: Record<string, string> = {
  DUPLICATE_EXACT: "Exact duplicate invoices",
  DUPLICATE_NEAR: "Near-duplicate invoices",
  CARRIER_DORMANT: "Dormant carrier",
  CARRIER_MANUAL_ALERT: "Carrier manual alerts",
  BROKER_MANUAL_ALERT: "Broker manual alerts",
  BROKER_GRADE_LOW: "Low broker credit grade",
  BROKER_CHARGEBACKS: "Open broker chargebacks",
  AUTHORITY_INACTIVE: "Inactive authority",
  DOCS_EXPIRED: "Expired or missing documents",
  CARRIER_OPEN_CHARGEBACK: "Open carrier chargebacks",
};

// ─── Schemas ─────────────────────────────────────────────────────────────────
const addAgentSchema = z.object({
  firstName: z.string().min(1, "First name required"),
  lastName: z.string().min(1, "Last name required"),
  email: z.string().email("Valid email required"),
  role: z.enum(["employee", "manager", "admin"]),
  accountType: z.enum(ACCOUNT_TYPES),
  accessExpiresOn: z.string(),
  signIn: z.enum(["password", "invitation"]),
  password: z.string(),
}).refine(d => d.signIn === "invitation" || d.password.length >= 6, { message: "Password must be at least 6 characters", path: ["password"] });
const editUserSchema = z.object({
  firstName: z.string().min(1, "First name required"),
  lastName: z.string().min(1, "Last name required"),
  email: z.string().email("Valid email required"),
  role: z.enum(["employee", "manager", "admin"]),
  accountType: z.enum(ACCOUNT_TYPES),
  accessExpiresOn: z.string(),
});
const notifySchema = z.object({
  userId: z.string().min(1, "Select a recipient"),
  subject: z.string().min(1, "Subject required"),
  message: z.string().min(1, "Message required"),
});
const ratesSchema = z.object({
  advanceRate: z.coerce.number().min(1).max(99),
  feeRate: z.coerce.number().min(0).max(50),
}).refine((d) => d.advanceRate + d.feeRate <= 100, { message: "Advance + fee cannot exceed 100%", path: ["feeRate"] });

type AddAgentForm = z.infer<typeof addAgentSchema>;
type EditUserForm = z.infer<typeof editUserSchema>;
type NotifyForm = z.infer<typeof notifySchema>;
type RatesForm = z.infer<typeof ratesSchema>;

// ─── Helpers ─────────────────────────────────────────────────────────────────
const ROLE_BADGE: Record<string, JSX.Element> = {
  admin: <Badge className="ff-badge ff-admin-role-admin">Admin</Badge>,
  manager: <Badge className="ff-badge ff-admin-role-manager">Manager</Badge>,
  employee: <Badge className="ff-badge ff-admin-role-employee">Employee</Badge>,
};
const STATUS_BADGE: Record<string, JSX.Element> = {
  active: <Badge className="ff-badge ff-badge-funded">Active</Badge>,
  suspended: <Badge className="ff-badge ff-badge-pending">Suspended</Badge>,
  inactive: <Badge className="ff-badge ff-badge-draft">Inactive</Badge>,
};

const STAGE_LABELS: Record<string, string> = {
  submission: "Submission",
  approval: "Approval",
  factoring: "Factoring",
  payout: "Payout",
};
const STAGE_COLORS: Record<string, string> = {
  submission: "bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300",
  approval: "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300",
  factoring: "bg-violet-50 text-violet-700 dark:bg-violet-950/30 dark:text-violet-300",
  payout: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300",
};

const DEFAULT_DOC_REQUIREMENTS: DocRequirement[] = [
  { stage: "submission", documentName: "Rate Confirmation", required: true, description: "Signed rate confirmation from broker" },
  { stage: "submission", documentName: "Bill of Lading", required: true, description: "Proof of freight delivery" },
  { stage: "submission", documentName: "Proof of Delivery", required: false, description: "Signed POD from consignee" },
  { stage: "approval", documentName: "Driver ID", required: true, description: "Valid government-issued photo ID" },
  { stage: "approval", documentName: "Carrier Authority", required: true, description: "FMCSA carrier authority documentation" },
  { stage: "factoring", documentName: "W-9 Form", required: true, description: "Tax information form" },
  { stage: "factoring", documentName: "Carrier Setup Form", required: true, description: "TPF carrier onboarding form" },
  { stage: "payout", documentName: "Bank Account Details", required: true, description: "ACH bank information for direct deposit" },
];

const ACTIVITY_ICONS: Record<string, { icon: typeof Activity; color: string }> = {
  document_uploaded: { icon: FileCheck, color: "text-blue-500" },
  invoice_created: { icon: ClipboardList, color: "text-violet-500" },
  invoice_approved: { icon: CheckCircle, color: "text-emerald-500" },
  client_created: { icon: UserPlus, color: "text-indigo-500" },
  default: { icon: Activity, color: "text-slate-400" },
};

const TABS = [
  { id: "users",        label: "Users",                icon: Users        },
  { id: "timetracking", label: "Time Tracking",        icon: Clock        },
  { id: "portal",       label: "Carrier Portal",       icon: Globe        },
  { id: "factoring",    label: "Factoring Settings",   icon: Settings2    },
  { id: "documents",    label: "Doc Requirements",     icon: FileCheck    },
  { id: "audit",        label: "Audit Log",            icon: ClipboardList},
] as const;
type Tab = typeof TABS[number]["id"];

const PERMISSION_CATALOG = getPermissionCatalog(ALL_PERMISSIONS);

// ─── Main Component ───────────────────────────────────────────────────────────
export default function Admin() {
  const { toast } = useAdminToast();
  const queryClient = useQueryClient();
  const [preflightDraft, setPreflightDraft] = useState<PreflightSettings>(DEFAULT_PREFLIGHT_SETTINGS);

  const { data: session } = useQuery<{ user: UserRecord }>({ queryKey: ["/api/auth/verify"] });
  const currentUser = session?.user;

  const [activeTab, setActiveTab] = useState<Tab>("users");
  const [addOpen, setAddOpen] = useState(false);
  const [editUser, setEditUser] = useState<UserRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserRecord | null>(null);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [docItems, setDocItems] = useState<DocRequirement[]>([]);
  const [docsDirty, setDocsDirty] = useState(false);
  const [ttDrillAgent, setTtDrillAgent] = useState<string | null>(null);
  const [permTarget, setPermTarget] = useState<UserRecord | null>(null);
  const [permToggles, setPermToggles] = useState<Record<string, boolean>>({});
  const [generatingTestDocs, setGeneratingTestDocs] = useState(false);

  // Guard: only admin
  if (currentUser && currentUser.role !== "admin") {
    return (
      <div className="flex h-screen">
        <Sidebar />
        <div className="flex flex-1 flex-col overflow-hidden">
          <TopNav title="Team Settings" group="Admin" />
          <main className="flex flex-1 items-center justify-center p-6">
            <Card className="max-w-md w-full text-center">
              <CardHeader>
                <Shield className="h-12 w-12 mx-auto text-red-500 mb-2" />
                <CardTitle className="text-red-600">Access Denied</CardTitle>
                <CardDescription>Admin role required to access this panel.</CardDescription>
              </CardHeader>
            </Card>
          </main>
        </div>
      </div>
    );
  }

  // ─── Queries ──────────────────────────────────────────────────────────────
  const { data: users = [], isLoading: usersLoading } = useQuery<UserRecord[]>({
    queryKey: ["/api/admin/users"],
    enabled: currentUser?.role === "admin",
  });

  const { data: settings } = useQuery<PayoutSettings>({
    queryKey: ["/api/payout-settings"],
  });
  const { data: preflightSettings, isLoading: preflightSettingsLoading, error: preflightSettingsError } = useQuery<Partial<PreflightSettings>>({
    queryKey: ["/api/invoices/preflight/settings"],
    queryFn: async () => {
      const response = await fetch("/api/invoices/preflight/settings", { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load invoice preflight settings");
      return result;
    },
  });

  useEffect(() => {
    if (!preflightSettings) return;
    setPreflightDraft({
      rules: { ...DEFAULT_PREFLIGHT_SETTINGS.rules, ...(preflightSettings.rules || {}) },
      dormantDays: preflightSettings.dormantDays ?? DEFAULT_PREFLIGHT_SETTINGS.dormantDays,
      nearAmountTolerance: preflightSettings.nearAmountTolerance ?? DEFAULT_PREFLIGHT_SETTINGS.nearAmountTolerance,
      nearServiceDateDays: preflightSettings.nearServiceDateDays ?? DEFAULT_PREFLIGHT_SETTINGS.nearServiceDateDays,
    });
  }, [preflightSettings]);

  const { data: docReqs = [] } = useQuery<DocRequirement[]>({
    queryKey: ["/api/admin/doc-requirements"],
  } as any);

  const {
    items: auditLog,
    total: auditTotal,
    page: auditPage,
    pageCount: auditPageCount,
    isLoading: auditLoading,
    isFetching: auditFetching,
    isError: auditError,
    error: auditErrorValue,
    refetch: refetchAudit,
    setPage: setAuditPage,
  } = useServerArrayPage<AuditEntry>("/api/admin/audit-log", { enabled: activeTab === "audit" });

  // ── Time Tracking ────────────────────────────────────────────────────────
  interface TtSummaryRow {
    userId: string; firstName: string | null; lastName: string | null; role: string;
    clockedIn: boolean; clockInTime: string | null; weekHours: number;
    periodHours: number; todayHours: number; lastActivity: string | null;
  }
  interface TtDayEntry { id: number; clockIn: string; clockOut: string | null; hours: number | null; status: string; notes: string | null; }
  interface TtDay { date: string; entries: TtDayEntry[]; totalHours: number; overtime: boolean; }
  interface TtAgentDetail {
    userId: string; firstName: string | null; lastName: string | null; role: string;
    days: TtDay[]; weekTotal: number; weekOvertime: boolean;
  }
  const { data: ttSummary = [], isLoading: ttLoading } = useQuery<TtSummaryRow[]>({
    queryKey: ["/api/time-tracking/summary"],
    enabled: activeTab === "timetracking",
    refetchInterval: activeTab === "timetracking" ? 30000 : false,
  });
  const { data: ttLive = [] } = useQuery<{ userId: string; firstName: string | null; lastName: string | null; clockInTime: string; durationHours: number }[]>({
    queryKey: ["/api/time-tracking/live"],
    enabled: activeTab === "timetracking",
    refetchInterval: activeTab === "timetracking" ? 30000 : false,
  });
  const { data: ttAgentDetail, isLoading: ttAgentLoading } = useQuery<TtAgentDetail>({
    queryKey: ["/api/time-tracking/agent", ttDrillAgent],
    enabled: !!ttDrillAgent,
  });

  // ── Carrier Portal ───────────────────────────────────────────────────────
  interface PortalUserRow {
    id: number; email: string; companyName: string; mcNumber?: string; dotNumber?: string;
    status: "pending" | "active" | "suspended"; createdAt?: string; lastLoginAt?: string; carrierId?: number;
  }
  const { data: portalUsers = [], isLoading: portalLoading } = useQuery<PortalUserRow[]>({
    queryKey: ["/api/carrier-portal/users"],
    enabled: activeTab === "portal",
  });
  const approvePortalMutation = useMutation({
    mutationFn: async ({ id, status }: { id: number; status: string }) => {
      const res = await fetch(`/api/carrier-portal/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Update failed");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carrier-portal/users"] });
      toast({ title: "Portal user updated" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });
  const PORTAL_STATUS_BADGE: Record<string, JSX.Element> = {
    pending:   <Badge className="ff-badge ff-badge-pending">Pending</Badge>,
    active:    <Badge className="ff-badge ff-badge-funded">Active</Badge>,
    suspended: <Badge className="ff-badge ff-badge-pending">Suspended</Badge>,
  };

  function exportTtCsv(rows: TtSummaryRow[], filename = "time-tracking.csv") {
    const header = ["Agent", "Role", "Status", "Today (hrs)", "This Week (hrs)", "Pay Period (hrs)", "Last Activity"];
    const body = rows.map((r) => [
      `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim(),
      r.role,
      r.clockedIn ? "Clocked In" : "Clocked Out",
      r.todayHours.toFixed(2),
      r.weekHours.toFixed(2),
      r.periodHours.toFixed(2),
      r.lastActivity ? new Date(r.lastActivity).toLocaleString() : "—",
    ]);
    const csv = [header, ...body].map((row) => row.join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `Trucking_Pros_Financial_${filename}`;
    a.click();
  }
  function exportAgentCsv(detail: TtAgentDetail) {
    const header = ["Date", "Clock In", "Clock Out", "Hours", "Overtime"];
    const rows: string[][] = [];
    detail.days.forEach((d) => {
      d.entries.forEach((e) => {
        rows.push([
          d.date,
          new Date(e.clockIn).toLocaleTimeString(),
          e.clockOut ? new Date(e.clockOut).toLocaleTimeString() : "—",
          e.hours != null ? e.hours.toFixed(2) : "—",
          d.overtime ? "Yes" : "",
        ]);
      });
    });
    const csv = [header, ...rows].map((r) => r.join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `Trucking_Pros_Financial_time-tracking-${detail.firstName}-${detail.lastName}.csv`;
    a.click();
  }

  // Init doc items from fetched data
  const effectiveDocItems = docsDirty ? docItems : (docReqs.length ? docReqs : DEFAULT_DOC_REQUIREMENTS);

  // ─── Mutations ────────────────────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: async (data: AddAgentForm) => {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create agent");
      return json;
    },
    onSuccess: (created: { welcomeEmailSent?: boolean; invitationSent?: boolean }, data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setAddOpen(false);
      toast({ title: "Agent created", description: data.signIn === "invitation"
        ? (created.invitationSent ? "Invitation link emailed." : "The invitation email was not sent. Use Resend invitation in the agent table.")
        : created.welcomeEmailSent === false
        ? "No welcome email was sent: the public application address is not configured. Share the sign-in details securely."
        : "Welcome email sent with login credentials." });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const inviteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/users/${id}/invitation`, { method: "POST", credentials: "include" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to resend the invitation");
      return json as { invitationSent: boolean };
    },
    onSuccess: ({ invitationSent }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast(invitationSent ? { title: "Invitation sent" }
        : { title: "Invitation not sent", description: "Check the email configuration and try again.", variant: "destructive" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<UserRecord> & { accessExpiresOn?: string } }) => {
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(updates),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update user");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setEditUser(null);
      toast({ title: "User updated" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/users/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to delete user");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setDeleteTarget(null);
      toast({ title: "User removed" });
    },
    onError: (e: Error) => {
      setDeleteTarget(null);
      toast({ title: "Error", description: e.message, variant: "destructive" });
    },
  });

  // ─── Permissions ──────────────────────────────────────────────────────────
  const { data: permData, isLoading: permLoading } = useQuery<{ permissions: string[] }>({
    queryKey: ["/api/admin/users", permTarget?.id, "permissions"],
    queryFn: async () => {
      const res = await fetch(`/api/admin/users/${permTarget!.id}/permissions`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch permissions");
      return res.json();
    },
    enabled: !!permTarget,
  });

  const permMutation = useMutation({
    mutationFn: async ({ id, permissions }: { id: string; permissions: string[] }) => {
      const res = await fetch(`/api/admin/users/${id}/permissions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ permissions }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Failed to save permissions");
      return json;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users", permTarget?.id, "permissions"] });
      window.dispatchEvent(new CustomEvent("factorflux:permissions-changed", { detail: { userId: variables.id } }));
      toast({ title: "Permissions saved", description: `Updated access for ${permTarget?.firstName} ${permTarget?.lastName}` });
      setPermTarget(null);
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const openPermissions = (u: UserRecord) => {
    setPermTarget(u);
  };

  // Sync permToggles when permData loads
  const allKeys = [...ALL_PERMISSIONS];
  const resolvedToggles: Record<string, boolean> = permData
    ? Object.fromEntries(allKeys.map(k => [k, permData.permissions.includes(k)]))
    : Object.fromEntries(allKeys.map(k => [k, false]));

  const activeToggles = permLoading ? resolvedToggles : (Object.keys(permToggles).length > 0 ? permToggles : resolvedToggles);

  const applyRoleDefaults = (role: string) => {
    const defaults = getRolePresetPermissions(role, ALL_PERMISSIONS);
    setPermToggles(Object.fromEntries(allKeys.map(k => [k, defaults.includes(k)])));
  };

  const grantedCount = Object.values(activeToggles).filter(Boolean).length;

  const ratesMutation = useMutation({
    mutationFn: async (data: RatesForm) => {
      const res = await fetch("/api/payout-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Failed to save");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/payout-settings"] });
      toast({ title: "Rates saved", description: "New rates apply to future payouts." });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const preflightSettingsMutation = useMutation({
    mutationFn: async (data: PreflightSettings) => {
      const response = await fetch("/api/invoices/preflight/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not save invoice preflight settings");
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/invoices/preflight/settings"] });
      toast({ title: "Preflight settings saved" });
    },
    onError: (error: Error) => toast({ title: "Could not save preflight settings", description: error.message, variant: "destructive" }),
  });

  const notifyMutation = useMutation({
    mutationFn: async (data: NotifyForm) => {
      const res = await fetch("/api/admin/notify-carrier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ userId: data.userId, subject: data.subject, message: data.message }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Failed to send");
      return json;
    },
    onSuccess: () => {
      setNotifyOpen(false);
      notifyForm.reset();
      toast({ title: "Notification sent" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const saveDocsMutation = useMutation({
    mutationFn: async (items: DocRequirement[]) => {
      const res = await fetch("/api/admin/doc-requirements", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(items),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Failed to save");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/doc-requirements"] });
      setDocsDirty(false);
      toast({ title: "Document requirements saved" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  // ─── Forms ────────────────────────────────────────────────────────────────
  const addForm = useForm<AddAgentForm>({
    resolver: zodResolver(addAgentSchema),
    defaultValues: { firstName: "", lastName: "", email: "", role: "employee", accountType: "staff", accessExpiresOn: "", signIn: "password", password: "" },
  });
  const addSignIn = addForm.watch("signIn");
  const editForm = useForm<EditUserForm>({
    resolver: zodResolver(editUserSchema),
    defaultValues: { firstName: "", lastName: "", email: "", role: "employee", accountType: "staff", accessExpiresOn: "" },
  });
  const notifyForm = useForm<NotifyForm>({
    resolver: zodResolver(notifySchema),
    defaultValues: { userId: "", subject: "", message: "" },
  });
  const ratesForm = useForm<RatesForm>({
    resolver: zodResolver(ratesSchema),
    defaultValues: { advanceRate: 80, feeRate: 3 },
    values: settings ? { advanceRate: Number(settings.advanceRate), feeRate: Number(settings.feeRate) } : undefined,
  });

  const openEdit = (u: UserRecord) => {
    setEditUser(u);
    editForm.reset({ firstName: u.firstName || "", lastName: u.lastName || "", email: u.email || "", role: u.role as any, accountType: u.accountType ?? "staff", accessExpiresOn: accessExpiryDate(u.accessExpiresAt) });
  };
  const handleSuspend = (u: UserRecord) => {
    if (u.id === currentUser?.id) {
      toast({ title: "Not allowed", description: "You cannot suspend your own account.", variant: "destructive" });
      return;
    }
    updateMutation.mutate({ id: u.id, updates: { status: u.status === "active" ? "suspended" : "active" } });
  };
  const isSelf = (id: string) => id === currentUser?.id;

  const downloadTestDocument = async (url: string, filename: string) => {
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.message || `Failed to generate ${filename}`);
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  const handleGenerateTestDocs = async () => {
    setGeneratingTestDocs(true);
    try {
      await downloadTestDocument("/api/test/generate-rate-con", "TEST-001-rate-confirmation.pdf");
      await downloadTestDocument("/api/test/generate-bol", "TEST-001-bill-of-lading.pdf");
      toast({ title: "Test documents generated", description: "Rate confirmation and bill of lading downloaded." });
    } catch (error) {
      toast({
        title: "Generation failed",
        description: error instanceof Error ? error.message : "Could not generate test documents.",
        variant: "destructive",
      });
    } finally {
      setGeneratingTestDocs(false);
    }
  };

  // Doc requirement helpers
  const updateDoc = (idx: number, patch: Partial<DocRequirement>) => {
    setDocItems((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
    setDocsDirty(true);
  };
  const addDocRow = (stage: string) => {
    setDocItems((prev) => [...prev, { stage, documentName: "", required: true, description: "" }]);
    setDocsDirty(true);
  };
  const removeDocRow = (idx: number) => {
    setDocItems((prev) => prev.filter((_, i) => i !== idx));
    setDocsDirty(true);
  };

  const stageGroups = ["submission", "approval", "factoring", "payout"];
  const watchAdvance = ratesForm.watch("advanceRate") ?? 80;
  const watchFee = ratesForm.watch("feeRate") ?? 3;

  return (
    <div className="ff-admin-page flex h-[100dvh] min-h-[100dvh] bg-[#e0e0e0]">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav title="Team Settings" subtitle="User roles, permissions, and system configuration" group="Admin" />
        <AdminPageShell className="custom-scrollbar flex-1 overflow-auto p-6">
          <div data-testid="admin-content-stack" className="mx-auto w-full min-w-0 max-w-7xl space-y-6">
            <PageInsights entity="admin" section={activeTab} title={`${TABS.find((tab) => tab.id === activeTab)?.label ?? "Team"} operations`} />

            {/* ── Stats row ── */}
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[
                { label: "Total Users", value: users.length, icon: Users, color: "text-slate-700 dark:text-slate-300", bg: "bg-slate-50 dark:bg-slate-800/50" },
                { label: "Admins", value: users.filter((u) => u.role === "admin").length, icon: Shield, color: "text-purple-600 dark:text-purple-400", bg: "bg-purple-50 dark:bg-purple-950/30" },
                { label: "Managers", value: users.filter((u) => u.role === "manager").length, icon: UserPlus, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-50 dark:bg-blue-950/30" },
                { label: "Suspended", value: users.filter((u) => u.status === "suspended").length, icon: Ban, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-50 dark:bg-amber-950/30" },
              ].map((stat) => (
                <Card key={stat.label} className="ff-admin-surface ff-stat-card">
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${stat.bg}`}>
                      <stat.icon className={`h-5 w-5 ${stat.color}`} />
                    </div>
                    <div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{stat.label}</p>
                      <p className={`text-2xl font-bold ${stat.color}`}>{stat.value}</p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* ── Tab Navigation ── */}
            <NeuTabs value={activeTab} onValueChange={value => setActiveTab(value as Tab)}>
              <NeuTabList>
                {TABS.map((tab) => (
                  <NeuTab key={tab.id} value={tab.id}>
                    <tab.icon className="h-4 w-4" />
                    {tab.label}
                  </NeuTab>
                ))}
              </NeuTabList>
            </NeuTabs>

            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: USERS                                                     */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {activeTab === "users" && (
              <div className="space-y-4">
              <Card className="ff-admin-surface border border-[hsl(var(--border))]">
                <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <Users className="h-5 w-5" />
                        System Users
                      </CardTitle>
                      <CardDescription>Manage roles, status, and access for all accounts</CardDescription>
                    </div>
                    <div className="flex gap-2">
                      {import.meta.env.DEV && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleGenerateTestDocs}
                          disabled={generatingTestDocs}
                          className="gap-2"
                        >
                          {generatingTestDocs ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                          Generate Test Docs
                        </Button>
                      )}
                      <Button variant="outline" size="sm" onClick={() => setNotifyOpen(true)} className="gap-2">
                        <Bell className="h-4 w-4" />
                        Notify User
                      </Button>
                      <Button size="sm" onClick={() => { addForm.reset(); setAddOpen(true); }} className="gap-2">
                        <UserPlus className="h-4 w-4" />
                        Add Agent
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {usersLoading ? (
                    <SkeletonRows rows={6} cols={5} />
                  ) : users.length === 0 ? (
                    <EmptyState
                      icon={Users}
                      title="No users yet"
                      description="Add the first agent to get started."
                      action={{ label: "Add Agent", onClick: () => setAddOpen(true) }}
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <Table className="ff-data-table">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Name</TableHead>
                            <TableHead>Email</TableHead>
                            <TableHead>Role</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Added</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {users.map((u) => (
                            <TableRow key={u.id} className={u.status === "suspended" ? "opacity-60" : ""}>
                              <TableCell>
                                <div className="flex items-center gap-3">
                                  <img
                                    src={u.profileImageUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent((u.firstName || "?") + "+" + (u.lastName || ""))}&background=3B82F6&color=fff&size=32`}
                                    alt=""
                                    className="h-8 w-8 rounded-full object-cover flex-shrink-0"
                                  />
                                  <div>
                                    <div className="font-medium text-slate-900 dark:text-white text-sm">
                                      <StaffName userId={u.id}>{u.firstName} {u.lastName}</StaffName>
                                      {isSelf(u.id) && <span className="ml-2 text-xs text-slate-400">(you)</span>}
                                    </div>
                                    {u.jobTitle && <div className="text-xs text-slate-400">{u.jobTitle}</div>}
                                    {u.accountType === "demo" && <Badge className="ff-badge ff-badge-pending mt-1 whitespace-nowrap">{ACCOUNT_TYPE_LABELS.demo}</Badge>}
                                    {u.accessExpiresAt && <div className="text-xs text-slate-400">{isAccessExpired(u.accessExpiresAt) ? "Access expired" : "Access ends"} {accessExpiryDate(u.accessExpiresAt)}</div>}
                                    {u.invitation && <div className="text-xs text-slate-400">{u.invitation === "pending" ? "Invitation pending" : "Invitation expired"}</div>}
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="text-slate-600 dark:text-slate-300 text-sm">{u.email || "—"}</TableCell>
                              <TableCell>{ROLE_BADGE[u.role] || <Badge variant="outline">{u.role}</Badge>}</TableCell>
                              <TableCell>{STATUS_BADGE[u.status || "active"] || STATUS_BADGE.active}</TableCell>
                              <TableCell className="text-sm text-slate-500">
                                {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center justify-end gap-1">
                                  <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => { setPermToggles({}); openPermissions(u); }} title="Manage Permissions">
                                    <KeyRound className="h-4 w-4 text-blue-500" />
                                  </Button>
                                  {u.invitation && u.status === "active" && (
                                    <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => inviteMutation.mutate(u.id)} disabled={inviteMutation.isPending} title="Resend invitation">
                                      <Mail className="h-4 w-4" />
                                    </Button>
                                  )}
                                  <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => openEdit(u)} title="Edit">
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  {!isSelf(u.id) && (
                                    <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => handleSuspend(u)} disabled={updateMutation.isPending} title={u.status === "active" ? "Suspend" : "Reactivate"}>
                                      {u.status !== "active" ? <CheckCircle className="h-4 w-4 text-emerald-600" /> : <Ban className="h-4 w-4 text-amber-600" />}
                                    </Button>
                                  )}
                                  {!isSelf(u.id) && (
                                    <Button variant="outline" size="sm" className="h-8 w-8 p-0" onClick={() => setDeleteTarget(u)} title="Remove">
                                      <Trash2 className="h-4 w-4 text-red-500" />
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
              <AccessManager />
              </div>
            )}

            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: FACTORING SETTINGS                                        */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {activeTab === "factoring" && (
              <div className="space-y-5">
                <Card className="rounded-[24px] border border-[hsl(var(--border))]">
                  <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5" />
                      Factoring Rate Configuration
                    </CardTitle>
                    <CardDescription>
                      These rates apply to all new payout records. Existing payouts are not affected.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-6">
                    <Form {...ratesForm}>
                      <form onSubmit={ratesForm.handleSubmit((d) => ratesMutation.mutate(d))} className="space-y-5">
                        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                          <FormField control={ratesForm.control} name="advanceRate" render={({ field }) => (
                            <FormItem>
                              <FormLabel>Advance Rate (%)</FormLabel>
                              <FormControl>
                                <div className="relative">
                                  <Input {...field} type="number" step="0.1" min={1} max={99} className="pr-10" />
                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                                </div>
                              </FormControl>
                              <FormDescription>Percentage of invoice paid to carrier upfront</FormDescription>
                              <FormMessage />
                            </FormItem>
                          )} />
                          <FormField control={ratesForm.control} name="feeRate" render={({ field }) => (
                            <FormItem>
                              <FormLabel>Factoring Fee (%)</FormLabel>
                              <FormControl>
                                <div className="relative">
                                  <Input {...field} type="number" step="0.1" min={0} max={50} className="pr-10" />
                                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                                </div>
                              </FormControl>
                              <FormDescription>Factoring fee deducted from advance amount</FormDescription>
                              <FormMessage />
                            </FormItem>
                          )} />
                        </div>

                        {/* Live preview */}
                        <div className="ff-admin-surface border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-4">Preview — $10,000 invoice</p>
                          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                            {[
                              { label: "Advance", value: `$${((10000 * watchAdvance) / 100).toFixed(2)}`, color: "text-blue-600 dark:text-blue-400" },
                              { label: "Fee", value: `$${((10000 * watchFee) / 100).toFixed(2)}`, color: "text-amber-600 dark:text-amber-400" },
                              { label: "Reserve", value: `$${((10000 * (100 - watchAdvance)) / 100).toFixed(2)}`, color: "text-violet-600 dark:text-violet-400" },
                              { label: "Net Payout", value: `$${((10000 * watchAdvance / 100) - (10000 * watchFee / 100)).toFixed(2)}`, color: "text-emerald-600 dark:text-emerald-400" },
                            ].map(({ label, value, color }) => (
                              <div key={label} className="ff-admin-surface bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3 text-center">
                                <p className="text-xs text-slate-500 mb-1">{label}</p>
                                <p className={`font-bold text-lg ${color}`}>{value}</p>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <Button type="submit" disabled={ratesMutation.isPending} className="gap-2">
                            {ratesMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Settings2 className="h-4 w-4" />}
                            Save Rates
                          </Button>
                        </div>
                      </form>
                    </Form>
                  </CardContent>
                </Card>

                {/* Info card */}
                <NeuNotice severity="ack" className="flex gap-3">
                    <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-amber-700 dark:text-amber-300">
                      <p className="font-semibold mb-1">Rate Change Notice</p>
                      <p>Changing rates only affects new payout records created after this change. All existing payouts retain their original rate snapshot for accurate record-keeping.</p>
                    </div>
                </NeuNotice>

                <Card className="rounded-[24px] border border-[hsl(var(--border))]">
                  <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                    <CardTitle className="flex items-center gap-2"><Shield className="h-5 w-5" />Invoice Preflight Rules</CardTitle>
                    <CardDescription>Configure risk checks shown before invoice creation. Blocking and acknowledgement requirements remain enforced by the invoice service.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5 p-6">
                    {preflightSettingsError && <p role="alert" className="text-sm text-red-600">{(preflightSettingsError as Error).message}</p>}
                    {preflightSettingsLoading ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading preflight settings…</div> : (
                      <>
                        <div className="grid gap-3 md:grid-cols-2">
                          {Object.entries(PREFLIGHT_RULE_LABELS).map(([key, label]) => (
                            <label key={key} className="flex items-center justify-between gap-3 border border-slate-200 p-3 dark:border-slate-700">
                              <span className="text-sm font-medium">{label}</span>
                              <Switch checked={preflightDraft.rules[key] ?? true} onCheckedChange={(checked) => setPreflightDraft((current) => ({ ...current, rules: { ...current.rules, [key]: checked } }))} aria-label={`Enable ${label}`} />
                            </label>
                          ))}
                        </div>
                        <Separator />
                        <div className="grid gap-4 md:grid-cols-3">
                          <div className="space-y-1.5">
                            <Label htmlFor="preflight-dormant-days">Dormant carrier threshold (days)</Label>
                            <Input id="preflight-dormant-days" type="number" min="1" step="1" value={preflightDraft.dormantDays} onChange={(event) => setPreflightDraft((current) => ({ ...current, dormantDays: Number(event.target.value) }))} />
                            <p className="text-xs text-slate-500">Flag carriers with no processed invoice beyond this age.</p>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="preflight-near-amount">Near-duplicate amount tolerance ($)</Label>
                            <Input id="preflight-near-amount" type="number" min="0" step="0.01" value={preflightDraft.nearAmountTolerance} onChange={(event) => setPreflightDraft((current) => ({ ...current, nearAmountTolerance: Number(event.target.value) }))} />
                            <p className="text-xs text-slate-500">Maximum amount difference for a possible duplicate.</p>
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="preflight-near-days">Near-duplicate service-date window (days)</Label>
                            <Input id="preflight-near-days" type="number" min="0" step="1" value={preflightDraft.nearServiceDateDays} onChange={(event) => setPreflightDraft((current) => ({ ...current, nearServiceDateDays: Number(event.target.value) }))} />
                            <p className="text-xs text-slate-500">Maximum service-date difference for a possible duplicate.</p>
                          </div>
                        </div>
                        <div className="flex justify-end">
                          <Button type="button" onClick={() => preflightSettingsMutation.mutate(preflightDraft)} disabled={preflightSettingsMutation.isPending || preflightSettingsLoading || preflightSettingsError != null || !Number.isFinite(preflightDraft.dormantDays) || !Number.isInteger(preflightDraft.dormantDays) || preflightDraft.dormantDays < 1 || !Number.isFinite(preflightDraft.nearAmountTolerance) || preflightDraft.nearAmountTolerance < 0 || !Number.isFinite(preflightDraft.nearServiceDateDays) || !Number.isInteger(preflightDraft.nearServiceDateDays) || preflightDraft.nearServiceDateDays < 0} className="gap-2">
                            {preflightSettingsMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Settings2 className="h-4 w-4" />}
                            Save Preflight Settings
                          </Button>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
                <BrokerConfirmationSettings />
              </div>
            )}

            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: DOCUMENT REQUIREMENTS                                     */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {activeTab === "documents" && (
              <Card className="rounded-[24px] border border-[hsl(var(--border))]">
                <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <FileCheck className="h-5 w-5" />
                        Document Requirements
                      </CardTitle>
                      <CardDescription>Configure which documents are required at each workflow stage</CardDescription>
                    </div>
                    <div className="flex gap-2">
                      {docsDirty && (
                        <Button onClick={() => saveDocsMutation.mutate(effectiveDocItems)} disabled={saveDocsMutation.isPending} className="gap-2">
                          {saveDocsMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck className="h-4 w-4" />}
                          Save Changes
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="p-6 space-y-8">
                  {stageGroups.map((stage) => {
                    const stageDocs = effectiveDocItems.filter((d) => d.stage === stage);
                    return (
                      <div key={stage} className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Badge className={cn("border-0", STAGE_COLORS[stage])}>
                              {STAGE_LABELS[stage]}
                            </Badge>
                            <span className="text-xs text-slate-400">{stageDocs.length} document{stageDocs.length !== 1 ? "s" : ""}</span>
                          </div>
                          <Button variant="outline" size="sm" onClick={() => addDocRow(stage)} className="gap-1 h-7 text-xs">
                            <Plus className="h-3 w-3" /> Add
                          </Button>
                        </div>

                        {stageDocs.length === 0 ? (
                          <div className="ff-admin-surface border border-dashed border-slate-200 dark:border-slate-700 py-4 text-center text-sm text-slate-400">
                            No documents configured for this stage
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {stageDocs.map((doc, relIdx) => {
                              const globalIdx = effectiveDocItems.map((d, i) => ({ d, i })).filter(({ d }) => d.stage === stage)[relIdx]?.i ?? -1;
                              return (
                                <div key={relIdx} className="ff-admin-surface flex items-start gap-3 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3">
                                  <Switch
                                    checked={doc.required}
                                    onCheckedChange={(v) => updateDoc(globalIdx, { required: v })}
                                    className="mt-0.5 flex-shrink-0"
                                  />
                                  <div className="flex-1 min-w-0 grid grid-cols-1 gap-2 md:grid-cols-2">
                                    <Input
                                      value={doc.documentName}
                                      onChange={(e) => updateDoc(globalIdx, { documentName: e.target.value })}
                                      placeholder="Document name"
                                      className="h-8 text-sm"
                                    />
                                    <Input
                                      value={doc.description || ""}
                                      onChange={(e) => updateDoc(globalIdx, { description: e.target.value })}
                                      placeholder="Description (optional)"
                                      className="h-8 text-sm"
                                    />
                                  </div>
                                  <div className="flex items-center gap-1 flex-shrink-0">
                                    <Badge variant={doc.required ? "default" : "outline"} className="text-xs hidden sm:inline-flex">
                                      {doc.required ? "Required" : "Optional"}
                                    </Badge>
                                    <Button variant="outline" size="sm" onClick={() => removeDocRow(globalIdx)} className="h-7 w-7 p-0 text-red-600">
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <Separator />
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            )}

            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: AUDIT LOG                                                 */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: CARRIER PORTAL                                           */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {activeTab === "portal" && (
              <div className="space-y-4">
                {/* Quick stats + link to submissions */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    { label: "Registered Carriers", value: portalUsers.length, color: "text-blue-600 dark:text-blue-400", bg: "bg-blue-50 dark:bg-blue-950/30" },
                    { label: "Pending Approval", value: portalUsers.filter(u => u.status === "pending").length, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-50 dark:bg-amber-950/30" },
                    { label: "Active Carriers", value: portalUsers.filter(u => u.status === "active").length, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-50 dark:bg-emerald-950/30" },
                  ].map((s) => (
                    <Card key={s.label} className="ff-admin-surface ff-stat-card">
                      <CardContent className="p-4 flex items-center gap-3">
                        <div className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${s.bg}`}>
                          <Globe className={`h-5 w-5 ${s.color}`} />
                        </div>
                        <div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{s.label}</p>
                          <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>

                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Registered Carrier Accounts</h3>
                  <StaffLink href="/portal-submissions" className="flex items-center gap-1.5 text-xs text-blue-600 hover:underline">
                    <ExternalLink className="h-3.5 w-3.5" />
                    View all submissions
                  </StaffLink>
                </div>

                <Card className="ff-admin-surface border border-[hsl(var(--border))]">
                  <CardContent className="p-0">
                    {portalLoading ? (
                      <SkeletonRows rows={5} cols={5} />
                    ) : portalUsers.length === 0 ? (
                      <EmptyState icon={Globe} title="No registered carriers" description="Carriers will appear here once they register through the portal." />
                    ) : (
                      <div className="overflow-x-auto">
                        <Table className="ff-data-table">
                          <TableHeader>
                            <TableRow>
                              <TableHead>Company</TableHead>
                              <TableHead>Email</TableHead>
                              <TableHead>MC / DOT</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead>Registered</TableHead>
                              <TableHead>Last Login</TableHead>
                              <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {portalUsers.map((u) => (
                              <TableRow key={u.id}>
                                <TableCell className="font-medium">{u.companyName}</TableCell>
                                <TableCell className="text-sm text-slate-500">{u.email}</TableCell>
                                <TableCell className="text-xs text-slate-500">
                                  {u.mcNumber && <p>MC: {u.mcNumber}</p>}
                                  {u.dotNumber && <p>DOT: {u.dotNumber}</p>}
                                  {!u.mcNumber && !u.dotNumber && "—"}
                                </TableCell>
                                <TableCell>{PORTAL_STATUS_BADGE[u.status]}</TableCell>
                                <TableCell className="text-xs text-slate-400">
                                  {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                                </TableCell>
                                <TableCell className="text-xs text-slate-400">
                                  {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : "Never"}
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    {u.status === "pending" && (
                                      <Button
                                        size="sm"
                                        className="h-8 px-3 text-xs"
                                        onClick={() => approvePortalMutation.mutate({ id: u.id, status: "active" })}
                                        disabled={approvePortalMutation.isPending}
                                      >
                                        Approve
                                      </Button>
                                    )}
                                    {u.status === "active" && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 px-3 text-xs text-amber-700"
                                        onClick={() => approvePortalMutation.mutate({ id: u.id, status: "suspended" })}
                                        disabled={approvePortalMutation.isPending}
                                      >
                                        Suspend
                                      </Button>
                                    )}
                                    {u.status === "suspended" && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 px-3 text-xs text-emerald-700"
                                        onClick={() => approvePortalMutation.mutate({ id: u.id, status: "active" })}
                                        disabled={approvePortalMutation.isPending}
                                      >
                                        Reinstate
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <NeuNotice severity="info" className="flex items-center gap-3 text-sm">
                  <Globe className="h-4 w-4 flex-shrink-0" />
                  <span>The carrier portal is accessible at <span className="font-mono font-semibold">/portal</span> — share this link with carriers to let them self-register.</span>
                </NeuNotice>
              </div>
            )}

            {/* ══════════════════════════════════════════════════════════════ */}
            {/* TAB: TIME TRACKING                                            */}
            {/* ══════════════════════════════════════════════════════════════ */}
            {activeTab === "timetracking" && !ttDrillAgent && (
              <div className="space-y-4">
                {/* Live Now Banner */}
                {ttLive.length > 0 && (
                  <NeuNotice severity="info" className="flex flex-wrap items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500">
                      <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
                    </div>
                    <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">
                      {ttLive.length} agent{ttLive.length > 1 ? "s" : ""} currently clocked in:
                    </p>
                    {ttLive.map((a) => (
                      <Badge key={a.userId} className="bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-300">
                        <><StaffName userId={a.userId}>{a.firstName} {a.lastName}</StaffName> — {a.durationHours.toFixed(1)} h</>
                      </Badge>
                    ))}
                  </NeuNotice>
                )}

                <Card className="ff-admin-surface border border-[hsl(var(--border))]">
                  <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          <Clock className="h-5 w-5" />
                          Agent Time Tracking
                        </CardTitle>
                        <CardDescription>Weekly and pay-period hours for all agents — auto-refreshes every 30 s</CardDescription>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => exportTtCsv(ttSummary)} className="gap-2">
                        <Download className="h-4 w-4" />
                        Export CSV
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {ttLoading ? (
                      <SkeletonRows rows={6} cols={6} />
                    ) : ttSummary.length === 0 ? (
                      <EmptyState icon={Clock} title="No time entries yet" description="Agents will appear here once they clock in." />
                    ) : (
                      <div className="overflow-x-auto">
                        <Table className="ff-data-table">
                          <TableHeader>
                            <TableRow>
                              <TableHead>Agent</TableHead>
                              <TableHead>Role</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-right">Today</TableHead>
                              <TableHead className="text-right">This Week</TableHead>
                              <TableHead className="text-right">Pay Period</TableHead>
                              <TableHead>Last Activity</TableHead>
                              <TableHead />
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {ttSummary.map((row) => (
                              <TableRow key={row.userId}>
                                <TableCell>
                                  <div className="flex items-center gap-2">
                                    <img
                                      src={`https://ui-avatars.com/api/?name=${encodeURIComponent((row.firstName ?? "?") + "+" + (row.lastName ?? ""))}&background=3B82F6&color=fff&size=28`}
                                      alt="" className="h-7 w-7 rounded-full"
                                    />
                                    <span className="font-medium"><StaffName userId={row.userId}>{row.firstName} {row.lastName}</StaffName></span>
                                  </div>
                                </TableCell>
                                <TableCell>{ROLE_BADGE[row.role]}</TableCell>
                                <TableCell>
                                  {row.clockedIn ? (
                                    <div className="flex items-center gap-1.5">
                                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                                      <span className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                                        Live — since {row.clockInTime ? new Date(row.clockInTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-400">Clocked Out</span>
                                  )}
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">
                                  {row.todayHours > 0 ? (
                                    <><span className={row.todayHours > 8 ? "text-amber-600 font-semibold" : ""}>{row.todayHours.toFixed(2)} h</span><div className="ff-admin-hours ml-auto mt-1"><span style={{ width: `${Math.min((row.todayHours / 8) * 100, 100)}%` }} /></div></>
                                  ) : <span className="text-slate-400">—</span>}
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">
                                  {row.weekHours > 0 ? (
                                    <><span className={row.weekHours > 40 ? "text-red-600 font-semibold" : ""}>{row.weekHours.toFixed(2)} h</span><div className="ff-admin-hours ml-auto mt-1"><span style={{ width: `${Math.min((row.weekHours / 40) * 100, 100)}%` }} /></div></>
                                  ) : <span className="text-slate-400">—</span>}
                                </TableCell>
                                <TableCell className="text-right font-mono text-sm">
                                  {row.periodHours > 0 ? <><span>{row.periodHours.toFixed(2)} h</span><div className="ff-admin-hours ml-auto mt-1"><span style={{ width: `${Math.min((row.periodHours / 80) * 100, 100)}%` }} /></div></> : <span className="text-slate-400">—</span>}
                                </TableCell>
                                <TableCell className="text-xs text-slate-400">
                                  {row.lastActivity ? new Date(row.lastActivity).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                                </TableCell>
                                <TableCell className="text-right">
                                  <Button variant="outline" size="sm" onClick={() => setTtDrillAgent(row.userId)} className="gap-1.5 text-xs">
                                    <ChevronRight className="h-4 w-4" />
                                    Detail
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* ── Agent Drill-Down ──────────────────────────────────────────── */}
            {activeTab === "timetracking" && !!ttDrillAgent && (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <Button variant="outline" size="sm" onClick={() => setTtDrillAgent(null)} className="gap-2">
                    <ChevronLeft className="h-4 w-4" />
                    Back
                  </Button>
                  {ttAgentDetail && (
                    <>
                      <h2 className="text-lg font-semibold">
                        <StaffName userId={ttAgentDetail.userId}>{ttAgentDetail.firstName} {ttAgentDetail.lastName}</StaffName>
                      </h2>
                      {ROLE_BADGE[ttAgentDetail.role]}
                      {ttAgentDetail.weekOvertime && (
                        <Badge className="bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300">OT this week</Badge>
                      )}
                      <div className="ml-auto flex items-center gap-2">
                        <span className="text-sm text-slate-500">Week total: <span className="font-semibold text-slate-800 dark:text-white">{ttAgentDetail.weekTotal.toFixed(2)} h</span></span>
                        <Button variant="outline" size="sm" onClick={() => exportAgentCsv(ttAgentDetail)} className="gap-2">
                          <Download className="h-4 w-4" />
                          Export
                        </Button>
                      </div>
                    </>
                  )}
                </div>

                <Card className="rounded-[24px] border border-[hsl(var(--border))]">
                  <CardContent className="p-0">
                    {ttAgentLoading ? (
                      <SkeletonRows rows={7} cols={5} />
                    ) : !ttAgentDetail || ttAgentDetail.days.length === 0 ? (
                      <EmptyState icon={Clock} title="No entries found" description="This agent has no recorded time entries." />
                    ) : (
                      <div className="custom-scrollbar max-h-[600px] overflow-y-auto">
                        {ttAgentDetail.days.map((day) => (
                          <div key={day.date} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                            <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-900/60 px-5 py-2">
                              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                                {new Date(day.date + "T12:00:00").toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}
                              </span>
                              <span className="ml-auto text-sm font-mono text-slate-600 dark:text-slate-400">
                                {day.totalHours.toFixed(2)} h
                              </span>
                              {day.overtime && (
                                <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 text-[10px]">
                                  OT &gt; 8h
                                </Badge>
                              )}
                            </div>
                            {day.entries.map((e) => (
                              <div key={e.id} className="flex items-center gap-4 px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                                <div className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-400 min-w-[120px]">
                                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                                  {new Date(e.clockIn).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                </div>
                                <span className="text-slate-400 text-xs">→</span>
                                <div className="text-sm text-slate-600 dark:text-slate-400 min-w-[100px]">
                                  {e.clockOut ? new Date(e.clockOut).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : (
                                    <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                      Active
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-sm text-slate-700 dark:text-slate-300">
                                  {e.hours != null ? `${e.hours.toFixed(2)} h` : "—"}
                                </div>
                                {e.notes && (
                                  <div className="text-xs text-slate-400 truncate max-w-[200px]">{e.notes}</div>
                                )}
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {activeTab === "audit" && (
              <Card className="rounded-[24px] border border-[hsl(var(--border))]">
                <CardHeader className="border-b border-slate-100 dark:border-slate-800">
                  <CardTitle className="flex items-center gap-2">
                    <ClipboardList className="h-5 w-5" />
                    Audit Log
                  </CardTitle>
                  <CardDescription>Complete record of system events and user actions</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {auditLoading ? (
                    <SkeletonRows rows={8} cols={4} />
                  ) : auditError ? (
                    <NeuNotice severity="block" role="alert" className="flex items-center justify-between gap-3 text-sm">
                      <span>{auditErrorValue instanceof Error ? auditErrorValue.message : "Could not load audit history."}</span>
                      <Button type="button" variant="outline" onClick={() => void refetchAudit()}>Retry</Button>
                    </NeuNotice>
                  ) : auditLog.length === 0 ? (
                    <EmptyState icon={ClipboardList} title="No audit events yet" description="System events will appear here as users perform actions." />
                  ) : (
                    <div className="custom-scrollbar max-h-[600px] overflow-y-auto">
                      {auditLog.map((entry) => {
                        const iconData = ACTIVITY_ICONS[entry.type] ?? ACTIVITY_ICONS.default;
                        const IconComp = iconData.icon;
                        return (
                          <div key={entry.id} className="flex items-start gap-3 border-b border-slate-100 dark:border-slate-800 px-5 py-3 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                            <div className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800">
                              <IconComp className={cn("h-4 w-4", iconData.color)} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm text-slate-800 dark:text-slate-200">{entry.description}</p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                                <StaffName userId={entry.userId}>{entry.userName && entry.userLastName ? `${entry.userName} ${entry.userLastName}` : entry.userId}</StaffName>
                                {entry.entityType && <Badge variant="outline" className="h-4 px-1.5 text-[10px]">{entry.entityType}</Badge>}
                              </div>
                            </div>
                            <div className="flex-shrink-0 flex items-center gap-1.5 text-xs text-slate-400">
                              <Clock className="h-3 w-3" />
                              {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "—"}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {!auditLoading && !auditError && (
                    <ServerArrayPagination
                      page={auditPage}
                      pageCount={auditPageCount}
                      total={auditTotal}
                      onPageChange={setAuditPage}
                      disabled={auditFetching}
                    />
                  )}
                </CardContent>
              </Card>
            )}

          </div>
        </AdminPageShell>
      </div>

      {/* ── Add Agent ─────────────────────────────────────────────────────── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="ff-admin-surface sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5" /> Add New Agent</DialogTitle>
            <DialogDescription>Create a new agent account. {addSignIn === "invitation" ? "An invitation link to set a password will be emailed." : "A welcome email with login credentials will be sent automatically."}</DialogDescription>
          </DialogHeader>
          <Form {...addForm}>
            <form onSubmit={addForm.handleSubmit((d) => createMutation.mutate(d))} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <FormField control={addForm.control} name="firstName" render={({ field }) => (
                  <FormItem><FormLabel>First Name</FormLabel><FormControl><Input {...field} placeholder="Jane" /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={addForm.control} name="lastName" render={({ field }) => (
                  <FormItem><FormLabel>Last Name</FormLabel><FormControl><Input {...field} placeholder="Doe" /></FormControl><FormMessage /></FormItem>
                )} />
              </div>
              <FormField control={addForm.control} name="email" render={({ field }) => (
                <FormItem><FormLabel>Email Address</FormLabel><FormControl><Input {...field} type="email" placeholder="jane.doe@example.com" /></FormControl><FormMessage /></FormItem>
              )} />
              <div className="grid grid-cols-2 gap-3">
                <FormField control={addForm.control} name="role" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Role</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        <SelectItem value="employee">Employee</SelectItem>
                        <SelectItem value="manager">Manager</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={addForm.control} name="accountType" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Account Type</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        {ACCOUNT_TYPES.map(type => <SelectItem key={type} value={type}>{ACCOUNT_TYPE_LABELS[type]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormField control={addForm.control} name="signIn" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Sign-in Setup</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        <SelectItem value="password">Temporary password</SelectItem>
                        <SelectItem value="invitation">Invitation link</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={addForm.control} name="accessExpiresOn" render={({ field }) => (
                  <FormItem><FormLabel>Access Expires</FormLabel><FormControl><Input {...field} type="date" /></FormControl>
                    <p className="text-xs text-slate-500">Optional. Blank means no expiration.</p><FormMessage /></FormItem>
                )} />
              </div>
              {addSignIn === "password" && <FormField control={addForm.control} name="password" render={({ field }) => (
                <FormItem><FormLabel>Temporary Password</FormLabel><FormControl><Input {...field} type="password" placeholder="Min 6 characters" /></FormControl><FormMessage /></FormItem>
              )} />}
              <NeuNotice severity="info" className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 flex-shrink-0" />
                {addSignIn === "invitation" ? "A single-use link, valid for 48 hours, will be emailed." : "Login credentials will be emailed to the agent automatically."}
              </NeuNotice>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending}>
                  {createMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Creating...</> : "Create Agent"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* ── Edit User ─────────────────────────────────────────────────────── */}
      <Dialog open={!!editUser} onOpenChange={(o) => { if (!o) setEditUser(null); }}>
        <DialogContent className="ff-admin-surface sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Pencil className="h-5 w-5" /> Edit User</DialogTitle>
            <DialogDescription>Update name, email, or role for <StaffName userId={editUser?.id}>{editUser?.firstName} {editUser?.lastName}</StaffName>.</DialogDescription>
          </DialogHeader>
          <Form {...editForm}>
            <form onSubmit={editForm.handleSubmit((d) => { if (editUser) updateMutation.mutate({ id: editUser.id, updates: d }); })} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <FormField control={editForm.control} name="firstName" render={({ field }) => (
                  <FormItem><FormLabel>First Name</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={editForm.control} name="lastName" render={({ field }) => (
                  <FormItem><FormLabel>Last Name</FormLabel><FormControl><Input {...field} /></FormControl><FormMessage /></FormItem>
                )} />
              </div>
              <FormField control={editForm.control} name="email" render={({ field }) => (
                <FormItem><FormLabel>Email</FormLabel><FormControl><Input {...field} type="email" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={editForm.control} name="role" render={({ field }) => (
                <FormItem>
                  <FormLabel>Role</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value} disabled={isSelf(editUser?.id || "")}>
                    <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="employee">Employee</SelectItem>
                      <SelectItem value="manager">Manager</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                  {isSelf(editUser?.id || "") && <p className="text-xs text-slate-500">You cannot change your own role.</p>}
                  <FormMessage />
                </FormItem>
              )} />
              <div className="grid grid-cols-2 gap-3">
                <FormField control={editForm.control} name="accountType" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Account Type</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={isSelf(editUser?.id || "")}>
                      <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                      <SelectContent>
                        {ACCOUNT_TYPES.map(type => <SelectItem key={type} value={type}>{ACCOUNT_TYPE_LABELS[type]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={editForm.control} name="accessExpiresOn" render={({ field }) => (
                  <FormItem><FormLabel>Access Expires</FormLabel><FormControl><Input {...field} type="date" disabled={isSelf(editUser?.id || "")} /></FormControl>
                    <p className="text-xs text-slate-500">Blank means no expiration.</p><FormMessage /></FormItem>
                )} />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" onClick={() => setEditUser(null)}>Cancel</Button>
                <Button type="submit" disabled={updateMutation.isPending}>
                  {updateMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...</> : "Save Changes"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirm ────────────────────────────────────────────────── */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <AlertDialogContent className="ff-admin-surface">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="h-5 w-5" /> Remove User Account
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>They lose access immediately and leave the staff list. Their records and history are kept. This cannot be undone.</p>
                <div className="ff-admin-surface px-4 py-3">
                  <p className="font-semibold text-[var(--ff-backoffice-ink)] text-sm"><StaffName userId={deleteTarget?.id}>{deleteTarget?.firstName} {deleteTarget?.lastName}</StaffName></p>
                  {deleteTarget?.email && <p className="text-sm text-[var(--ff-backoffice-muted)]">{deleteTarget.email}</p>}
                  {deleteTarget?.role && <p className="text-xs text-[var(--ff-backoffice-muted)] capitalize mt-1">{deleteTarget.role}</p>}
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700 text-white"
              onClick={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Removing...</> : "Remove Account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Notify User ───────────────────────────────────────────────────── */}
      <Dialog open={notifyOpen} onOpenChange={setNotifyOpen}>
        <DialogContent className="ff-admin-surface sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Bell className="h-5 w-5" /> Send Notification</DialogTitle>
            <DialogDescription>Send an in-app notification to a user. Use this to request missing information or communicate important updates.</DialogDescription>
          </DialogHeader>
          <Form {...notifyForm}>
            <form onSubmit={notifyForm.handleSubmit((d) => notifyMutation.mutate(d))} className="space-y-4">
              <FormField control={notifyForm.control} name="userId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Recipient</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger><SelectValue placeholder="Select user…" /></SelectTrigger></FormControl>
                    <SelectContent>
                      {users.filter((u) => !isSelf(u.id)).map((u) => (
                        <SelectItem key={u.id} value={u.id}><StaffName userId={u.id}>{u.firstName} {u.lastName}</StaffName> ({u.role})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={notifyForm.control} name="subject" render={({ field }) => (
                <FormItem>
                  <FormLabel>Subject</FormLabel>
                  <FormControl><Input {...field} placeholder="e.g. Missing documentation required" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={notifyForm.control} name="message" render={({ field }) => (
                <FormItem>
                  <FormLabel>Message</FormLabel>
                  <FormControl><Textarea {...field} rows={4} placeholder="Please provide the missing Bill of Lading for invoice INV-004…" className="resize-none" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <NeuNotice severity="ack" className="flex items-center gap-2 text-sm">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                This will appear as a warning notification in the user's notification center.
              </NeuNotice>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" onClick={() => setNotifyOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={notifyMutation.isPending}>
                  {notifyMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Sending...</> : "Send Notification"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* ── Permissions Dialog ─────────────────────────────────────────────── */}
      <Dialog open={!!permTarget} onOpenChange={(o) => { if (!o) { setPermTarget(null); setPermToggles({}); } }}>
        <DialogContent
          data-testid="admin-permissions-dialog"
          className="ff-admin-permissions-dialog w-[calc(100vw-2rem)] max-w-[680px] max-h-[85dvh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="ff-admin-permissions-icon h-5 w-5" />
              Permissions — <StaffName userId={permTarget?.id}>{permTarget?.firstName} {permTarget?.lastName}</StaffName>
            </DialogTitle>
            <DialogDescription className="ff-admin-permissions-description">
              Toggle exactly what this agent can access. Admin always sees everything regardless of these settings.
            </DialogDescription>
          </DialogHeader>

          {permLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
            </div>
          ) : (
            <div className="space-y-5 py-2">
              {/* Header bar */}
              <div className="ff-admin-permissions-summary flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <p className="ff-admin-permissions-summary-copy text-sm">
                  <span className="ff-admin-permissions-count font-semibold">{grantedCount}</span> of {allKeys.length} permissions granted
                </p>
                <div className="ff-admin-permissions-defaults flex flex-wrap gap-2">
                  {(["employee", "manager", "admin"] as const).map((r) => (
                    <Button
                      key={r}
                      size="sm"
                      variant="outline"
                      className="ff-admin-permissions-default-button h-8 gap-1 px-2 text-xs capitalize"
                      onClick={() => applyRoleDefaults(r)}
                    >
                      <RotateCcw className="h-3 w-3" />
                      {r} defaults
                    </Button>
                  ))}
                </div>
              </div>

              {/* Permission sections */}
              {PERMISSION_CATALOG.map((section) => (
                 <div key={section.id} className="ff-admin-permissions-section">
                   <div className="ff-admin-permissions-section-heading mb-2 flex items-center gap-2 px-3 py-2">
                    <p className="ff-admin-permissions-section-label text-[10px] font-bold uppercase tracking-widest">{section.label}</p>
                    <div className="ff-admin-permissions-divider flex-1 border-t" />
                    <Button
                      type="button"
                       className="ff-admin-permissions-bulk-button !min-h-8 px-3 py-1 text-[10px]"
                      onClick={() => {
                        const allOn = section.items.every(i => activeToggles[i.key]);
                        setPermToggles(prev => ({
                          ...resolvedToggles,
                          ...prev,
                          ...Object.fromEntries(section.items.map(i => [i.key, !allOn])),
                        }));
                      }}
                    >
                      {section.items.every(i => activeToggles[i.key]) ? "Disable all" : "Enable all"}
                    </Button>
                  </div>
                   <div className="ff-admin-permissions-grid grid grid-cols-2 gap-x-3 gap-y-3 p-3 pt-1 sm:grid-cols-3">
                    {section.items.map((item) => (
                       <div key={item.key} className="ff-admin-permissions-item flex items-center justify-between gap-3 px-3 py-2.5">
                        <Label htmlFor={`perm-${item.key}`} className="ff-admin-permissions-item-label min-w-0 cursor-pointer text-sm font-medium">
                          {item.label}
                        </Label>
                        <Switch
                          className="ff-admin-permissions-switch"
                          id={`perm-${item.key}`}
                          checked={!!activeToggles[item.key]}
                          onCheckedChange={(val) =>
                            setPermToggles(prev => ({
                              ...resolvedToggles,
                              ...prev,
                              [item.key]: val,
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              {/* Footer actions */}
              <div className="ff-admin-permissions-footer flex justify-end gap-2 pt-3">
                <Button variant="outline" onClick={() => { setPermTarget(null); setPermToggles({}); }}>
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    const granted = allKeys.filter(k => activeToggles[k]);
                    permMutation.mutate({ id: permTarget!.id, permissions: granted });
                  }}
                  disabled={permMutation.isPending}
                >
                  {permMutation.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : "Save Permissions"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
