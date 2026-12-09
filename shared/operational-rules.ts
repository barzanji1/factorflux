import { z } from "zod";
import type { PermissionKey } from "./schema";

export const AUTHORIZATION_LEVELS = ["view", "review", "manage", "approve", "assign", "export"] as const;
export type AuthorizationLevel = typeof AUTHORIZATION_LEVELS[number];

export const RESPONSIBILITY_TYPES = ["primary_owner", "reviewer", "backup", "escalation", "observer"] as const;
export type ResponsibilityType = typeof RESPONSIBILITY_TYPES[number];

export const PORTFOLIO_SCOPES = ["all", "carrier_categories", "assigned_only"] as const;
export type PortfolioScope = typeof PORTFOLIO_SCOPES[number];

export interface OperationalAccessPointDefinition {
  key: string;
  label: string;
  category: "Follow-Ups & Collections" | "Factoring & Funding" | "Risk, Credit & Legal" | "Operations & Compliance";
  description: string;
  permission: PermissionKey;
  supportedLevels: readonly AuthorizationLevel[];
  routes: readonly string[];
  apiPrefixes: readonly string[];
  requiresManagementApprovalByDefault?: boolean;
  minRoleForApprove?: "manager" | "admin";
}

/**
 * Real, server-backed FactorFlux operational access points.
 * Every entry maps to an existing module permission, route, and API prefix.
 * Admin-only surfaces are intentionally excluded so operational rules cannot escalate to admin.
 */
export const OPERATIONAL_ACCESS_POINTS: readonly OperationalAccessPointDefinition[] = [
  {
    key: "carrier_follow_ups",
    label: "Carrier Follow-Ups",
    category: "Follow-Ups & Collections",
    description: "Manage scheduled carrier outreach, follow-up queues, and portfolio reminders.",
    permission: "followups",
    supportedLevels: ["view", "manage", "assign", "export"],
    routes: ["/follow-up"],
    apiPrefixes: ["/api/follow-ups", "/api/follow-up-clients"],
  },
  {
    key: "broker_follow_ups",
    label: "Broker Follow-Ups",
    category: "Follow-Ups & Collections",
    description: "Handle broker payment verification, confirmation outreach, and follow-up templates.",
    permission: "followups",
    supportedLevels: ["view", "manage", "assign", "export"],
    routes: ["/follow-up"],
    apiPrefixes: ["/api/broker-follow-ups", "/api/confirmation-follow-ups"],
  },
  {
    key: "ar_reviews",
    label: "AR Reviews",
    category: "Follow-Ups & Collections",
    description: "Inspect accounts receivable aging, broker/carrier balances, and delinquency reviews (scoped strictly to AR reports, not unrelated financial reports).",
    permission: "ar_reviews",
    supportedLevels: ["view", "review", "export"],
    routes: ["/aging-report"],
    apiPrefixes: ["/api/reports/aging", "/api/reports/carrier-ar", "/api/reports/broker-ar", "/api/reports/daily-ar", "/api/reports/short-pay"],
  },
  {
    key: "collections",
    label: "Collections",
    category: "Follow-Ups & Collections",
    description: "Work past-due broker collections, disputes, and payment recovery queues.",
    permission: "followups",
    supportedLevels: ["view", "review", "manage", "assign"],
    routes: ["/collections"],
    apiPrefixes: ["/api/collections", "/api/broker-collections"],
  },
  {
    key: "invoice_review",
    label: "Invoice Review",
    category: "Factoring & Funding",
    description: "Review submitted invoices, load details, rate confirmations, and intake completeness.",
    permission: "invoices",
    supportedLevels: ["view", "review", "manage", "assign"],
    routes: ["/invoices"],
    apiPrefixes: ["/api/invoices"],
  },
  {
    key: "funding_approval",
    label: "Funding Approval",
    category: "Factoring & Funding",
    description: "Review funding queue readiness and release approved invoices for funding.",
    permission: "factoring",
    supportedLevels: ["view", "review", "approve"],
    routes: ["/funding-queue", "/factoring"],
    apiPrefixes: ["/api/invoices/funding", "/api/factoring"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "portal_submissions",
    label: "Portal Submissions",
    category: "Factoring & Funding",
    description: "Triage carrier portal load submissions, missing documents, and intake handoff.",
    permission: "portal_submissions",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/portal-submissions"],
    apiPrefixes: ["/api/portal-submissions", "/api/carrier-portal"],
  },
  {
    key: "chargeback_review",
    label: "Chargeback Review",
    category: "Factoring & Funding",
    description: "Evaluate aged receivables, chargeback extensions, and reserve recovery actions.",
    permission: "factoring",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/factoring"],
    apiPrefixes: ["/api/invoices/chargebacks"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "fuel_advance_review",
    label: "Fuel Advance Review",
    category: "Factoring & Funding",
    description: "Review carrier fuel advance requests and monitor payout limits.",
    permission: "fuel_advance",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/fuel-advance"],
    apiPrefixes: ["/api/fuel-advances", "/api/fuel-card-applications"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "payout_review",
    label: "Payout Review",
    category: "Factoring & Funding",
    description: "Verify settlement payouts, ACH/wire disbursements, and cash application batches.",
    permission: "payments",
    supportedLevels: ["view", "review", "approve", "export"],
    routes: ["/payouts", "/cash-application"],
    apiPrefixes: ["/api/payouts", "/api/payments", "/api/cash-applications"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "ucc_review",
    label: "UCC Review",
    category: "Risk, Credit & Legal",
    description: "Review carrier UCC filings, lien evidence, and compliance status.",
    permission: "carriers",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/carrier-legal-review"],
    apiPrefixes: ["/api/clients"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "corporate_review",
    label: "Corporate Review",
    category: "Risk, Credit & Legal",
    description: "Verify carrier corporate standing, entity documents, and legal compliance.",
    permission: "carriers",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/carrier-legal-review"],
    apiPrefixes: ["/api/clients"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "credit_reviews",
    label: "Credit Reviews",
    category: "Risk, Credit & Legal",
    description: "Assess broker creditworthiness, credit limits, and underwriting approvals.",
    permission: "cb_reviews",
    supportedLevels: ["view", "review", "manage", "approve"],
    routes: ["/credit-checks"],
    apiPrefixes: ["/api/credit-checks"],
    requiresManagementApprovalByDefault: true,
    minRoleForApprove: "manager",
  },
  {
    key: "authority_review",
    label: "Authority Review",
    category: "Risk, Credit & Legal",
    description: "Monitor FMCSA operating authority, MC/DOT checks, and safety/insurance alerts.",
    permission: "mc_check",
    supportedLevels: ["view", "review", "manage"],
    routes: ["/fmcsa-authority"],
    apiPrefixes: ["/api/fmcsa", "/api/authority-checks", "/api/authority-alerts"],
  },
  {
    key: "document_verification",
    label: "Document Verification",
    category: "Operations & Compliance",
    description: "Verify BOLs, rate confirmations, PODs, and load paperwork packets.",
    permission: "documents",
    supportedLevels: ["view", "review", "manage"],
    routes: ["/documents"],
    apiPrefixes: ["/api/documents", "/api/load-documents", "/api/document-folders"],
  },
  {
    key: "service_tickets",
    label: "Service Tickets",
    category: "Operations & Compliance",
    description: "Process physical service tickets, broker assignments, and operational review queues.",
    permission: "tickets",
    supportedLevels: ["view", "review", "manage", "assign"],
    routes: ["/tickets"],
    apiPrefixes: ["/api/tickets"],
  },
  {
    key: "reports",
    label: "Reports",
    category: "Operations & Compliance",
    description: "Access operational reporting, aging exports, and portfolio performance views.",
    permission: "reports",
    supportedLevels: ["view", "export"],
    routes: ["/reports"],
    apiPrefixes: ["/api/reports"],
  },
] as const;

export const OPERATIONAL_ACCESS_POINT_MAP = new Map<string, OperationalAccessPointDefinition>(
  OPERATIONAL_ACCESS_POINTS.map(point => [point.key, point]),
);

function requireCanonicalAccessPointKey(key: string): string {
  if (!OPERATIONAL_ACCESS_POINT_MAP.has(key)) {
    throw new Error(`Unknown canonical operational access point key: ${key}`);
  }
  return key;
}

export const OPERATIONAL_ACCESS_POINT_KEYS = Object.freeze({
  CARRIER_FOLLOW_UPS: requireCanonicalAccessPointKey("carrier_follow_ups"),
  BROKER_FOLLOW_UPS: requireCanonicalAccessPointKey("broker_follow_ups"),
  AR_REVIEWS: requireCanonicalAccessPointKey("ar_reviews"),
  COLLECTIONS: requireCanonicalAccessPointKey("collections"),
  INVOICE_REVIEW: requireCanonicalAccessPointKey("invoice_review"),
  FUNDING_APPROVAL: requireCanonicalAccessPointKey("funding_approval"),
  PORTAL_SUBMISSIONS: requireCanonicalAccessPointKey("portal_submissions"),
  CHARGEBACK_REVIEW: requireCanonicalAccessPointKey("chargeback_review"),
  FUEL_ADVANCE_REVIEW: requireCanonicalAccessPointKey("fuel_advance_review"),
  PAYOUT_REVIEW: requireCanonicalAccessPointKey("payout_review"),
  UCC_REVIEW: requireCanonicalAccessPointKey("ucc_review"),
  CORPORATE_REVIEW: requireCanonicalAccessPointKey("corporate_review"),
  CREDIT_REVIEWS: requireCanonicalAccessPointKey("credit_reviews"),
  AUTHORITY_REVIEW: requireCanonicalAccessPointKey("authority_review"),
  DOCUMENT_VERIFICATION: requireCanonicalAccessPointKey("document_verification"),
  SERVICE_TICKETS: requireCanonicalAccessPointKey("service_tickets"),
  REPORTS: requireCanonicalAccessPointKey("reports"),
});

export const operationalRuleAccessPointInputSchema = z.object({
  accessPointKey: z.string().trim().min(1).refine(
    key => OPERATIONAL_ACCESS_POINT_MAP.has(key),
    "Unsupported operational access point",
  ),
  authorizationLevels: z.array(z.enum(AUTHORIZATION_LEVELS)).min(1, "Select at least one authorization level"),
  grantsAccess: z.boolean().default(true),
}).superRefine((val, ctx) => {
  const def = OPERATIONAL_ACCESS_POINT_MAP.get(val.accessPointKey);
  if (!def) return;
  for (const level of val.authorizationLevels) {
    if (!def.supportedLevels.includes(level)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `"${level}" is not supported for ${def.label}`,
        path: ["authorizationLevels"],
      });
    }
  }
});

export const operationalRuleInputSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  description: z.string().trim().max(1000).optional().nullable(),
  agentIds: z.array(z.string().trim().min(1)).default([]),
  agentCategoryIds: z.array(z.number().int().positive()).default([]),
  accessPoints: z.array(operationalRuleAccessPointInputSchema).min(1, "Select at least one operational access point"),
  portfolioScope: z.enum(PORTFOLIO_SCOPES).default("all"),
  allCarrierCategories: z.boolean().default(true),
  carrierCategoryIds: z.array(z.number().int().positive()).default([]),
  allBrokerCategories: z.boolean().default(true),
  brokerCategoryIds: z.array(z.number().int().positive()).default([]),
  responsibilityType: z.enum(RESPONSIBILITY_TYPES).default("primary_owner"),
  requiresManagementApproval: z.boolean().default(false),
  active: z.boolean().default(true),
  priority: z.number().int().min(1).max(1000).default(100),
}).superRefine((val, ctx) => {
  if (val.agentIds.length === 0 && val.agentCategoryIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Assign at least one staff agent or agent category",
      path: ["agentIds"],
    });
  }
  if (!val.allCarrierCategories && val.carrierCategoryIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Select at least one carrier category or choose All Carrier Categories",
      path: ["carrierCategoryIds"],
    });
  }
  if (!val.allBrokerCategories && val.brokerCategoryIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Select at least one broker category or choose All Broker Categories",
      path: ["brokerCategoryIds"],
    });
  }
});

export const operationalRulePatchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  agentIds: z.array(z.string().trim().min(1)).optional(),
  agentCategoryIds: z.array(z.number().int().positive()).optional(),
  accessPoints: z.array(operationalRuleAccessPointInputSchema).min(1).optional(),
  portfolioScope: z.enum(PORTFOLIO_SCOPES).optional(),
  allCarrierCategories: z.boolean().optional(),
  carrierCategoryIds: z.array(z.number().int().positive()).optional(),
  allBrokerCategories: z.boolean().optional(),
  brokerCategoryIds: z.array(z.number().int().positive()).optional(),
  responsibilityType: z.enum(RESPONSIBILITY_TYPES).optional(),
  requiresManagementApproval: z.boolean().optional(),
  active: z.boolean().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
});

export interface OperationalRuleAccessPointItem {
  accessPointKey: string;
  label: string;
  category: OperationalAccessPointDefinition["category"];
  permission: PermissionKey;
  authorizationLevels: AuthorizationLevel[];
  grantsAccess: boolean;
}

export interface EnrichedOperationalRule {
  id: number;
  name: string;
  description: string | null;
  responsibilityType: ResponsibilityType;
  portfolioScope: PortfolioScope;
  allCarrierCategories: boolean;
  carrierCategoryIds: number[];
  carrierCategories: Array<{ id: number; name: string; active: boolean }>;
  allBrokerCategories: boolean;
  brokerCategoryIds: number[];
  brokerCategories: Array<{ id: number; name: string; active: boolean }>;
  agentIds: string[];
  agents: Array<{ id: string; name: string; email: string; role: string }>;
  agentCategoryIds: number[];
  agentCategories: Array<{ id: number; name: string; active: boolean; memberCount: number }>;
  accessPoints: OperationalRuleAccessPointItem[];
  requiresManagementApproval: boolean;
  active: boolean;
  priority: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface EffectiveAccessPointGrant {
  accessPointKey: string;
  label: string;
  category: OperationalAccessPointDefinition["category"];
  permission: PermissionKey;
  levels: AuthorizationLevel[];
  grantsAccess: boolean;
  responsibilities: ResponsibilityType[];
  managementApprovalRequired: boolean;
  sourceRuleIds: number[];
  sourceRuleNames: string[];
  ceilingNotes: string[];
}

export interface EffectiveOperationalAccessResult {
  userId: string;
  role: string;
  basePermissions: string[];
  ruleGrantedPermissions: string[];
  effectivePermissions: string[];
  accessPoints: EffectiveAccessPointGrant[];
  responsibilities: ResponsibilityType[];
  portfolioScope: PortfolioScope;
  allCarrierCategories: boolean;
  carrierCategoryIds: number[];
  allBrokerCategories: boolean;
  brokerCategoryIds: number[];
  matchedRuleIds: number[];
  ceilingNotes: string[];
}

export interface AgentAssignmentOverview {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  agentCategories: Array<{ id: number; name: string }>;
  assignedRules: Array<{ id: number; name: string; responsibilityType: ResponsibilityType; active: boolean; viaCategory?: string }>;
  effectivePermissions: string[];
  ruleGrantedPermissions: string[];
  basePermissions: string[];
  accessPoints: EffectiveAccessPointGrant[];
  responsibilities: ResponsibilityType[];
  carrierCategories: Array<{ id: number; name: string }>;
  allCarrierCategories: boolean;
  brokerCategories: Array<{ id: number; name: string }>;
  allBrokerCategories: boolean;
  portfolioScope: PortfolioScope;
  pendingWork: {
    openTasks: number;
    pendingInvoices: number;
    openFollowUps: number;
    total: number;
  };
  ceilingNotes: string[];
}

/**
 * Pure, deterministic resolver for overlapping operational rules + base RBAC.
 * - Active rules are ordered by priority ASC, id ASC.
 * - Overlapping access points union their allowed authorization levels.
 * - Responsibility-only entries (grantsAccess: false) assign work/responsibility WITHOUT expanding module permissions.
 * - Hard ceilings prevent privilege escalation:
 *   1) Operational rules NEVER grant "admin".
 *   2) Non-managers ("employee") NEVER receive "approve" on manager-gated financial/legal access points;
 *      managementApprovalRequired is forced true and a ceilingNote is recorded.
 */
export function computeEffectiveOperationalAccess(input: {
  userId: string;
  role: string;
  basePermissions: readonly string[];
  rules: ReadonlyArray<{
    id: number;
    name: string;
    active: boolean;
    priority: number;
    responsibilityType: ResponsibilityType;
    portfolioScope: PortfolioScope;
    allCarrierCategories: boolean;
    carrierCategoryIds: readonly number[];
    allBrokerCategories?: boolean;
    brokerCategoryIds?: readonly number[];
    requiresManagementApproval: boolean;
    accessPoints: ReadonlyArray<{
      accessPointKey: string;
      authorizationLevels: readonly AuthorizationLevel[];
      grantsAccess: boolean;
    }>;
  }>;
}): EffectiveOperationalAccessResult {
  const activeRules = [...input.rules]
    .filter(r => r.active)
    .sort((a, b) => (a.priority - b.priority) || (a.id - b.id));

  const isManagerOrAdmin = input.role === "admin" || input.role === "manager";
  const isAdmin = input.role === "admin";

  const byKey = new Map<string, {
    def: OperationalAccessPointDefinition;
    levels: Set<AuthorizationLevel>;
    grantsAccess: boolean;
    responsibilities: Set<ResponsibilityType>;
    managementApprovalRequired: boolean;
    sourceRuleIds: Set<number>;
    sourceRuleNames: Set<string>;
    ceilingNotes: Set<string>;
  }>();

  const allResponsibilities = new Set<ResponsibilityType>();
  const carrierCatIds = new Set<number>();
  const brokerCatIds = new Set<number>();
  let anyAllCarrierCats = false;
  let anyAllBrokerCats = false;
  let anyAssignedOnly = false;
  const globalCeilingNotes = new Set<string>();

  for (const rule of activeRules) {
    allResponsibilities.add(rule.responsibilityType);
    if (rule.portfolioScope === "assigned_only") {
      anyAssignedOnly = true;
    }
    if (rule.allCarrierCategories) {
      anyAllCarrierCats = true;
    } else {
      for (const cid of rule.carrierCategoryIds) carrierCatIds.add(cid);
    }
    if (rule.allBrokerCategories !== false) {
      anyAllBrokerCats = true;
    } else {
      for (const bid of rule.brokerCategoryIds ?? []) brokerCatIds.add(bid);
    }

    for (const ap of rule.accessPoints) {
      const def = OPERATIONAL_ACCESS_POINT_MAP.get(ap.accessPointKey);
      if (!def) continue;

      let bucket = byKey.get(def.key);
      if (!bucket) {
        bucket = {
          def,
          levels: new Set<AuthorizationLevel>(),
          grantsAccess: false,
          responsibilities: new Set<ResponsibilityType>(),
          managementApprovalRequired: Boolean(def.requiresManagementApprovalByDefault),
          sourceRuleIds: new Set<number>(),
          sourceRuleNames: new Set<string>(),
          ceilingNotes: new Set<string>(),
        };
        byKey.set(def.key, bucket);
      }

      bucket.sourceRuleIds.add(rule.id);
      bucket.sourceRuleNames.add(rule.name);
      bucket.responsibilities.add(rule.responsibilityType);
      if (rule.requiresManagementApproval) bucket.managementApprovalRequired = true;

      for (const rawLevel of ap.authorizationLevels) {
        if (!def.supportedLevels.includes(rawLevel)) continue;
        // Enforce separation of duties & financial approval ceilings for non-managers
        if (rawLevel === "approve" && def.minRoleForApprove === "manager" && !isManagerOrAdmin) {
          bucket.managementApprovalRequired = true;
          const note = `${def.label}: "approve" is restricted to managers/admins (separation of duties)`;
          bucket.ceilingNotes.add(note);
          globalCeilingNotes.add(note);
          continue;
        }
        if (rawLevel === "approve" && def.minRoleForApprove === "admin" && !isAdmin) {
          bucket.managementApprovalRequired = true;
          const note = `${def.label}: "approve" is restricted to administrators`;
          bucket.ceilingNotes.add(note);
          globalCeilingNotes.add(note);
          continue;
        }
        bucket.levels.add(rawLevel);
      }

      // Operational rules govern work routing and responsibility only — they never grant RBAC permissions.
      bucket.grantsAccess = false;
    }
  }

  const baseSet = new Set(input.basePermissions.filter(p => p !== "__none__"));
  const effectiveSet = new Set<string>(baseSet);

  const accessPoints: EffectiveAccessPointGrant[] = Array.from(byKey.values())
    .sort((a, b) => a.def.label.localeCompare(b.def.label))
    .map(b => ({
      accessPointKey: b.def.key,
      label: b.def.label,
      category: b.def.category,
      permission: b.def.permission,
      levels: AUTHORIZATION_LEVELS.filter(l => b.levels.has(l)),
      grantsAccess: b.grantsAccess,
      responsibilities: RESPONSIBILITY_TYPES.filter(r => b.responsibilities.has(r)),
      managementApprovalRequired: b.managementApprovalRequired,
      sourceRuleIds: Array.from(b.sourceRuleIds),
      sourceRuleNames: Array.from(b.sourceRuleNames),
      ceilingNotes: Array.from(b.ceilingNotes),
    }));

  const portfolioScope: PortfolioScope = anyAllCarrierCats && anyAllBrokerCats
    ? "all"
    : (carrierCatIds.size > 0 || brokerCatIds.size > 0)
      ? "carrier_categories"
      : anyAssignedOnly
        ? "assigned_only"
        : "all";

  return {
    userId: input.userId,
    role: input.role,
    basePermissions: Array.from(baseSet).sort(),
    ruleGrantedPermissions: [],
    effectivePermissions: Array.from(effectiveSet).sort(),
    accessPoints,
    responsibilities: RESPONSIBILITY_TYPES.filter(r => allResponsibilities.has(r)),
    portfolioScope,
    allCarrierCategories: activeRules.length === 0 ? true : anyAllCarrierCats,
    carrierCategoryIds: Array.from(carrierCatIds).sort((a, b) => a - b),
    allBrokerCategories: activeRules.length === 0 ? true : anyAllBrokerCats,
    brokerCategoryIds: Array.from(brokerCatIds).sort((a, b) => a - b),
    matchedRuleIds: activeRules.map(r => r.id),
    ceilingNotes: Array.from(globalCeilingNotes),
  };
}
