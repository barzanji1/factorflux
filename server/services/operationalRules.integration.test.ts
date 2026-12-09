import test from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import {
  agentCategories,
  agentCategoryAssignments,
  brokerCategories,
  brokers,
  carrierCategories,
  carrierCategoryAssignments,
  clients,
  operationalRules,
  ruleAuditLogs,
  userPermissions,
  users,
} from "../../shared/schema";
import {
  OPERATIONAL_ACCESS_POINTS,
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
  getOperationalRuleGrantedPermissions,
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

test("operational rules engine: CRUD, overlapping rules, RBAC enforcement, anti-escalation, and agent assignments", async (t) => {
  await ensureOperationalRulesTables();
  const suffix = `oprules-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const adminId = `${suffix}-admin`;
  const managerId = `${suffix}-manager`;
  const agentId = `${suffix}-agent`;
  const unassignedAgentId = `${suffix}-unassigned`;

  const createdRuleIds: number[] = [];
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
    if (createdRuleIds.length > 0) {
      await db.delete(operationalRules).where(inArray(operationalRules.id, createdRuleIds));
    }
    if (agentCatId) await db.delete(agentCategories).where(eq(agentCategories.id, agentCatId));
    if (carrierCatId) await db.delete(carrierCategories).where(eq(carrierCategories.id, carrierCatId));
    await db.delete(userPermissions).where(inArray(userPermissions.userId, [adminId, managerId, agentId, unassignedAgentId]));
    await db.delete(ruleAuditLogs).where(inArray(ruleAuditLogs.actorId, [adminId, managerId, agentId]));
    await db.delete(users).where(inArray(users.id, [adminId, managerId, agentId, unassignedAgentId]));
    invalidateOperationalRulesCache();
  });

  await t.test("access point catalog contains only real FactorFlux capabilities and never grants admin", () => {
    assert.ok(OPERATIONAL_ACCESS_POINTS.length >= 17);
    for (const ap of OPERATIONAL_ACCESS_POINTS) {
      assert.notEqual(ap.permission, "admin", `${ap.key} must never map to admin`);
      assert.ok(ap.supportedLevels.length > 0);
      assert.ok(ap.routes.length > 0);
    }
  });

  await t.test("agent without rule has no rule-granted reports access; active AR Reviews rule grants it; deactivation revokes it", async () => {
    const before = await getOperationalRuleGrantedPermissions(agentId, "employee");
    assert.equal(before.includes("reports"), false);

    const rule = await createOperationalRule(
      {
        name: `AR Reviews Specialist ${suffix}`,
        description: "Handles AR aging and broker follow-ups",
        agentIds: [agentId],
        agentCategoryIds: [],
        accessPoints: [
          { accessPointKey: "ar_reviews", authorizationLevels: ["view", "review", "export"], grantsAccess: true },
          { accessPointKey: "collections", authorizationLevels: ["view", "manage"], grantsAccess: false },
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

    // Grants granular "ar_reviews" (grantsAccess: true) — NEVER broad "reports" or responsibility-only "followups"
    const during = await getOperationalRuleGrantedPermissions(agentId, "employee");
    assert.equal(during.includes("ar_reviews"), true, "Active AR Reviews rule must grant granular ar_reviews permission");
    assert.equal(during.includes("reports"), false, "Active AR Reviews rule must NOT grant broad financial reports permission");
    assert.equal(during.includes("followups"), false, "Responsibility-only collections entry must NOT grant followups permission");

    const effective = await getEffectiveOperationalAccessForUser(agentId);
    assert.equal(effective.effectivePermissions.includes("ar_reviews"), true);
    assert.equal(effective.effectivePermissions.includes("reports"), false);
    assert.equal(effective.effectivePermissions.includes("followups"), false);
    assert.equal(effective.accessPoints.some(ap => ap.accessPointKey === "collections" && !ap.grantsAccess), true);

    // Deactivation immediately revokes rule-granted permission
    await updateOperationalRule(rule.id, { active: false }, adminActor);
    const afterDeactivate = await getOperationalRuleGrantedPermissions(agentId, "employee");
    assert.equal(afterDeactivate.includes("ar_reviews"), false, "Deactivating rule must immediately revoke ar_reviews access");

    // Re-activate for subsequent overlap test
    await updateOperationalRule(rule.id, { active: true }, adminActor);
  });

  await t.test("overlapping rules via agent category merge deterministically and enforce financial approval ceiling for employees", async () => {
    const groupRule = await createOperationalRule(
      {
        name: `Funding Review Team ${suffix}`,
        agentIds: [],
        agentCategoryIds: [agentCatId!],
        accessPoints: [
          { accessPointKey: "funding_approval", authorizationLevels: ["view", "review", "approve"], grantsAccess: true },
          { accessPointKey: "ar_reviews", authorizationLevels: ["view"], grantsAccess: true },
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
    assert.equal(effective.matchedRuleIds.length, 2, "Agent matches both direct rule and category rule");
    const funding = effective.accessPoints.find(ap => ap.accessPointKey === "funding_approval");
    assert.ok(funding, "Funding approval access point is present");
    assert.equal(funding.levels.includes("approve"), false, "Employee must NEVER receive approve on funding_approval");
    assert.equal(funding.levels.includes("review"), true);
    assert.equal(funding.managementApprovalRequired, true, "Management approval must be forced true");
    assert.ok(effective.ceilingNotes.length > 0, "Ceiling note explains separation of duties");
    assert.equal(effective.effectivePermissions.includes("admin"), false);
  });

  await t.test("privilege escalation prevention blocks employees and managers from granting permissions they do not hold", async () => {
    // Employee cannot create rules
    await assert.rejects(
      () => createOperationalRule(
        {
          name: "Unauthorized Employee Rule",
          agentIds: [agentId],
          accessPoints: [{ accessPointKey: "reports", authorizationLevels: ["view"], grantsAccess: true }],
        },
        { id: agentId, role: "employee", effectivePermissions: ["dashboard", "invoices"] },
      ),
      (err: any) => err?.status === 403,
    );

    // Manager lacking "payments" cannot grant payout_review access
    await assert.rejects(
      () => createOperationalRule(
        {
          name: "Manager Escalation Attempt",
          agentIds: [agentId],
          accessPoints: [{ accessPointKey: "payout_review", authorizationLevels: ["view"], grantsAccess: true }],
        },
        { id: managerId, role: "manager", effectivePermissions: ["dashboard", "invoices", "rules"] },
      ),
      (err: any) => err?.status === 403 && /Privilege escalation blocked/i.test(err?.message || ""),
    );
  });

  await t.test("agent assignments overview reports assigned rules, effective permissions, KPIs, and deletion cleans up", async () => {
    const overview = await listAgentAssignmentOverviews();
    const assigned = overview.agents.find(a => a.id === agentId);
    const unassigned = overview.agents.find(a => a.id === unassignedAgentId);
    assert.ok(assigned, "Assigned agent appears in overview");
    assert.ok(unassigned, "Unassigned agent appears in overview");
    assert.equal(assigned.assignedRules.filter(r => r.active).length, 2);
    assert.equal(unassigned.assignedRules.filter(r => r.active).length, 0);
    assert.ok(overview.summary.activeRules >= 2);
    assert.ok(overview.summary.assignedAgents >= 1);
    assert.ok(overview.summary.unassignedAgents >= 1);

    // Pure resolver sanity check: admin gets approve without ceiling
    const adminPreview = computeEffectiveOperationalAccess({
      userId: adminId,
      role: "admin",
      basePermissions: ["factoring", "admin"],
      rules: await listEnrichedOperationalRules(),
    });
    assert.equal(adminPreview.ceilingNotes.length, 0);

    // Delete one created rule and verify audit trail recorded it
    const toDelete = createdRuleIds.pop()!;
    await deleteOperationalRule(toDelete, adminId);
    const audits = (await pool.query(
      "SELECT action FROM rule_audit_logs WHERE entity_type='operational_rule' AND entity_id=$1",
      [String(toDelete)],
    )).rows;
    assert.ok(audits.some(r => r.action === "delete"));
  });

  await t.test("independent carrier and broker category scoping enforces server-side record access", async () => {
    const brokerCat = await createBrokerCategory(
      { name: `Dump Brokers ${suffix}`, description: "Scoped dump broker group", active: true },
      adminId,
    );
    const [scopedClient] = await db.insert(clients).values({ name: `Scoped Carrier ${suffix}`, status: "active" }).returning({ id: clients.id });
    const [otherClient] = await db.insert(clients).values({ name: `Other Carrier ${suffix}`, status: "active" }).returning({ id: clients.id });
    const [scopedBroker] = await db.insert(brokers).values({ name: `Scoped Broker ${suffix}`, contactPerson: "Broker Contact", email: `scoped-${suffix}@example.invalid`, phone: "555-0100", status: "active" }).returning({ id: brokers.id });
    const [otherBroker] = await db.insert(brokers).values({ name: `Other Broker ${suffix}`, contactPerson: "Broker Contact", email: `other-${suffix}@example.invalid`, phone: "555-0101", status: "active" }).returning({ id: brokers.id });

    await db.insert(carrierCategoryAssignments).values({ clientId: scopedClient.id, categoryId: carrierCatId!, assignedBy: adminId });
    await setBrokerCategoryMembers(brokerCat.id, [scopedBroker.id], adminId);

    const scopedRule = await createOperationalRule(
      {
        name: `Independent Category Scope ${suffix}`,
        agentIds: [unassignedAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: "broker_follow_ups", authorizationLevels: ["view", "manage"], grantsAccess: true }],
        portfolioScope: "carrier_categories",
        allCarrierCategories: false,
        carrierCategoryIds: [carrierCatId!],
        allBrokerCategories: false,
        brokerCategoryIds: [brokerCat.id],
        responsibilityType: "primary_owner",
        requiresManagementApproval: false,
        active: true,
        priority: 25,
      },
      adminActor,
    );
    createdRuleIds.push(scopedRule.id);

    const scope = await getAgentCategoryScope(unassignedAgentId, "employee");
    assert.equal(scope.allCarriers, false);
    assert.deepEqual(scope.allowedCarrierCategoryIds, [carrierCatId!]);
    assert.equal(scope.allBrokers, false);
    assert.deepEqual(scope.allowedBrokerCategoryIds, [brokerCat.id]);

    assert.equal(await isCarrierAllowedForUser(unassignedAgentId, "employee", scopedClient.id), true);
    assert.equal(await isCarrierAllowedForUser(unassignedAgentId, "employee", otherClient.id), false);
    assert.equal(await isBrokerAllowedForUser(unassignedAgentId, "employee", scopedBroker.id), true);
    assert.equal(await isBrokerAllowedForUser(unassignedAgentId, "employee", otherBroker.id), false);
    // Admins always retain full access
    assert.equal(await isBrokerAllowedForUser(adminId, "admin", otherBroker.id), true);

    await db.delete(clients).where(inArray(clients.id, [scopedClient.id, otherClient.id]));
    await db.delete(brokers).where(inArray(brokers.id, [scopedBroker.id, otherBroker.id]));
    await db.delete(brokerCategories).where(eq(brokerCategories.id, brokerCat.id));
  });

  await t.test("two isolated agents (Agent A: Carrier Follow-Ups only vs Agent B: AR Reviews only) with immediate revocation", async () => {
    const agentAId = `op_agent_a_${suffix}`;
    const agentBId = `op_agent_b_${suffix}`;
    await db.insert(users).values([
      { id: agentAId, email: `${agentAId}@example.invalid`, firstName: "Agent", lastName: "Alpha", role: "employee", status: "active" },
      { id: agentBId, email: `${agentBId}@example.invalid`, firstName: "Agent", lastName: "Beta", role: "employee", status: "active" },
    ]);

    const ruleA = await createOperationalRule(
      {
        name: `Agent A Carrier Follow-Ups ${suffix}`,
        agentIds: [agentAId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: "carrier_follow_ups", authorizationLevels: ["view", "manage"], grantsAccess: true }],
        portfolioScope: "all",
        allCarrierCategories: true,
        carrierCategoryIds: [],
        allBrokerCategories: true,
        brokerCategoryIds: [],
        responsibilityType: "primary_owner",
        requiresManagementApproval: false,
        active: true,
      },
      adminActor,
    );

    const ruleB = await createOperationalRule(
      {
        name: `Agent B AR Reviews ${suffix}`,
        agentIds: [agentBId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: "ar_reviews", authorizationLevels: ["view", "review"], grantsAccess: true }],
        portfolioScope: "all",
        allCarrierCategories: true,
        carrierCategoryIds: [],
        allBrokerCategories: true,
        brokerCategoryIds: [],
        responsibilityType: "reviewer",
        requiresManagementApproval: false,
        active: true,
      },
      adminActor,
    );

    const permsA = await getOperationalRuleGrantedPermissions(agentAId, "employee");
    const permsB = await getOperationalRuleGrantedPermissions(agentBId, "employee");

    assert.ok(permsA.includes("followups"), "Agent A must receive followups permission");
    assert.equal(permsA.includes("ar_reviews"), false, "Agent A must NOT receive ar_reviews permission");
    assert.equal(permsA.includes("reports"), false, "Agent A must NOT receive broad reports permission");

    assert.ok(permsB.includes("ar_reviews"), "Agent B must receive granular ar_reviews permission");
    assert.equal(permsB.includes("reports"), false, "AR Reviews must NOT unintentionally grant unrelated financial reports");
    assert.equal(permsB.includes("followups"), false, "Agent B must NOT receive followups permission");

    // Revoke Agent A's rule (deactivate) and verify immediate server-side revocation without restart
    await updateOperationalRule(ruleA.id, { active: false }, adminActor);
    const permsAAfterRevoke = await getOperationalRuleGrantedPermissions(agentAId, "employee");
    assert.equal(permsAAfterRevoke.includes("followups"), false, "Revoked rule must immediately remove followups access");

    // Agent B remains unaffected
    const permsBStillActive = await getOperationalRuleGrantedPermissions(agentBId, "employee");
    assert.ok(permsBStillActive.includes("ar_reviews"), "Agent B retains ar_reviews permission after Agent A revocation");

    await deleteOperationalRule(ruleB.id, adminId);
    const permsBAfterDelete = await getOperationalRuleGrantedPermissions(agentBId, "employee");
    assert.equal(permsBAfterDelete.includes("ar_reviews"), false, "Deleted rule must immediately remove ar_reviews access");
    await deleteOperationalRule(ruleA.id, adminId);
    await db.delete(users).where(inArray(users.id, [agentAId, agentBId]));
  });

  await t.test("overlapping rules cannot broaden carrier or broker category restrictions, and startup schema validation passes", async () => {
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

    const r1 = await createOperationalRule(
      {
        name: `Carrier Restricted Rule ${suffix}`,
        agentIds: [overlapAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: "carrier_follow_ups", authorizationLevels: ["view", "manage"], grantsAccess: true }],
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

    const r2 = await createOperationalRule(
      {
        name: `Broker Restricted Rule ${suffix}`,
        agentIds: [overlapAgentId],
        agentCategoryIds: [],
        accessPoints: [{ accessPointKey: "ar_reviews", authorizationLevels: ["view"], grantsAccess: true }],
        portfolioScope: "carrier_categories",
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

    const scope = await getAgentCategoryScope(overlapAgentId, "employee");
    assert.equal(scope.allCarriers, false, "Overlapping rule with default allCarriers MUST NOT broaden explicit carrier restriction");
    assert.deepEqual(scope.allowedCarrierCategoryIds, [carrierCatId!]);
    assert.equal(scope.allBrokers, false, "Overlapping rule with default allBrokers MUST NOT broaden explicit broker restriction");
    assert.deepEqual(scope.allowedBrokerCategoryIds, [brokerCat.id]);

    const entitySets = await getAllowedEntitySetsForUser(overlapAgentId, "employee");
    assert.equal(entitySets.allCarriers, false);
    assert.equal(entitySets.allBrokers, false);

    const responsibilities = await getOperationalResponsibilitiesForAgent(overlapAgentId, "employee");
    assert.equal(responsibilities.length, 2, "Agent must receive both active operational responsibilities");

    await deleteOperationalRule(r1.id, adminId);
    await deleteOperationalRule(r2.id, adminId);
    await db.delete(brokerCategories).where(eq(brokerCategories.id, brokerCat.id));
    await db.delete(users).where(eq(users.id, overlapAgentId));
  });
});
