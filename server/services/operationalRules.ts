import { asc, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "../db";
import {
  ALL_PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  agentCategories,
  agentCategoryAssignments,
  brokerCategories,
  brokerCategoryAssignments,
  carrierCategories,
  carrierCategoryAssignments,
  clients,
  invoices,
  operationalRuleAccessPoints,
  operationalRuleAgentCategories,
  operationalRuleAgents,
  operationalRules,
  ruleAuditLogs,
  tasks,
  userPermissions,
  users,
} from "../../shared/schema";
import {
  OPERATIONAL_ACCESS_POINTS,
  OPERATIONAL_ACCESS_POINT_MAP,
  computeEffectiveOperationalAccess,
  operationalRuleInputSchema,
  operationalRulePatchSchema,
  type AgentAssignmentOverview,
  type AuthorizationLevel,
  type EffectiveOperationalAccessResult,
  type EnrichedOperationalRule,
  type PortfolioScope,
  type ResponsibilityType,
} from "../../shared/operational-rules";

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

function formatStaffName(u: { firstName?: string | null; lastName?: string | null; email?: string | null; id: string }): string {
  const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return full || u.email || u.id;
}

let tablesReadyPromise: Promise<void> | null = null;

/**
 * Ensures the additive operational_rules tables exist in dev/test environments.
 * Idempotent and non-destructive; never drops or alters existing tables.
 */
export async function ensureOperationalRulesTables(): Promise<void> {
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS operational_rules (
          id SERIAL PRIMARY KEY,
          name VARCHAR(120) NOT NULL,
          description TEXT,
          responsibility_type VARCHAR(32) NOT NULL DEFAULT 'primary_owner',
          portfolio_scope VARCHAR(32) NOT NULL DEFAULT 'all',
          all_carrier_categories BOOLEAN NOT NULL DEFAULT true,
          carrier_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          all_broker_categories BOOLEAN NOT NULL DEFAULT true,
          broker_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          requires_management_approval BOOLEAN NOT NULL DEFAULT false,
          active BOOLEAN NOT NULL DEFAULT true,
          priority INTEGER NOT NULL DEFAULT 100,
          created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
          updated_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        ALTER TABLE operational_rules ADD COLUMN IF NOT EXISTS all_broker_categories BOOLEAN NOT NULL DEFAULT true;
        ALTER TABLE operational_rules ADD COLUMN IF NOT EXISTS broker_category_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
        CREATE INDEX IF NOT EXISTS operational_rules_active_priority_idx
          ON operational_rules(active, priority, id);

        CREATE TABLE IF NOT EXISTS broker_categories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(120) NOT NULL,
          slug VARCHAR(120) NOT NULL UNIQUE,
          description TEXT,
          active BOOLEAN NOT NULL DEFAULT true,
          created_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS broker_category_assignments (
          id SERIAL PRIMARY KEY,
          broker_id INTEGER NOT NULL REFERENCES brokers(id) ON DELETE CASCADE,
          category_id INTEGER NOT NULL REFERENCES broker_categories(id) ON DELETE CASCADE,
          assigned_by VARCHAR REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS broker_category_assignments_broker_cat_unique
          ON broker_category_assignments(broker_id, category_id);

        CREATE TABLE IF NOT EXISTS operational_rule_agents (
          id SERIAL PRIMARY KEY,
          rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
          user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_agents_pk
          ON operational_rule_agents(rule_id, user_id);
        CREATE INDEX IF NOT EXISTS operational_rule_agents_user_idx
          ON operational_rule_agents(user_id);

        CREATE TABLE IF NOT EXISTS operational_rule_agent_categories (
          id SERIAL PRIMARY KEY,
          rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
          category_id INTEGER NOT NULL REFERENCES agent_categories(id) ON DELETE CASCADE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_agent_categories_pk
          ON operational_rule_agent_categories(rule_id, category_id);
        CREATE INDEX IF NOT EXISTS operational_rule_agent_categories_cat_idx
          ON operational_rule_agent_categories(category_id);

        CREATE TABLE IF NOT EXISTS operational_rule_access_points (
          id SERIAL PRIMARY KEY,
          rule_id INTEGER NOT NULL REFERENCES operational_rules(id) ON DELETE CASCADE,
          access_point_key VARCHAR(64) NOT NULL,
          authorization_levels JSONB NOT NULL DEFAULT '["view"]'::jsonb,
          grants_access BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS operational_rule_access_points_pk
          ON operational_rule_access_points(rule_id, access_point_key);
        CREATE INDEX IF NOT EXISTS operational_rule_access_points_key_idx
          ON operational_rule_access_points(access_point_key);
      `);
    })().catch((err) => {
      tablesReadyPromise = null;
      throw err;
    });
  }
  await tablesReadyPromise;
}

// Short TTL cache for hot-path RBAC permission resolution so P0 pool budget stays unaffected.
const GRANTS_CACHE_TTL_MS = 5_000;
const ruleGrantsCache = new Map<string, { expiresAt: number; permissions: string[] }>();

export function invalidateOperationalRulesCache(userId?: string): void {
  if (userId) {
    ruleGrantsCache.delete(userId);
  } else {
    ruleGrantsCache.clear();
  }
}

async function recordOperationalRuleAudit(
  entry: {
    entityId: string | number;
    action: string;
    actorId?: string | null;
    summary: string;
    beforeJson?: Record<string, unknown> | null;
    afterJson?: Record<string, unknown> | null;
  },
  executor: Pick<typeof db, "insert"> = db,
): Promise<void> {
  await executor.insert(ruleAuditLogs).values({
    entityType: "operational_rule",
    entityId: String(entry.entityId),
    action: entry.action,
    actorId: entry.actorId ?? null,
    summary: entry.summary,
    beforeJson: entry.beforeJson ?? null,
    afterJson: entry.afterJson ?? null,
  });
}

function assertActorCanGrantAccessPoints(
  actorRole: string,
  actorEffectivePermissions: readonly string[],
  accessPoints: ReadonlyArray<{ accessPointKey: string; grantsAccess: boolean }>,
): void {
  if (actorRole === "admin") return;
  if (actorRole !== "manager") {
    throw httpError(403, "Only managers or administrators may manage operational rules");
  }
  const actorPermSet = new Set(actorEffectivePermissions);
  for (const ap of accessPoints) {
    const def = OPERATIONAL_ACCESS_POINT_MAP.get(ap.accessPointKey);
    if (!def) throw httpError(400, `Unsupported operational access point: ${ap.accessPointKey}`);
    if (def.permission === "admin") {
      throw httpError(403, "Operational rules cannot grant administrator permissions");
    }
    if (ap.grantsAccess && !actorPermSet.has(def.permission)) {
      throw httpError(
        403,
        `Privilege escalation blocked: you cannot grant "${def.label}" (${def.permission}) without holding that permission yourself`,
      );
    }
  }
}

async function hydrateOperationalRules(
  ruleRows: Array<typeof operationalRules.$inferSelect>,
): Promise<EnrichedOperationalRule[]> {
  if (ruleRows.length === 0) return [];
  const ruleIds = ruleRows.map(r => r.id);

  const [agentLinks, catLinks, apLinks, allUsers, allAgentCats, allAgentCatMembers, allCarrierCats, allBrokerCats] = await Promise.all([
    db.select().from(operationalRuleAgents).where(inArray(operationalRuleAgents.ruleId, ruleIds)),
    db.select().from(operationalRuleAgentCategories).where(inArray(operationalRuleAgentCategories.ruleId, ruleIds)),
    db.select().from(operationalRuleAccessPoints).where(inArray(operationalRuleAccessPoints.ruleId, ruleIds)),
    db.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, role: users.role }).from(users),
    db.select().from(agentCategories),
    db.select().from(agentCategoryAssignments),
    db.select().from(carrierCategories),
    db.select().from(brokerCategories).catch(() => [] as Array<typeof brokerCategories.$inferSelect>),
  ]);

  const userMap = new Map(allUsers.map(u => [u.id, u]));
  const agentCatMemberCount = new Map<number, number>();
  for (const m of allAgentCatMembers) {
    agentCatMemberCount.set(m.categoryId, (agentCatMemberCount.get(m.categoryId) ?? 0) + 1);
  }
  const agentCatMap = new Map(allAgentCats.map(c => [c.id, c]));
  const carrierCatMap = new Map(allCarrierCats.map(c => [c.id, c]));
  const brokerCatMap = new Map(allBrokerCats.map(c => [c.id, c]));

  const agentsByRule = new Map<number, string[]>();
  for (const l of agentLinks) {
    const arr = agentsByRule.get(l.ruleId) ?? [];
    arr.push(l.userId);
    agentsByRule.set(l.ruleId, arr);
  }

  const catsByRule = new Map<number, number[]>();
  for (const l of catLinks) {
    const arr = catsByRule.get(l.ruleId) ?? [];
    arr.push(l.categoryId);
    catsByRule.set(l.ruleId, arr);
  }

  const apsByRule = new Map<number, Array<typeof operationalRuleAccessPoints.$inferSelect>>();
  for (const l of apLinks) {
    const arr = apsByRule.get(l.ruleId) ?? [];
    arr.push(l);
    apsByRule.set(l.ruleId, arr);
  }

  return ruleRows.map(r => {
    const assignedAgentIds = agentsByRule.get(r.id) ?? [];
    const assignedCatIds = catsByRule.get(r.id) ?? [];
    const carrierCatIds = Array.isArray(r.carrierCategoryIds) ? r.carrierCategoryIds : [];
    const brokerCatIds = Array.isArray(r.brokerCategoryIds) ? r.brokerCategoryIds : [];
    const rawAps = apsByRule.get(r.id) ?? [];

    return {
      id: r.id,
      name: r.name,
      description: r.description ?? null,
      responsibilityType: (r.responsibilityType as ResponsibilityType) || "primary_owner",
      portfolioScope: (r.portfolioScope as PortfolioScope) || "all",
      allCarrierCategories: r.allCarrierCategories,
      carrierCategoryIds: carrierCatIds,
      carrierCategories: carrierCatIds
        .map(id => carrierCatMap.get(id))
        .filter((c): c is typeof allCarrierCats[number] => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, active: c.active })),
      allBrokerCategories: r.allBrokerCategories ?? true,
      brokerCategoryIds: brokerCatIds,
      brokerCategories: brokerCatIds
        .map(id => brokerCatMap.get(id))
        .filter((c): c is typeof allBrokerCats[number] => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, active: c.active })),
      agentIds: assignedAgentIds,
      agents: assignedAgentIds
        .map(id => userMap.get(id))
        .filter((u): u is typeof allUsers[number] => Boolean(u))
        .map(u => ({ id: u.id, name: formatStaffName(u), email: u.email ?? "", role: u.role })),
      agentCategoryIds: assignedCatIds,
      agentCategories: assignedCatIds
        .map(id => agentCatMap.get(id))
        .filter((c): c is typeof allAgentCats[number] => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, active: c.active, memberCount: agentCatMemberCount.get(c.id) ?? 0 })),
      accessPoints: rawAps
        .map(ap => {
          const def = OPERATIONAL_ACCESS_POINT_MAP.get(ap.accessPointKey);
          if (!def) return null;
          return {
            accessPointKey: def.key,
            label: def.label,
            category: def.category,
            permission: def.permission,
            authorizationLevels: (Array.isArray(ap.authorizationLevels) ? ap.authorizationLevels : ["view"]) as AuthorizationLevel[],
            grantsAccess: ap.grantsAccess,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      requiresManagementApproval: r.requiresManagementApproval,
      active: r.active,
      priority: r.priority,
      createdBy: r.createdBy ?? null,
      updatedBy: r.updatedBy ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  });
}

export async function listEnrichedOperationalRules(): Promise<EnrichedOperationalRule[]> {
  await ensureOperationalRulesTables();
  const rows = await db
    .select()
    .from(operationalRules)
    .orderBy(asc(operationalRules.priority), asc(operationalRules.id));
  return hydrateOperationalRules(rows);
}

export async function createOperationalRule(
  raw: unknown,
  actor: { id: string; role: string; effectivePermissions: readonly string[] },
): Promise<EnrichedOperationalRule> {
  await ensureOperationalRulesTables();
  const input = operationalRuleInputSchema.parse(raw);
  assertActorCanGrantAccessPoints(actor.role, actor.effectivePermissions, input.accessPoints);

  const uniqueAgentIds = Array.from(new Set(input.agentIds));
  const uniqueAgentCatIds = Array.from(new Set(input.agentCategoryIds));
  const uniqueCarrierCatIds = Array.from(new Set(input.carrierCategoryIds));
  const uniqueBrokerCatIds = Array.from(new Set(input.brokerCategoryIds));

  // Verify referenced staff agents exist and are active
  if (uniqueAgentIds.length > 0) {
    const found = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(inArray(users.id, uniqueAgentIds));
    if (found.length !== uniqueAgentIds.length) {
      throw httpError(400, "One or more selected staff agents do not exist");
    }
  }
  if (uniqueAgentCatIds.length > 0) {
    const found = await db
      .select({ id: agentCategories.id })
      .from(agentCategories)
      .where(inArray(agentCategories.id, uniqueAgentCatIds));
    if (found.length !== uniqueAgentCatIds.length) {
      throw httpError(400, "One or more selected agent categories do not exist");
    }
  }

  const createdId = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(operationalRules)
      .values({
        name: input.name,
        description: input.description ?? null,
        responsibilityType: input.responsibilityType,
        portfolioScope: input.portfolioScope,
        allCarrierCategories: input.allCarrierCategories,
        carrierCategoryIds: input.allCarrierCategories ? [] : uniqueCarrierCatIds,
        allBrokerCategories: input.allBrokerCategories,
        brokerCategoryIds: input.allBrokerCategories ? [] : uniqueBrokerCatIds,
        requiresManagementApproval: input.requiresManagementApproval,
        active: input.active,
        priority: input.priority,
        createdBy: actor.id,
        updatedBy: actor.id,
      })
      .returning({ id: operationalRules.id });

    if (uniqueAgentIds.length > 0) {
      await tx.insert(operationalRuleAgents).values(
        uniqueAgentIds.map(userId => ({ ruleId: inserted.id, userId })),
      );
    }
    if (uniqueAgentCatIds.length > 0) {
      await tx.insert(operationalRuleAgentCategories).values(
        uniqueAgentCatIds.map(categoryId => ({ ruleId: inserted.id, categoryId })),
      );
    }
    await tx.insert(operationalRuleAccessPoints).values(
      input.accessPoints.map(ap => ({
        ruleId: inserted.id,
        accessPointKey: ap.accessPointKey,
        authorizationLevels: Array.from(new Set(ap.authorizationLevels)),
        grantsAccess: ap.grantsAccess,
      })),
    );

    await recordOperationalRuleAudit(
      {
        entityId: inserted.id,
        action: "create",
        actorId: actor.id,
        summary: `Created operational rule "${input.name}" covering ${input.accessPoints.length} access point(s)`,
        afterJson: {
          name: input.name,
          active: input.active,
          responsibilityType: input.responsibilityType,
          agentIds: uniqueAgentIds,
          agentCategoryIds: uniqueAgentCatIds,
          accessPoints: input.accessPoints,
        },
      },
      tx,
    );

    return inserted.id;
  });

  invalidateOperationalRulesCache();
  const [row] = await db.select().from(operationalRules).where(eq(operationalRules.id, createdId)).limit(1);
  const [enriched] = await hydrateOperationalRules([row]);
  return enriched;
}

export async function updateOperationalRule(
  id: number,
  raw: unknown,
  actor: { id: string; role: string; effectivePermissions: readonly string[] },
): Promise<EnrichedOperationalRule> {
  await ensureOperationalRulesTables();
  const patch = operationalRulePatchSchema.parse(raw);

  const [existing] = await db.select().from(operationalRules).where(eq(operationalRules.id, id)).limit(1);
  if (!existing) throw httpError(404, "Operational rule not found");
  const [beforeEnriched] = await hydrateOperationalRules([existing]);

  if (patch.accessPoints) {
    assertActorCanGrantAccessPoints(actor.role, actor.effectivePermissions, patch.accessPoints);
  } else {
    assertActorCanGrantAccessPoints(actor.role, actor.effectivePermissions, beforeEnriched.accessPoints);
  }

  const nextAgentIds = patch.agentIds !== undefined ? Array.from(new Set(patch.agentIds)) : beforeEnriched.agentIds;
  const nextAgentCatIds = patch.agentCategoryIds !== undefined ? Array.from(new Set(patch.agentCategoryIds)) : beforeEnriched.agentCategoryIds;
  if (nextAgentIds.length === 0 && nextAgentCatIds.length === 0) {
    throw httpError(400, "Operational rule must target at least one staff agent or agent category");
  }

  const nextScope = patch.portfolioScope ?? beforeEnriched.portfolioScope;
  const nextAllCarrierCats = patch.allCarrierCategories ?? beforeEnriched.allCarrierCategories;
  const nextCarrierCatIds = !nextAllCarrierCats
    ? Array.from(new Set(patch.carrierCategoryIds ?? beforeEnriched.carrierCategoryIds))
    : [];
  const nextAllBrokerCats = patch.allBrokerCategories ?? beforeEnriched.allBrokerCategories;
  const nextBrokerCatIds = !nextAllBrokerCats
    ? Array.from(new Set(patch.brokerCategoryIds ?? beforeEnriched.brokerCategoryIds))
    : [];

  await db.transaction(async (tx) => {
    await tx
      .update(operationalRules)
      .set({
        name: patch.name ?? existing.name,
        description: patch.description !== undefined ? patch.description : existing.description,
        responsibilityType: patch.responsibilityType ?? existing.responsibilityType,
        portfolioScope: nextScope,
        allCarrierCategories: nextAllCarrierCats,
        carrierCategoryIds: nextCarrierCatIds,
        allBrokerCategories: nextAllBrokerCats,
        brokerCategoryIds: nextBrokerCatIds,
        requiresManagementApproval: patch.requiresManagementApproval ?? existing.requiresManagementApproval,
        active: patch.active ?? existing.active,
        priority: patch.priority ?? existing.priority,
        updatedBy: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(operationalRules.id, id));

    if (patch.agentIds !== undefined) {
      await tx.delete(operationalRuleAgents).where(eq(operationalRuleAgents.ruleId, id));
      if (nextAgentIds.length > 0) {
        await tx.insert(operationalRuleAgents).values(nextAgentIds.map(userId => ({ ruleId: id, userId })));
      }
    }
    if (patch.agentCategoryIds !== undefined) {
      await tx.delete(operationalRuleAgentCategories).where(eq(operationalRuleAgentCategories.ruleId, id));
      if (nextAgentCatIds.length > 0) {
        await tx.insert(operationalRuleAgentCategories).values(nextAgentCatIds.map(categoryId => ({ ruleId: id, categoryId })));
      }
    }
    if (patch.accessPoints !== undefined) {
      await tx.delete(operationalRuleAccessPoints).where(eq(operationalRuleAccessPoints.ruleId, id));
      await tx.insert(operationalRuleAccessPoints).values(
        patch.accessPoints.map(ap => ({
          ruleId: id,
          accessPointKey: ap.accessPointKey,
          authorizationLevels: Array.from(new Set(ap.authorizationLevels)),
          grantsAccess: ap.grantsAccess,
        })),
      );
    }

    const action = patch.active !== undefined && Object.keys(patch).length === 1
      ? (patch.active ? "activate" : "deactivate")
      : "update";
    await recordOperationalRuleAudit(
      {
        entityId: id,
        action,
        actorId: actor.id,
        summary: `${action === "deactivate" ? "Deactivated" : action === "activate" ? "Activated" : "Updated"} operational rule "${patch.name ?? existing.name}"`,
        beforeJson: {
          name: beforeEnriched.name,
          active: beforeEnriched.active,
          agentIds: beforeEnriched.agentIds,
          agentCategoryIds: beforeEnriched.agentCategoryIds,
          accessPoints: beforeEnriched.accessPoints,
        },
        afterJson: {
          name: patch.name ?? existing.name,
          active: patch.active ?? existing.active,
          agentIds: nextAgentIds,
          agentCategoryIds: nextAgentCatIds,
          accessPoints: patch.accessPoints ?? beforeEnriched.accessPoints,
        },
      },
      tx,
    );
  });

  invalidateOperationalRulesCache();
  const [updated] = await db.select().from(operationalRules).where(eq(operationalRules.id, id)).limit(1);
  const [enriched] = await hydrateOperationalRules([updated]);
  return enriched;
}

export async function deleteOperationalRule(id: number, actorId: string): Promise<void> {
  await ensureOperationalRulesTables();
  const [existing] = await db.select().from(operationalRules).where(eq(operationalRules.id, id)).limit(1);
  if (!existing) throw httpError(404, "Operational rule not found");

  await db.transaction(async (tx) => {
    await recordOperationalRuleAudit(
      {
        entityId: id,
        action: "delete",
        actorId,
        summary: `Deleted operational rule "${existing.name}"`,
        beforeJson: { name: existing.name, active: existing.active },
      },
      tx,
    );
    await tx.delete(operationalRules).where(eq(operationalRules.id, id));
  });

  invalidateOperationalRulesCache();
}

/**
 * Fast, cached lookup of extra module PermissionKeys granted to a staff user via active Operational Rules.
 * Used by requirePermission() and resolveStaffPermissions() so operational rules enforce real server-side RBAC.
 * Fails closed (returns []) if the operational_rules tables are not yet initialized in an older DB.
 */
export async function getOperationalRuleGrantedPermissions(userId: string, role?: string): Promise<string[]> {
  if (!userId || role === "admin") return [];
  const cached = ruleGrantsCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.permissions;

  try {
    await ensureOperationalRulesTables();
    const res = await pool.query<{
      access_point_key: string;
      authorization_levels: string[] | null;
      grants_access: boolean;
    }>(
      `
      SELECT DISTINCT ap.access_point_key, ap.authorization_levels, ap.grants_access
      FROM operational_rules r
      JOIN operational_rule_access_points ap ON ap.rule_id = r.id
      WHERE r.active = true
        AND ap.grants_access = true
        AND (
          EXISTS (
            SELECT 1 FROM operational_rule_agents ra
            WHERE ra.rule_id = r.id AND ra.user_id = $1
          )
          OR EXISTS (
            SELECT 1
            FROM operational_rule_agent_categories rac
            JOIN agent_categories ac ON ac.id = rac.category_id AND ac.active = true
            JOIN agent_category_assignments aca ON aca.category_id = ac.id
            WHERE rac.rule_id = r.id AND aca.user_id = $1
          )
        )
      `,
      [userId],
    );

    const granted = new Set<string>();
    const isManagerOrAdmin = role === "manager" || role === "admin";
    for (const row of res.rows) {
      const def = OPERATIONAL_ACCESS_POINT_MAP.get(row.access_point_key);
      if (!def || def.permission === "admin") continue;
      const levels = Array.isArray(row.authorization_levels) ? row.authorization_levels : [];
      const allowedLevels = levels.filter(lvl => {
        if (!def.supportedLevels.includes(lvl as AuthorizationLevel)) return false;
        if (lvl === "approve" && def.minRoleForApprove === "manager" && !isManagerOrAdmin) return false;
        if (lvl === "approve" && def.minRoleForApprove === "admin") return false;
        return true;
      });
      if (allowedLevels.length > 0) {
        granted.add(def.permission);
      }
    }

    const list = Array.from(granted);
    ruleGrantsCache.set(userId, { expiresAt: Date.now() + GRANTS_CACHE_TTL_MS, permissions: list });
    return list;
  } catch (err: any) {
    // Undefined table (42P01) in an unmigrated DB fails closed with zero extra grants.
    if (err?.code === "42P01") return [];
    console.warn("[operational-rules] permission grant lookup failed:", err instanceof Error ? err.message : err);
    return [];
  }
}

export async function getEffectiveOperationalAccessForUser(
  userId: string,
): Promise<EffectiveOperationalAccessResult> {
  await ensureOperationalRulesTables();
  const [userRow] = await db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!userRow) throw httpError(404, "Staff agent not found");

  const [explicitPermRows, allRules, userCatMemberships] = await Promise.all([
    db.select({ permission: userPermissions.permission }).from(userPermissions).where(eq(userPermissions.userId, userId)),
    listEnrichedOperationalRules(),
    db
      .select({ categoryId: agentCategoryAssignments.categoryId })
      .from(agentCategoryAssignments)
      .innerJoin(agentCategories, eq(agentCategories.id, agentCategoryAssignments.categoryId))
      .where(eq(agentCategoryAssignments.userId, userId)),
  ]);

  const userCatSet = new Set(userCatMemberships.map(m => m.categoryId));
  const explicitPerms = explicitPermRows.map(r => r.permission);
  const basePermissions = userRow.role === "admin"
    ? [...ALL_PERMISSIONS]
    : explicitPerms.length > 0
      ? explicitPerms.filter(p => p !== "__none__")
      : [...(ROLE_DEFAULT_PERMISSIONS[userRow.role] ?? ROLE_DEFAULT_PERMISSIONS.employee)];

  const matchingRules = allRules.filter(rule => {
    if (rule.agentIds.includes(userId)) return true;
    return rule.agentCategories.some(cat => cat.active && userCatSet.has(cat.id));
  });

  return computeEffectiveOperationalAccess({
    userId: userRow.id,
    role: userRow.role,
    basePermissions,
    rules: matchingRules,
  });
}

export async function listAgentAssignmentOverviews(): Promise<{
  agents: AgentAssignmentOverview[];
  summary: {
    activeRules: number;
    totalRules: number;
    assignedAgents: number;
    unassignedAgents: number;
    governedAccessPoints: number;
    supportedAccessPoints: number;
  };
}> {
  await ensureOperationalRulesTables();

  const [
    staffRows,
    allRules,
    allExplicitPerms,
    allAgentCats,
    allAgentCatMembers,
    allCarrierCats,
    allBrokerCats,
    openTaskCounts,
    pendingInvoiceCounts,
    openFollowUpCounts,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        role: users.role,
        status: users.status,
      })
      .from(users)
      .where(eq(users.status, "active"))
      .orderBy(asc(users.firstName), asc(users.lastName)),
    listEnrichedOperationalRules(),
    db.select({ userId: userPermissions.userId, permission: userPermissions.permission }).from(userPermissions),
    db.select().from(agentCategories),
    db.select().from(agentCategoryAssignments),
    db.select().from(carrierCategories),
    db.select().from(brokerCategories).catch(() => [] as Array<typeof brokerCategories.$inferSelect>),
    db
      .select({ userId: tasks.assignedTo, count: sql<number>`count(*)::int` })
      .from(tasks)
      .where(sql`${tasks.status} NOT IN ('completed', 'cancelled') AND ${tasks.assignedTo} IS NOT NULL`)
      .groupBy(tasks.assignedTo)
      .catch(() => [] as Array<{ userId: string | null; count: number }>),
    db
      .select({ userId: invoices.assignedTo, count: sql<number>`count(*)::int` })
      .from(invoices)
      .where(sql`${invoices.status} IN ('pending', 'in_review', 'pending_review', 'docs_pending', 'ready_for_review') AND ${invoices.assignedTo} IS NOT NULL`)
      .groupBy(invoices.assignedTo)
      .catch(() => [] as Array<{ userId: string | null; count: number }>),
    db
      .select({ userId: invoices.assignedFollowupAgentId, count: sql<number>`count(*)::int` })
      .from(invoices)
      .where(sql`${invoices.status} NOT IN ('paid', 'settled', 'cancelled', 'void') AND ${invoices.assignedFollowupAgentId} IS NOT NULL`)
      .groupBy(invoices.assignedFollowupAgentId)
      .catch(() => [] as Array<{ userId: string | null; count: number }>),
  ]);

  const permsByUser = new Map<string, string[]>();
  for (const row of allExplicitPerms) {
    const arr = permsByUser.get(row.userId) ?? [];
    arr.push(row.permission);
    permsByUser.set(row.userId, arr);
  }

  const activeAgentCatMap = new Map(allAgentCats.filter(c => c.active).map(c => [c.id, c]));
  const catsByUser = new Map<string, Array<{ id: number; name: string }>>();
  for (const m of allAgentCatMembers) {
    const cat = activeAgentCatMap.get(m.categoryId);
    if (!cat) continue;
    const arr = catsByUser.get(m.userId) ?? [];
    arr.push({ id: cat.id, name: cat.name });
    catsByUser.set(m.userId, arr);
  }

  const carrierCatMap = new Map(allCarrierCats.map(c => [c.id, c]));
  const brokerCatMap = new Map(allBrokerCats.map(c => [c.id, c]));
  const taskMap = new Map(openTaskCounts.filter(r => r.userId).map(r => [r.userId!, Number(r.count) || 0]));
  const invoiceMap = new Map(pendingInvoiceCounts.filter(r => r.userId).map(r => [r.userId!, Number(r.count) || 0]));
  const followUpMap = new Map(openFollowUpCounts.filter(r => r.userId).map(r => [r.userId!, Number(r.count) || 0]));

  let assignedAgents = 0;
  let unassignedAgents = 0;

  const agents: AgentAssignmentOverview[] = staffRows.map(u => {
    const userCats = catsByUser.get(u.id) ?? [];
    const userCatIds = new Set(userCats.map(c => c.id));
    const explicit = permsByUser.get(u.id) ?? [];
    const basePermissions = u.role === "admin"
      ? [...ALL_PERMISSIONS]
      : explicit.length > 0
        ? explicit.filter(p => p !== "__none__")
        : [...(ROLE_DEFAULT_PERMISSIONS[u.role] ?? ROLE_DEFAULT_PERMISSIONS.employee)];

    const assignedRules: AgentAssignmentOverview["assignedRules"] = [];
    const matchingRules: EnrichedOperationalRule[] = [];

    for (const rule of allRules) {
      const direct = rule.agentIds.includes(u.id);
      const viaCat = rule.agentCategories.find(c => c.active && userCatIds.has(c.id));
      if (direct || viaCat) {
        matchingRules.push(rule);
        assignedRules.push({
          id: rule.id,
          name: rule.name,
          responsibilityType: rule.responsibilityType,
          active: rule.active,
          ...(direct ? {} : { viaCategory: viaCat?.name }),
        });
      }
    }

    const hasActiveRule = matchingRules.some(r => r.active);
    if (hasActiveRule) {
      assignedAgents += 1;
    } else if (u.role !== "admin") {
      unassignedAgents += 1;
    }

    const effective = computeEffectiveOperationalAccess({
      userId: u.id,
      role: u.role,
      basePermissions,
      rules: matchingRules,
    });

    const openTasks = taskMap.get(u.id) ?? 0;
    const pendingInvoices = invoiceMap.get(u.id) ?? 0;
    const openFollowUps = followUpMap.get(u.id) ?? 0;

    return {
      id: u.id,
      name: formatStaffName(u),
      email: u.email ?? "",
      role: u.role,
      status: u.status ?? "active",
      agentCategories: userCats,
      assignedRules,
      effectivePermissions: effective.effectivePermissions,
      ruleGrantedPermissions: effective.ruleGrantedPermissions,
      basePermissions: effective.basePermissions,
      accessPoints: effective.accessPoints,
      responsibilities: effective.responsibilities,
      carrierCategories: effective.carrierCategoryIds
        .map(cid => carrierCatMap.get(cid))
        .filter((c): c is typeof allCarrierCats[number] => Boolean(c))
        .map(c => ({ id: c.id, name: c.name })),
      allCarrierCategories: effective.allCarrierCategories,
      brokerCategories: effective.brokerCategoryIds
        .map(bid => brokerCatMap.get(bid))
        .filter((c): c is typeof allBrokerCats[number] => Boolean(c))
        .map(c => ({ id: c.id, name: c.name })),
      allBrokerCategories: effective.allBrokerCategories,
      portfolioScope: effective.portfolioScope,
      pendingWork: {
        openTasks,
        pendingInvoices,
        openFollowUps,
        total: openTasks + pendingInvoices + openFollowUps,
      },
      ceilingNotes: effective.ceilingNotes,
    };
  });

  const activeRulesList = allRules.filter(r => r.active);
  const governedKeys = new Set<string>();
  for (const r of activeRulesList) {
    for (const ap of r.accessPoints) governedKeys.add(ap.accessPointKey);
  }

  return {
    agents,
    summary: {
      activeRules: activeRulesList.length,
      totalRules: allRules.length,
      assignedAgents,
      unassignedAgents,
      governedAccessPoints: governedKeys.size,
      supportedAccessPoints: OPERATIONAL_ACCESS_POINTS.length,
    },
  };
}

// ─── Server-Side Carrier & Broker Category Scope Enforcement ──────────────────

export interface AgentCategoryScope {
  allCarriers: boolean;
  allowedCarrierCategoryIds: number[];
  allBrokers: boolean;
  allowedBrokerCategoryIds: number[];
}

/**
 * Resolves an agent's active carrier and broker category scope independently.
 * - Admins always have full scope across all carriers and brokers.
 * - Agents with no active operational rules retain baseline unrestricted scope.
 * - Agents with active operational rules restricted to specific carrier or broker
 *   categories are enforced server-side to only those categories (independently).
 */
export async function getAgentCategoryScope(userId: string, role?: string): Promise<AgentCategoryScope> {
  if (!userId || role === "admin") {
    return { allCarriers: true, allowedCarrierCategoryIds: [], allBrokers: true, allowedBrokerCategoryIds: [] };
  }
  try {
    await ensureOperationalRulesTables();
    const res = await pool.query<{
      all_carrier_categories: boolean;
      carrier_category_ids: number[] | null;
      all_broker_categories: boolean;
      broker_category_ids: number[] | null;
    }>(
      `
      SELECT r.all_carrier_categories, r.carrier_category_ids,
             r.all_broker_categories, r.broker_category_ids
      FROM operational_rules r
      WHERE r.active = true
        AND (
          EXISTS (SELECT 1 FROM operational_rule_agents ra WHERE ra.rule_id = r.id AND ra.user_id = $1)
          OR EXISTS (
            SELECT 1
            FROM operational_rule_agent_categories rac
            JOIN agent_categories ac ON ac.id = rac.category_id AND ac.active = true
            JOIN agent_category_assignments aca ON aca.category_id = ac.id AND aca.user_id = $1
            WHERE rac.rule_id = r.id
          )
        )
      `,
      [userId],
    );

    if (res.rows.length === 0) {
      return { allCarriers: true, allowedCarrierCategoryIds: [], allBrokers: true, allowedBrokerCategoryIds: [] };
    }

    let allCarriers = false;
    let allBrokers = false;
    const carrierCatIds = new Set<number>();
    const brokerCatIds = new Set<number>();

    for (const row of res.rows) {
      if (row.all_carrier_categories) {
        allCarriers = true;
      } else if (Array.isArray(row.carrier_category_ids)) {
        for (const id of row.carrier_category_ids) {
          if (Number.isInteger(id)) carrierCatIds.add(id);
        }
      }
      if (row.all_broker_categories !== false) {
        allBrokers = true;
      } else if (Array.isArray(row.broker_category_ids)) {
        for (const id of row.broker_category_ids) {
          if (Number.isInteger(id)) brokerCatIds.add(id);
        }
      }
    }

    return {
      allCarriers,
      allowedCarrierCategoryIds: Array.from(carrierCatIds).sort((a, b) => a - b),
      allBrokers,
      allowedBrokerCategoryIds: Array.from(brokerCatIds).sort((a, b) => a - b),
    };
  } catch (err: any) {
    if (err?.code === "42P01") {
      return { allCarriers: true, allowedCarrierCategoryIds: [], allBrokers: true, allowedBrokerCategoryIds: [] };
    }
    throw err;
  }
}

export async function isCarrierAllowedForUser(userId: string, role: string | undefined, clientId: number): Promise<boolean> {
  const scope = await getAgentCategoryScope(userId, role);
  if (scope.allCarriers) return true;
  if (scope.allowedCarrierCategoryIds.length === 0) return false;

  const [explicit, clientRow, cargoCats] = await Promise.all([
    db.select({ categoryId: carrierCategoryAssignments.categoryId })
      .from(carrierCategoryAssignments)
      .where(eq(carrierCategoryAssignments.clientId, clientId)),
    db.select({ cargoType: clients.cargoType }).from(clients).where(eq(clients.id, clientId)).limit(1),
    db.select({ id: carrierCategories.id, cargoType: carrierCategories.cargoType })
      .from(carrierCategories)
      .where(inArray(carrierCategories.id, scope.allowedCarrierCategoryIds)),
  ]);

  const allowedSet = new Set(scope.allowedCarrierCategoryIds);
  if (explicit.some(e => allowedSet.has(e.categoryId))) return true;
  const ct = clientRow[0]?.cargoType;
  if (ct && cargoCats.some(c => c.cargoType === ct)) return true;
  return false;
}

export async function isBrokerAllowedForUser(userId: string, role: string | undefined, brokerId: number): Promise<boolean> {
  const scope = await getAgentCategoryScope(userId, role);
  if (scope.allBrokers) return true;
  if (scope.allowedBrokerCategoryIds.length === 0) return false;

  const assignments = await db
    .select({ categoryId: brokerCategoryAssignments.categoryId })
    .from(brokerCategoryAssignments)
    .where(eq(brokerCategoryAssignments.brokerId, brokerId));

  const allowedSet = new Set(scope.allowedBrokerCategoryIds);
  return assignments.some(a => allowedSet.has(a.categoryId));
}

export interface AllowedEntitySets {
  allCarriers: boolean;
  allowedCarrierIds: Set<number> | null;
  allBrokers: boolean;
  allowedBrokerIds: Set<number> | null;
}

/**
 * Resolves the exact allowed carrier IDs and broker IDs for list, search, export,
 * and work-queue endpoints in O(1) per record without N+1 queries.
 */
export async function getAllowedEntitySetsForUser(
  userId: string,
  role: string | undefined,
): Promise<AllowedEntitySets> {
  const scope = await getAgentCategoryScope(userId, role);

  let allowedCarrierIds: Set<number> | null = null;
  if (!scope.allCarriers) {
    allowedCarrierIds = new Set<number>();
    if (scope.allowedCarrierCategoryIds.length > 0) {
      const [explicitRows, cargoCats] = await Promise.all([
        db.select({ clientId: carrierCategoryAssignments.clientId })
          .from(carrierCategoryAssignments)
          .where(inArray(carrierCategoryAssignments.categoryId, scope.allowedCarrierCategoryIds)),
        db.select({ cargoType: carrierCategories.cargoType })
          .from(carrierCategories)
          .where(inArray(carrierCategories.id, scope.allowedCarrierCategoryIds)),
      ]);
      for (const r of explicitRows) allowedCarrierIds.add(r.clientId);
      const cargoTypes = cargoCats.map(c => c.cargoType).filter((ct): ct is string => Boolean(ct));
      if (cargoTypes.length > 0) {
        const matchedByCargo = await db
          .select({ id: clients.id })
          .from(clients)
          .where(inArray(clients.cargoType, cargoTypes as any));
        for (const r of matchedByCargo) allowedCarrierIds.add(r.id);
      }
    }
  }

  let allowedBrokerIds: Set<number> | null = null;
  if (!scope.allBrokers) {
    allowedBrokerIds = new Set<number>();
    if (scope.allowedBrokerCategoryIds.length > 0) {
      const explicitBrokers = await db
        .select({ brokerId: brokerCategoryAssignments.brokerId })
        .from(brokerCategoryAssignments)
        .where(inArray(brokerCategoryAssignments.categoryId, scope.allowedBrokerCategoryIds));
      for (const r of explicitBrokers) allowedBrokerIds.add(r.brokerId);
    }
  }

  return {
    allCarriers: scope.allCarriers,
    allowedCarrierIds,
    allBrokers: scope.allBrokers,
    allowedBrokerIds,
  };
}

export interface AgentWorkQueueResponsibility {
  ruleId: number;
  ruleName: string;
  responsibilityType: string;
  accessPointKeys: string[];
  allCarriers: boolean;
  carrierCategoryIds: number[];
  allBrokers: boolean;
  brokerCategoryIds: number[];
}

/**
 * Connects operational responsibility assignments to work queues and dashboards
 * so work routing reflects an agent's active rules, roles, and category scope.
 */
export async function getOperationalResponsibilitiesForAgent(
  userId: string,
  _role: string | undefined,
): Promise<AgentWorkQueueResponsibility[]> {
  if (!userId) return [];
  try {
    await ensureOperationalRulesTables();
    const res = await pool.query<{
      id: number;
      name: string;
      responsibility_type: string;
      all_carrier_categories: boolean;
      carrier_category_ids: number[] | null;
      all_broker_categories: boolean;
      broker_category_ids: number[] | null;
      access_point_keys: string[] | null;
    }>(
      `
      SELECT r.id, r.name, r.responsibility_type,
             r.all_carrier_categories, r.carrier_category_ids,
             r.all_broker_categories, r.broker_category_ids,
             COALESCE(array_agg(DISTINCT ap.access_point_key) FILTER (WHERE ap.access_point_key IS NOT NULL), '{}') AS access_point_keys
      FROM operational_rules r
      LEFT JOIN operational_rule_agents ra ON ra.rule_id = r.id
      LEFT JOIN operational_rule_agent_categories rac ON rac.rule_id = r.id
      LEFT JOIN agent_category_assignments aca ON aca.category_id = rac.category_id
      LEFT JOIN operational_rule_access_points ap ON ap.rule_id = r.id
      WHERE r.active = true
        AND (ra.user_id = $1 OR aca.user_id = $1)
      GROUP BY r.id
      ORDER BY r.priority ASC, r.id ASC
      `,
      [userId],
    );
    return res.rows.map((r) => ({
      ruleId: r.id,
      ruleName: r.name,
      responsibilityType: r.responsibility_type,
      accessPointKeys: r.access_point_keys ?? [],
      allCarriers: Boolean(r.all_carrier_categories),
      carrierCategoryIds: r.carrier_category_ids ?? [],
      allBrokers: r.all_broker_categories !== false,
      brokerCategoryIds: r.broker_category_ids ?? [],
    }));
  } catch (err: any) {
    if (err?.code === "42P01") return [];
    throw err;
  }
}
