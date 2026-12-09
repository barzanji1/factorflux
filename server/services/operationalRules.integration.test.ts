import test from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import {
  activities,
  agentCategories,
  agentCategoryAssignments,
  brokerCategories,
  brokers,
  carrierCategories,
  carrierCategoryAssignments,
  clients,
  invoices,
  operationalRules,
  ruleAuditLogs,
  userPermissions,
  users,
} from "../../shared/schema";
import {
  OPERATIONAL_ACCESS_POINTS,
  OPERATIONAL_ACCESS_POINT_KEYS,
  computeEffectiveOperationalAccess,
} from "../../shared/operational-rules";
import {
  createOperationalRule,
  deleteOperationalRule,
  ensureOperationalRulesTables,
  getAgentCategoryScope,
  getAllowedEntitySetsForUser,
  getEffectiveOperationalAccessForUser,
  getOperationalResponsibilitiesForAgent,
  invalidateOperationalRulesCache,
  isBrokerAllowedForUser,
  isCarrierAllowedForUser,
  listAgentAssignmentOverviews,
  listEnrichedOperationalRules,
  updateOperationalRule,
  validateOperationalRulesSchema,
} from "./operationalRules";
import {
  createBrokerCategory,
  setBrokerCategoryMembers,
} from "./rulesEngine";
import { requireAnyPermission, requirePermission } from "../middleware/requirePermission";
import { WORK_ROUTING_ACCESS_POINTS, readDashboardQueue } from "./agentDashboardQueries";

function invokeMiddleware(
  mw: ReturnType<typeof requirePermission>,
  userId: string,
  path = "/api/ar-reviews",
): Promise<{ statusCode: number; nextCalled: boolean; body: any }> {
  return new Promise((resolve) => {
    let settled = false;
    const req: any = {
      method: "GET",
      path,
      originalUrl: path,
      session: { user: { id: userId } },
    };
    const res: any = {
      statusCode: 200,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: any) {
        if (!settled) {
          settled = true;
          resolve({ statusCode: this.statusCode, nextCalled: false, body: payload });
        }
        return this;
      },
    };
    mw(req, res, () => {
      if (!settled) {
        settled = true;
        resolve({ statusCode: 200, nextCalled: true, body: null });
      }
    });
  });
}

test("operational rules engine: RBAC decoupling, canonical access-point routing, union scope, and no unassigned-pool fallback", async (t) => {
  await ensureOperationalRulesTables();
  const suffix = `oprules-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const adminId = `${suffix}-admin`;
  const managerId = `${suffix}-manager`;
  const agentId = `${suffix}-agent`;
  const unassignedAgentId = `${suffix}-unassigned`;

  const createdRuleIds: number[] = [];
  const createdInvoiceIds: number[] = [];
  const createdClientIds: number[] = [];
  const createdBrokerIds: number[] = [];
  const createdBrokerCatIds: number[] = [];
  let agentCatId: number | null = null;
  let carrierCatId: number | null = null;

  await db.insert(users).values([
    { id: adminId, email: `${adminId}@example.invalid`, firstName: "Admin", lastName: "Tester", role: "admin", status: "active" },
    { id: managerId, email: `${managerId}@example.invalid`, firstName: "Manager", lastName: "Tester", role: "manager", status: "active" },
    { id: agentId, email: `${agentId}@example.invalid`, firstName: "AR", lastName: "Specialist", role: "employee", status: "active" },
    { id: unassignedAgentId, email: `${unassignedAgentId}@example.invalid`, firstName: "Unassigned", lastName: "Agent", role: "employee", status: "active" },
  ]);

  const [agentCat] = await db.insert(agentCategories).values({
    name: `AR Team ${suffix}`,
    slug: `ar-team-${suffix}`,
    active: true,
  }).returning({ id: agentCategories.id });
  agentCatId = agentCat.id;
  await db.insert(agentCategoryAssignments).values({ categoryId: agentCatId, userId: agentId });

  const [carrierCat] = await db.insert(carrierCategories).values({
    name: `Reefer Fleet ${suffix}`,
    slug: `reefer-fleet-${suffix}`,
    active: true,
  }).returning({ id: carrierCategories.id });
  carrierCatId = carrierCat.id;

  const adminActor = { id: adminId, role: "admin", effectivePermissions: ["admin", "rules", "reports", "followups", "factoring"] };

  t.after(async () => {
    if (createdInvoiceIds.length > 0) {
      await db.delete(invoices).where(inArray(invoices.id, createdInvoiceIds));
    }
    if (createdRuleIds.length > 0) {
      await db.delete(operationalRules).where(inArray(operationalRules.id, createdRuleIds));
    }
    if (createdClientIds.length > 0) {
      await db.delete(clients).where(inArray(clients.id, createdClientIds));
    }
    if (createdBrokerIds.length > 0) {
      await db.delete(brokers).where(inArray(brokers.id, createdBrokerIds));
    }
    if (createdBrokerCatIds.length > 0) {
      await db.delete(brokerCategories).where(inArray(brokerCategories.id, createdBrokerCatIds));
    }
    if (agentCatId) await db.delete(agentCategories).where(eq(agentCategories.id, agentCatId));
    if (carrierCatId) await db.delete(carrierCategories).where(eq(carrierCategories.id, carrierCatId));
    await db.delete(userPermissions).where(inArray(userPermissions.userId, [adminId, managerId, agentId, unassignedAgentId]));
    await db.delete(activities).where(inArray(activities.userId, [adminId, managerId, agentId, unassignedAgentId]));
    await db.delete(ruleAuditLogs).where(inArray(ruleAuditLogs.actorId, [adminId, managerId, agentId]));
    await db.delete(users).where(inArray(users.id, [adminId, managerId, agentId, unassignedAgentId]));
    invalidateOperationalRulesCache();
  });

  await t.test("access point catalog and WORK_ROUTING_ACCESS_POINTS use canonical keys", () => {
    assert.ok(OPERATIONAL_ACCESS_POINTS.length >= 17);
    for (const ap of OPERATIONAL_ACCESS_POINTS) {
      assert.notEqual(ap.permission, "admin", `${ap.key} must never map to admin`);
      assert.ok(ap.supportedLevels.length > 0);
      assert.ok(ap.routes.length > 0);
    }
    assert.equal(WORK_ROUTING_ACCESS_POINTS.has(OPERATIONAL_ACCESS_POINT_KEYS.INVOICE_REVIEW), true);
    assert.equal(WORK_ROUTING_ACCESS_POINTS.has(OPERATIONAL_ACCESS_POINT_KEYS.FUNDING_APPROVAL), true);
    assert.equal(WORK_ROUTING_ACCESS_POINTS.has("invoices"), false);
    assert.equal(WORK_ROUTING_ACCESS_POINTS.has("funding"), false);
  });

  await t.test("Fix 1: operational rule with grantsAccess: true does NOT grant RBAC permission via requirePermission or requireAnyPermission", async () => {
    // Employee has explicit minimal permission ("dashboard") — no "ar_reviews" or "reports".
    await db.insert(userPermissions).values({ userId: agentId, permission: "dashboard", granted: true });

    const rule = await createOperationalRule(
      {
        name: `AR Reviews Specialist ${suffix}`,
        description: "Handles AR aging and broker follow-ups",
        agentIds: [agentId],
        agentCategoryIds: [],
        accessPoints: [
          { accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.AR_REVIEWS, authorizationLevels: ["view", "review", "export"], grantsAccess: true },
          { accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.COLLECTIONS, authorizationLevels: ["view", "manage"], grantsAccess: false },
        ],
        portfolioScope: "carrier_categories",
        allCarrierCategories: false,
        carrierCategoryIds: [carrierCatId!],
        responsibilityType: "primary_owner",
        requiresManagementApproval: false,
        active: true,
        priority: 50,
      },
      adminActor,
    );
    createdRuleIds.push(rule.id);

    const singleCheck = await invokeMiddleware(requirePermission("ar_reviews"), agentId);
    assert.equal(singleCheck.nextCalled, false, "requirePermission('ar_reviews') must NOT allow access via operational rule");
    assert.equal(singleCheck.statusCode, 403);

    const anyCheck = await invokeMiddleware(requireAnyPermission(["ar_reviews", "reports"]), agentId);
    assert.equal(anyCheck.nextCalled, false, "requireAnyPermission must NOT allow access via operational rule");
    assert.equal(anyCheck.statusCode, 403);

    // Explicit RBAC permission still works normally
    const allowedCheck = await invokeMiddleware(requirePermission("dashboard"), agentId, "/api/dashboard");
    assert.equal(allowedCheck.nextCalled, true);
    assert.equal(allowedCheck.statusCode, 200);

    // Effective preview also reflects base RBAC permissions only (rules do not expand effectivePermissions)
    const effective = await getEffectiveOperationalAccessForUser(agentId);
    assert.equal(effective.effectivePermissions.includes("ar_reviews"), false);
    assert.equal(effective.effectivePermissions.includes("reports"), false);
    assert.equal(effective.effectivePermissions.includes("dashboard"), true);
  });

  await t.test("employees cannot create operational rules, and overlapping rules merge access points cleanly", async () => {
    await assert.rejects(
      () => createOperationalRule(
        {
          name: "Unauthorized Employee Rule",
          agentIds: [agentId],
          accessPoints: [{ accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.REPORTS, authorizationLevels: ["view"], grantsAccess: true }],
        },
        { id: agentId, role: "employee", effectivePermissions: ["dashboard", "invoices"] },
      ),
      (err: any) => err?.status === 403,
    );

    const groupRule = await createOperationalRule(
      {
        name: `Funding Review Team ${suffix}`,
        agentIds: [],
        agentCategoryIds: [agentCatId!],
        accessPoints: [
          { accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.FUNDING_APPROVAL, authorizationLevels: ["view", "review", "approve"], grantsAccess: true },
          { accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.AR_REVIEWS, authorizationLevels: ["view"], grantsAccess: true },
        ],
        portfolioScope: "all",
        allCarrierCategories: true,
        carrierCategoryIds: [],
        responsibilityType: "reviewer",
        requiresManagementApproval: false,
        active: true,
        priority: 100,
      },
      adminActor,
    );
    createdRuleIds.push(groupRule.id);

    const effective = await getEffectiveOperationalAccessForUser(agentId);
    assert.equal(effective.matchedRuleIds.length, 2);
    const funding = effective.accessPoints.find(ap => ap.accessPointKey === OPERATIONAL_ACCESS_POINT_KEYS.FUNDING_APPROVAL);
    assert.ok(funding);
    assert.equal(funding.levels.includes("approve"), false, "Employee must NEVER receive approve on funding_approval");
    assert.equal(funding.managementApprovalRequired, true);
    assert.equal(effective.effectivePermissions.includes("admin"), false);

    const overview = await listAgentAssignmentOverviews();
    const assigned = overview.agents.find(a => a.id === agentId);
    assert.ok(assigned);
    assert.equal(assigned.assignedRules.filter(r => r.active).length, 2);

    const adminPreview = computeEffectiveOperationalAccess({
      userId: adminId,
      role: "admin",
      basePermissions: ["factoring", "admin"],
      rules: await listEnrichedOperationalRules(),
    });
    assert.equal(adminPreview.ceilingNotes.length, 0);

    const toDelete = createdRuleIds.pop()!;
    await deleteOperationalRule(toDelete, adminId);
    const audits = (await pool.query(
      "SELECT action FROM rule_audit_logs WHERE entity_type='operational_rule' AND entity_id=$1",
      [String(toDelete)],
    )).rows;
    assert.ok(audits.some(r => r.action === "delete"));
  });

  await t.test("Fix 3: union/widening scope in getAgentCategoryScope matches computeEffectiveOperationalAccess", async () => {
    const schemaCheck = await validateOperationalRulesSchema(true);
    assert.equal(schemaCheck.ready, true, `Schema must be validated ready; missing: ${schemaCheck.missing.join(", ")}`);

    const overlapAgentId = `op_overlap_${suffix}`;
    await db.insert(users).values({
      id: overlapAgentId,
      email: `${overlapAgentId}@example.invalid`,
      firstName: "Overlap",
      lastName: "Agent",
      role: "employee",
      status: "active",
    });

    const [brokerCat] = await db
      .insert(brokerCategories)
      .values({ name: `Overlap Broker Cat ${suffix}`, slug: `overlap_broker_${suffix}`, active: true })
      .returning();
    createdBrokerCatIds.push(brokerCat.id);

    // Rule 1: specific carrier category, all brokers
    const r1 = await createOperationalRule(
      {
        name: `Carrier Restricted Rule ${suffix}`,
        agentIds: [overlapAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.CARRIER_FOLLOW_UPS, authorizationLevels: ["view", "manage"], grantsAccess: false }],
        portfolioScope: "carrier_categories",
        allCarrierCategories: false,
        carrierCategoryIds: [carrierCatId!],
        allBrokerCategories: true,
        brokerCategoryIds: [],
        responsibilityType: "primary_owner",
        requiresManagementApproval: false,
        active: true,
      },
      adminActor,
    );

    // Rule 2: all carrier categories, specific broker category
    const r2 = await createOperationalRule(
      {
        name: `All Carriers Rule ${suffix}`,
        agentIds: [overlapAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.AR_REVIEWS, authorizationLevels: ["view"], grantsAccess: false }],
        portfolioScope: "all",
        allCarrierCategories: true,
        carrierCategoryIds: [],
        allBrokerCategories: false,
        brokerCategoryIds: [brokerCat.id],
        responsibilityType: "reviewer",
        requiresManagementApproval: false,
        active: true,
      },
      adminActor,
    );

    // Union/widening: since Rule 2 grants allCarrierCategories: true and Rule 1 grants allBrokerCategories: true,
    // effective scope includes all carriers AND all brokers — matching computeEffectiveOperationalAccess().
    const scope = await getAgentCategoryScope(overlapAgentId, "employee");
    const preview = await getEffectiveOperationalAccessForUser(overlapAgentId);
    assert.equal(scope.allCarriers, true, "Union/widening: allCarrierCategories: true rule must widen scope to all carriers");
    assert.equal(scope.allBrokers, true, "Union/widening: allBrokerCategories: true rule must widen scope to all brokers");
    assert.equal(scope.allCarriers, preview.allCarrierCategories, "Server scope must match UI preview for carriers");
    assert.equal(scope.allBrokers, preview.allBrokerCategories, "Server scope must match UI preview for brokers");

    const entitySets = await getAllowedEntitySetsForUser(overlapAgentId, "employee");
    assert.equal(entitySets.allCarriers, true);
    assert.equal(entitySets.allBrokers, true);

    const responsibilities = await getOperationalResponsibilitiesForAgent(overlapAgentId, "employee");
    assert.equal(responsibilities.length, 2);

    await deleteOperationalRule(r1.id, adminId);
    await deleteOperationalRule(r2.id, adminId);
    await db.delete(users).where(eq(users.id, overlapAgentId));
  });

  await t.test("Fixes 2 & 4: readDashboardQueue routes invoice_review and funding_approval for assigned agent, blocks unassigned-pool fallback, and preserves manager visibility", async () => {
    const brokerCat = await createBrokerCategory(
      { name: `Scoped Brokers ${suffix}`, description: "Scoped broker group", active: true },
      adminId,
    );
    createdBrokerCatIds.push(brokerCat.id);

    const [scopedClient] = await db.insert(clients).values({ name: `Scoped Carrier ${suffix}`, status: "active" }).returning({ id: clients.id });
    const [otherClient] = await db.insert(clients).values({ name: `Other Carrier ${suffix}`, status: "active" }).returning({ id: clients.id });
    createdClientIds.push(scopedClient.id, otherClient.id);

    const [scopedBroker] = await db.insert(brokers).values({
      name: `Scoped Broker ${suffix}`, contactPerson: "Contact", email: `sb-${suffix}@example.invalid`, phone: "555-0100", status: "active",
    }).returning({ id: brokers.id });
    const [otherBroker] = await db.insert(brokers).values({
      name: `Other Broker ${suffix}`, contactPerson: "Contact", email: `ob-${suffix}@example.invalid`, phone: "555-0101", status: "active",
    }).returning({ id: brokers.id });
    createdBrokerIds.push(scopedBroker.id, otherBroker.id);

    await db.insert(carrierCategoryAssignments).values({ clientId: scopedClient.id, categoryId: carrierCatId!, assignedBy: adminId });
    await setBrokerCategoryMembers(brokerCat.id, [scopedBroker.id], adminId);

    // 1) Assigned invoice in scoped carrier/broker categories (status: submitted — reviewable)
    const [assignedReviewInv] = await db.insert(invoices).values({
      invoiceNumber: `INV-REV-${suffix}`,
      clientId: scopedClient.id,
      brokerId: scopedBroker.id,
      loadId: null,
      amount: "1200.00",
      status: "submitted",
      assignedTo: unassignedAgentId,
      submittedBy: adminId,
    }).returning({ id: invoices.id });

    // 2) Assigned funding-eligible invoice in scoped carrier/broker categories (status: approved)
    const [assignedFundingInv] = await db.insert(invoices).values({
      invoiceNumber: `INV-FND-${suffix}`,
      clientId: scopedClient.id,
      brokerId: scopedBroker.id,
      loadId: null,
      amount: "2400.00",
      status: "approved",
      assignedTo: unassignedAgentId,
      submittedBy: adminId,
    }).returning({ id: invoices.id });

    // 3) Unassigned invoice INSIDE scoped categories (must NOT be pulled by agent without assignment)
    const [unassignedInScopeInv] = await db.insert(invoices).values({
      invoiceNumber: `INV-UNASS-IN-${suffix}`,
      clientId: scopedClient.id,
      brokerId: scopedBroker.id,
      loadId: null,
      amount: "900.00",
      status: "submitted",
      assignedTo: null,
      submittedBy: null,
    }).returning({ id: invoices.id });

    // 4) Unassigned invoice OUTSIDE scoped categories (must NOT be seen by agent, MUST be seen by manager)
    const [unassignedOutScopeInv] = await db.insert(invoices).values({
      invoiceNumber: `INV-UNASS-OUT-${suffix}`,
      clientId: otherClient.id,
      brokerId: otherBroker.id,
      loadId: null,
      amount: "1500.00",
      status: "submitted",
      assignedTo: null,
      submittedBy: null,
    }).returning({ id: invoices.id });

    createdInvoiceIds.push(
      assignedReviewInv.id,
      assignedFundingInv.id,
      unassignedInScopeInv.id,
      unassignedOutScopeInv.id,
    );

    // Test with canonical "invoice_review" operational rule
    const reviewRule = await createOperationalRule(
      {
        name: `Invoice Review Rule ${suffix}`,
        agentIds: [unassignedAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.INVOICE_REVIEW, authorizationLevels: ["view", "review"], grantsAccess: false }],
        portfolioScope: "carrier_categories",
        allCarrierCategories: false,
        carrierCategoryIds: [carrierCatId!],
        allBrokerCategories: false,
        brokerCategoryIds: [brokerCat.id],
        responsibilityType: "primary_owner",
        requiresManagementApproval: false,
        active: true,
        priority: 20,
      },
      adminActor,
    );
    createdRuleIds.push(reviewRule.id);

    // Verify independent category scope checks
    assert.equal(await isCarrierAllowedForUser(unassignedAgentId, "employee", scopedClient.id), true);
    assert.equal(await isCarrierAllowedForUser(unassignedAgentId, "employee", otherClient.id), false);
    assert.equal(await isBrokerAllowedForUser(unassignedAgentId, "employee", scopedBroker.id), true);
    assert.equal(await isBrokerAllowedForUser(unassignedAgentId, "employee", otherBroker.id), false);

    const agentQueueReview = await readDashboardQueue({ id: unassignedAgentId, role: "employee", name: "Unassigned Agent" });
    const agentReviewIds = agentQueueReview.queueGroups.flatMap(g => g.items.map(item => item.id));
    assert.equal(agentReviewIds.includes(assignedReviewInv.id), true, "Assigned invoice_review item in scope must appear in agent queue");
    assert.equal(agentReviewIds.includes(unassignedInScopeInv.id), false, "Unassigned invoice must NOT appear in agent queue (no unassigned-pool fallback)");
    assert.equal(agentReviewIds.includes(unassignedOutScopeInv.id), false, "Out-of-scope unassigned invoice must NOT appear in agent queue");

    // Switch rule access point to canonical "funding_approval" and verify funding-eligible item appears
    await updateOperationalRule(
      reviewRule.id,
      {
        accessPoints: [{ accessPointKey: OPERATIONAL_ACCESS_POINT_KEYS.FUNDING_APPROVAL, authorizationLevels: ["view", "review"], grantsAccess: false }],
      },
      adminActor,
    );
    const agentQueueFunding = await readDashboardQueue({ id: unassignedAgentId, role: "employee", name: "Unassigned Agent" });
    const agentFundingIds = agentQueueFunding.queueGroups.flatMap(g => g.items.map(item => item.id));
    assert.equal(agentFundingIds.includes(assignedFundingInv.id), true, "Assigned funding_approval item in scope must appear in agent queue");
    assert.equal(agentFundingIds.includes(unassignedInScopeInv.id), false, "Unassigned invoice must still NOT appear in agent queue");
    assert.equal(agentFundingIds.includes(unassignedOutScopeInv.id), false, "Out-of-scope unassigned invoice must still NOT appear in agent queue");

    // Manager without operational rules still sees ALL invoices including unassigned ones
    const managerQueue = await readDashboardQueue({ id: managerId, role: "manager", name: "Manager Tester" });
    const managerIds = managerQueue.queueGroups.flatMap(g => g.items.map(item => item.id));
    assert.equal(managerIds.includes(assignedReviewInv.id), true, "Manager must see assigned review invoice");
    assert.equal(managerIds.includes(assignedFundingInv.id), true, "Manager must see assigned funding invoice");
    assert.equal(managerIds.includes(unassignedInScopeInv.id), true, "Manager must see unassigned in-scope invoice");
    assert.equal(managerIds.includes(unassignedOutScopeInv.id), true, "Manager must see unassigned out-of-scope invoice");
  });
});
