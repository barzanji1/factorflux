import { parse } from "csv-parse/sync";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import {
  agentCategories,
  agentCategoryAssignments,
  brokerCategories,
  brokerCategoryAssignments,
  brokers,
  carrierCategories,
  carrierCategoryAssignments,
  clients,
  documentRuleAgentCategories,
  documentRuleAgents,
  documentRuleCarrierCategories,
  documentRules,
  ruleAuditLogs,
  users,
} from "../../shared/schema";
import type { DocumentRule } from "../../shared/schema";
import {
  SUPPORTED_DOCUMENT_TYPES,
  SUPPORTED_DOCUMENT_TYPE_VALUES,
  agentCategoryInputSchema,
  brokerCategoryInputSchema,
  carrierCategoryInputSchema,
  csvImportApplyRequestSchema,
  csvImportPreviewRequestSchema,
  documentRuleInputSchema,
  documentRulePatchSchema,
  slugifyCategoryName,
  type AgentSummary,
  type BrokerSummary,
  type CarrierSummary,
  type CategorySummary,
  type CsvImportPreviewResponse,
  type CsvImportPreviewRow,
  type EnrichedDocumentRule,
} from "../../shared/rules-engine";
import { checklistType } from "./docValidation";

type SelectExecutor = Pick<typeof db, "select">;

function formatStaffName(u: { firstName?: string | null; lastName?: string | null; email?: string | null; id: string }): string {
  const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return full || u.email || u.id;
}

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

export async function recordRuleAudit(
  entry: {
    entityType: "rule" | "carrier_category" | "agent_category" | "broker_category" | "carrier_assignment" | "agent_assignment" | "broker_assignment" | "csv_import";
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
    entityType: entry.entityType,
    entityId: String(entry.entityId),
    action: entry.action,
    actorId: entry.actorId ?? null,
    summary: entry.summary,
    beforeJson: entry.beforeJson ?? null,
    afterJson: entry.afterJson ?? null,
  });
}

// ─── Carrier Categories ──────────────────────────────────────────────────────

export async function listCarrierCategories(executor: SelectExecutor = db): Promise<CategorySummary[]> {
  const [cats, assignments, allClients] = await Promise.all([
    executor.select().from(carrierCategories).orderBy(asc(carrierCategories.name)),
    executor.select().from(carrierCategoryAssignments),
    executor.select({ id: clients.id, cargoType: clients.cargoType }).from(clients),
  ]);

  const membersByCat = new Map<number, Set<number>>();
  for (const a of assignments) {
    if (!membersByCat.has(a.categoryId)) membersByCat.set(a.categoryId, new Set());
    membersByCat.get(a.categoryId)!.add(a.clientId);
  }
  const catByCargo = new Map<string, number>();
  for (const c of cats) {
    if (c.cargoType) catByCargo.set(c.cargoType, c.id);
  }
  for (const cl of allClients) {
    if (cl.cargoType && catByCargo.has(cl.cargoType)) {
      const catId = catByCargo.get(cl.cargoType)!;
      if (!membersByCat.has(catId)) membersByCat.set(catId, new Set());
      membersByCat.get(catId)!.add(cl.id);
    }
  }

  return cats.map(c => {
    const members = Array.from(membersByCat.get(c.id) ?? []);
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? null,
      active: c.active,
      cargoType: c.cargoType ?? null,
      memberCount: members.length,
      memberIds: members,
      createdAt: c.createdAt,
    };
  });
}

export async function createCarrierCategory(raw: unknown, actorId: string): Promise<CategorySummary> {
  const input = carrierCategoryInputSchema.parse(raw);
  const slug = slugifyCategoryName(input.name);
  if (!slug) throw httpError(400, "Category name must contain letters or numbers");

  const [existing] = await db.select({ id: carrierCategories.id }).from(carrierCategories).where(eq(carrierCategories.slug, slug)).limit(1);
  if (existing) throw httpError(409, `Carrier category "${input.name}" already exists`);

  if (input.cargoType) {
    const [existingCargo] = await db.select({ id: carrierCategories.id }).from(carrierCategories).where(eq(carrierCategories.cargoType, input.cargoType)).limit(1);
    if (existingCargo) throw httpError(409, `A carrier category is already linked to load type "${input.cargoType}"`);
  }

  return db.transaction(async tx => {
    const [created] = await tx.insert(carrierCategories).values({
      name: input.name,
      slug,
      description: input.description ?? null,
      cargoType: input.cargoType ?? null,
      active: input.active ?? true,
      createdBy: actorId,
    }).returning();

    await recordRuleAudit({
      entityType: "carrier_category",
      entityId: created.id,
      action: "created",
      actorId,
      summary: `Created carrier category "${created.name}"`,
      afterJson: { id: created.id, name: created.name, active: created.active, cargoType: created.cargoType },
    }, tx);

    return {
      id: created.id,
      name: created.name,
      slug: created.slug,
      description: created.description ?? null,
      active: created.active,
      cargoType: created.cargoType ?? null,
      memberCount: 0,
      memberIds: [],
      createdAt: created.createdAt,
    };
  });
}

export async function updateCarrierCategory(id: number, raw: unknown, actorId: string): Promise<CategorySummary> {
  const [existing] = await db.select().from(carrierCategories).where(eq(carrierCategories.id, id)).limit(1);
  if (!existing) throw httpError(404, "Carrier category not found");

  const parsed = carrierCategoryInputSchema.partial().parse(raw);
  const nextName = parsed.name ?? existing.name;
  const nextSlug = parsed.name ? slugifyCategoryName(parsed.name) : existing.slug;
  if (!nextSlug) throw httpError(400, "Category name must contain letters or numbers");

  if (nextSlug !== existing.slug) {
    const [dup] = await db.select({ id: carrierCategories.id }).from(carrierCategories).where(eq(carrierCategories.slug, nextSlug)).limit(1);
    if (dup && dup.id !== id) throw httpError(409, `Carrier category "${nextName}" already exists`);
  }

  await db.transaction(async tx => {
    const [updated] = await tx.update(carrierCategories).set({
      name: nextName,
      slug: nextSlug,
      description: parsed.description !== undefined ? parsed.description : existing.description,
      active: parsed.active !== undefined ? parsed.active : existing.active,
      updatedAt: new Date(),
    }).where(eq(carrierCategories.id, id)).returning();

    const action = parsed.active !== undefined && parsed.active !== existing.active
      ? (parsed.active ? "activated" : "deactivated")
      : "updated";

    await recordRuleAudit({
      entityType: "carrier_category",
      entityId: id,
      action,
      actorId,
      summary: `${action === "activated" ? "Activated" : action === "deactivated" ? "Deactivated" : "Updated"} carrier category "${updated.name}"`,
      beforeJson: { name: existing.name, description: existing.description, active: existing.active },
      afterJson: { name: updated.name, description: updated.description, active: updated.active },
    }, tx);
  });
  const all = await listCarrierCategories(db);
  return all.find(c => c.id === id)!;
}

export async function setCarrierCategoryMembers(categoryId: number, clientIds: number[], actorId: string): Promise<CategorySummary> {
  const [category] = await db.select().from(carrierCategories).where(eq(carrierCategories.id, categoryId)).limit(1);
  if (!category) throw httpError(404, "Carrier category not found");

  const uniqueIds = Array.from(new Set(clientIds.filter(n => Number.isInteger(n) && n > 0)));
  if (uniqueIds.length > 0) {
    const found = await db.select({ id: clients.id }).from(clients).where(inArray(clients.id, uniqueIds));
    if (found.length !== uniqueIds.length) throw httpError(400, "One or more selected carriers do not exist");
  }

  await db.transaction(async tx => {
    const before = await tx.select({ clientId: carrierCategoryAssignments.clientId })
      .from(carrierCategoryAssignments)
      .where(eq(carrierCategoryAssignments.categoryId, categoryId));
    const beforeIds = before.map(b => b.clientId).sort((a, b) => a - b);

    await tx.delete(carrierCategoryAssignments).where(eq(carrierCategoryAssignments.categoryId, categoryId));
    if (uniqueIds.length > 0) {
      await tx.insert(carrierCategoryAssignments).values(
        uniqueIds.map(clientId => ({ clientId, categoryId, assignedBy: actorId })),
      ).onConflictDoNothing();
    }

    await recordRuleAudit({
      entityType: "carrier_assignment",
      entityId: categoryId,
      action: "assigned",
      actorId,
      summary: `Updated carrier assignments for "${category.name}" (${uniqueIds.length} carriers)`,
      beforeJson: { clientIds: beforeIds },
      afterJson: { clientIds: uniqueIds.slice().sort((a, b) => a - b) },
    }, tx);
  });
  const all = await listCarrierCategories(db);
  return all.find(c => c.id === categoryId)!;
}

// ─── Agent Categories ────────────────────────────────────────────────────────

export async function listAgentCategories(executor: SelectExecutor = db): Promise<CategorySummary[]> {
  const [cats, assignments] = await Promise.all([
    executor.select().from(agentCategories).orderBy(asc(agentCategories.name)),
    executor.select().from(agentCategoryAssignments),
  ]);

  const membersByCat = new Map<number, string[]>();
  for (const a of assignments) {
    const arr = membersByCat.get(a.categoryId) ?? [];
    arr.push(a.userId);
    membersByCat.set(a.categoryId, arr);
  }

  return cats.map(c => {
    const members = membersByCat.get(c.id) ?? [];
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? null,
      active: c.active,
      memberCount: members.length,
      memberIds: members,
      createdAt: c.createdAt,
    };
  });
}

export async function createAgentCategory(raw: unknown, actorId: string): Promise<CategorySummary> {
  const input = agentCategoryInputSchema.parse(raw);
  const slug = slugifyCategoryName(input.name);
  if (!slug) throw httpError(400, "Category name must contain letters or numbers");

  const [existing] = await db.select({ id: agentCategories.id }).from(agentCategories).where(eq(agentCategories.slug, slug)).limit(1);
  if (existing) throw httpError(409, `Agent category "${input.name}" already exists`);

  return db.transaction(async tx => {
    const [created] = await tx.insert(agentCategories).values({
      name: input.name,
      slug,
      description: input.description ?? null,
      active: input.active ?? true,
      createdBy: actorId,
    }).returning();

    await recordRuleAudit({
      entityType: "agent_category",
      entityId: created.id,
      action: "created",
      actorId,
      summary: `Created agent category "${created.name}"`,
      afterJson: { id: created.id, name: created.name, active: created.active },
    }, tx);

    return {
      id: created.id,
      name: created.name,
      slug: created.slug,
      description: created.description ?? null,
      active: created.active,
      memberCount: 0,
      memberIds: [],
      createdAt: created.createdAt,
    };
  });
}

export async function updateAgentCategory(id: number, raw: unknown, actorId: string): Promise<CategorySummary> {
  const [existing] = await db.select().from(agentCategories).where(eq(agentCategories.id, id)).limit(1);
  if (!existing) throw httpError(404, "Agent category not found");

  const parsed = agentCategoryInputSchema.partial().parse(raw);
  const nextName = parsed.name ?? existing.name;
  const nextSlug = parsed.name ? slugifyCategoryName(parsed.name) : existing.slug;
  if (!nextSlug) throw httpError(400, "Category name must contain letters or numbers");

  if (nextSlug !== existing.slug) {
    const [dup] = await db.select({ id: agentCategories.id }).from(agentCategories).where(eq(agentCategories.slug, nextSlug)).limit(1);
    if (dup && dup.id !== id) throw httpError(409, `Agent category "${nextName}" already exists`);
  }

  return db.transaction(async tx => {
    const [updated] = await tx.update(agentCategories).set({
      name: nextName,
      slug: nextSlug,
      description: parsed.description !== undefined ? parsed.description : existing.description,
      active: parsed.active !== undefined ? parsed.active : existing.active,
      updatedAt: new Date(),
    }).where(eq(agentCategories.id, id)).returning();

    const action = parsed.active !== undefined && parsed.active !== existing.active
      ? (parsed.active ? "activated" : "deactivated")
      : "updated";

    await recordRuleAudit({
      entityType: "agent_category",
      entityId: id,
      action,
      actorId,
      summary: `${action === "activated" ? "Activated" : action === "deactivated" ? "Deactivated" : "Updated"} agent category "${updated.name}"`,
      beforeJson: { name: existing.name, description: existing.description, active: existing.active },
      afterJson: { name: updated.name, description: updated.description, active: updated.active },
    }, tx);

    const all = await listAgentCategories(tx);
    return all.find(c => c.id === id)!;
  });
}

export async function setAgentCategoryMembers(categoryId: number, userIds: string[], actorId: string): Promise<CategorySummary> {
  const [category] = await db.select().from(agentCategories).where(eq(agentCategories.id, categoryId)).limit(1);
  if (!category) throw httpError(404, "Agent category not found");

  const uniqueIds = Array.from(new Set(userIds.map(s => s.trim()).filter(Boolean)));
  if (uniqueIds.length > 0) {
    const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, uniqueIds));
    if (found.length !== uniqueIds.length) throw httpError(400, "One or more selected agents do not exist");
  }

  return db.transaction(async tx => {
    const before = await tx.select({ userId: agentCategoryAssignments.userId })
      .from(agentCategoryAssignments)
      .where(eq(agentCategoryAssignments.categoryId, categoryId));
    const beforeIds = before.map(b => b.userId).sort();

    await tx.delete(agentCategoryAssignments).where(eq(agentCategoryAssignments.categoryId, categoryId));
    if (uniqueIds.length > 0) {
      await tx.insert(agentCategoryAssignments).values(
        uniqueIds.map(userId => ({ userId, categoryId, assignedBy: actorId })),
      ).onConflictDoNothing();
    }

    await recordRuleAudit({
      entityType: "agent_assignment",
      entityId: categoryId,
      action: "assigned",
      actorId,
      summary: `Updated agent assignments for "${category.name}" (${uniqueIds.length} agents)`,
      beforeJson: { userIds: beforeIds },
      afterJson: { userIds: uniqueIds.slice().sort() },
    }, tx);

    const all = await listAgentCategories(tx);
    return all.find(c => c.id === categoryId)!;
  });
}

// ─── Broker Categories ───────────────────────────────────────────────────────

let brokerCatTablesReady: Promise<void> | null = null;

export async function ensureBrokerCategoriesTables(): Promise<void> {
  if (!brokerCatTablesReady) {
    brokerCatTablesReady = pool.query(`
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
      CREATE INDEX IF NOT EXISTS broker_category_assignments_broker_idx
        ON broker_category_assignments(broker_id);
      CREATE INDEX IF NOT EXISTS broker_category_assignments_category_idx
        ON broker_category_assignments(category_id);
    `).then(() => undefined).catch((err) => {
      brokerCatTablesReady = null;
      throw err;
    });
  }
  await brokerCatTablesReady;
}

export async function listBrokerCategories(executor: SelectExecutor = db): Promise<CategorySummary[]> {
  await ensureBrokerCategoriesTables();
  const [cats, assignments] = await Promise.all([
    executor.select().from(brokerCategories).orderBy(asc(brokerCategories.name)),
    executor.select().from(brokerCategoryAssignments),
  ]);

  const membersByCat = new Map<number, number[]>();
  for (const a of assignments) {
    const arr = membersByCat.get(a.categoryId) ?? [];
    arr.push(a.brokerId);
    membersByCat.set(a.categoryId, arr);
  }

  return cats.map(c => {
    const members = membersByCat.get(c.id) ?? [];
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? null,
      active: c.active,
      memberCount: members.length,
      memberIds: members,
      createdAt: c.createdAt,
    };
  });
}

export async function createBrokerCategory(raw: unknown, actorId: string): Promise<CategorySummary> {
  await ensureBrokerCategoriesTables();
  const input = brokerCategoryInputSchema.parse(raw);
  const slug = slugifyCategoryName(input.name);
  if (!slug) throw httpError(400, "Category name must contain letters or numbers");

  const [existing] = await db.select({ id: brokerCategories.id }).from(brokerCategories).where(eq(brokerCategories.slug, slug)).limit(1);
  if (existing) throw httpError(409, `Broker category "${input.name}" already exists`);

  return db.transaction(async tx => {
    const [created] = await tx.insert(brokerCategories).values({
      name: input.name,
      slug,
      description: input.description ?? null,
      active: input.active ?? true,
      createdBy: actorId,
    }).returning();

    await recordRuleAudit({
      entityType: "broker_category",
      entityId: created.id,
      action: "created",
      actorId,
      summary: `Created broker category "${created.name}"`,
      afterJson: { id: created.id, name: created.name, active: created.active },
    }, tx);

    return {
      id: created.id,
      name: created.name,
      slug: created.slug,
      description: created.description ?? null,
      active: created.active,
      memberCount: 0,
      memberIds: [],
      createdAt: created.createdAt,
    };
  });
}

export async function updateBrokerCategory(id: number, raw: unknown, actorId: string): Promise<CategorySummary> {
  await ensureBrokerCategoriesTables();
  const [existing] = await db.select().from(brokerCategories).where(eq(brokerCategories.id, id)).limit(1);
  if (!existing) throw httpError(404, "Broker category not found");

  const parsed = brokerCategoryInputSchema.partial().parse(raw);
  const nextName = parsed.name ?? existing.name;
  const nextSlug = parsed.name ? slugifyCategoryName(parsed.name) : existing.slug;
  if (!nextSlug) throw httpError(400, "Category name must contain letters or numbers");

  if (nextSlug !== existing.slug) {
    const [dup] = await db.select({ id: brokerCategories.id }).from(brokerCategories).where(eq(brokerCategories.slug, nextSlug)).limit(1);
    if (dup && dup.id !== id) throw httpError(409, `Broker category "${nextName}" already exists`);
  }

  return db.transaction(async tx => {
    const [updated] = await tx.update(brokerCategories).set({
      name: nextName,
      slug: nextSlug,
      description: parsed.description !== undefined ? parsed.description : existing.description,
      active: parsed.active !== undefined ? parsed.active : existing.active,
      updatedAt: new Date(),
    }).where(eq(brokerCategories.id, id)).returning();

    const action = parsed.active !== undefined && parsed.active !== existing.active
      ? (parsed.active ? "activated" : "deactivated")
      : "updated";

    await recordRuleAudit({
      entityType: "broker_category",
      entityId: id,
      action,
      actorId,
      summary: `${action === "activated" ? "Activated" : action === "deactivated" ? "Deactivated" : "Updated"} broker category "${updated.name}"`,
      beforeJson: { name: existing.name, description: existing.description, active: existing.active },
      afterJson: { name: updated.name, description: updated.description, active: updated.active },
    }, tx);

    const all = await listBrokerCategories(tx);
    return all.find(c => c.id === id)!;
  });
}

export async function setBrokerCategoryMembers(categoryId: number, brokerIds: number[], actorId: string): Promise<CategorySummary> {
  await ensureBrokerCategoriesTables();
  const [category] = await db.select().from(brokerCategories).where(eq(brokerCategories.id, categoryId)).limit(1);
  if (!category) throw httpError(404, "Broker category not found");

  const uniqueIds = Array.from(new Set(brokerIds.filter(n => Number.isInteger(n) && n > 0)));
  if (uniqueIds.length > 0) {
    const found = await db.select({ id: brokers.id }).from(brokers).where(inArray(brokers.id, uniqueIds));
    if (found.length !== uniqueIds.length) throw httpError(400, "One or more selected brokers do not exist");
  }

  return db.transaction(async tx => {
    const before = await tx.select({ brokerId: brokerCategoryAssignments.brokerId })
      .from(brokerCategoryAssignments)
      .where(eq(brokerCategoryAssignments.categoryId, categoryId));
    const beforeIds = before.map(b => b.brokerId).sort((a, b) => a - b);

    await tx.delete(brokerCategoryAssignments).where(eq(brokerCategoryAssignments.categoryId, categoryId));
    if (uniqueIds.length > 0) {
      await tx.insert(brokerCategoryAssignments).values(
        uniqueIds.map(brokerId => ({ brokerId, categoryId, assignedBy: actorId })),
      ).onConflictDoNothing();
    }

    await recordRuleAudit({
      entityType: "broker_assignment",
      entityId: categoryId,
      action: "assigned",
      actorId,
      summary: `Updated broker assignments for "${category.name}" (${uniqueIds.length} brokers)`,
      beforeJson: { brokerIds: beforeIds },
      afterJson: { brokerIds: uniqueIds.slice().sort((a, b) => a - b) },
    }, tx);

    const all = await listBrokerCategories(tx);
    return all.find(c => c.id === categoryId)!;
  });
}

export async function listAssignableBrokers(executor: SelectExecutor = db): Promise<BrokerSummary[]> {
  await ensureBrokerCategoriesTables();
  const [allBrokers, assignments] = await Promise.all([
    executor.select({
      id: brokers.id,
      name: brokers.name,
      mcNumber: brokers.mcNumber,
      status: brokers.status,
    }).from(brokers).orderBy(asc(brokers.name)),
    executor.select().from(brokerCategoryAssignments),
  ]);

  const catsByBroker = new Map<number, number[]>();
  for (const a of assignments) {
    const list = catsByBroker.get(a.brokerId) ?? [];
    list.push(a.categoryId);
    catsByBroker.set(a.brokerId, list);
  }

  return allBrokers.map(b => ({
    id: b.id,
    name: b.name,
    mcNumber: b.mcNumber ?? null,
    status: b.status,
    categoryIds: catsByBroker.get(b.id) ?? [],
  }));
}

// ─── Assignable Staff & Carriers ─────────────────────────────────────────────

export async function listAssignableAgents(executor: SelectExecutor = db): Promise<AgentSummary[]> {
  const [staff, assignments] = await Promise.all([
    executor.select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      status: users.status,
    }).from(users).where(eq(users.status, "active")).orderBy(asc(users.firstName), asc(users.lastName)),
    executor.select().from(agentCategoryAssignments),
  ]);

  const catsByUser = new Map<string, number[]>();
  for (const a of assignments) {
    const list = catsByUser.get(a.userId) ?? [];
    list.push(a.categoryId);
    catsByUser.set(a.userId, list);
  }

  return staff.map(u => ({
    id: u.id,
    name: formatStaffName(u),
    email: u.email ?? null,
    role: u.role,
    status: u.status,
    categoryIds: catsByUser.get(u.id) ?? [],
  }));
}

export async function listAssignableCarriers(executor: SelectExecutor = db): Promise<CarrierSummary[]> {
  const [allClients, assignments, cats] = await Promise.all([
    executor.select({
      id: clients.id,
      name: clients.name,
      mcNumber: clients.mcNumber,
      cargoType: clients.cargoType,
      status: clients.status,
    }).from(clients).orderBy(asc(clients.name)),
    executor.select().from(carrierCategoryAssignments),
    executor.select({ id: carrierCategories.id, cargoType: carrierCategories.cargoType }).from(carrierCategories),
  ]);

  const catByCargo = new Map<string, number>();
  for (const c of cats) {
    if (c.cargoType) catByCargo.set(c.cargoType, c.id);
  }

  const catsByClient = new Map<number, Set<number>>();
  for (const a of assignments) {
    if (!catsByClient.has(a.clientId)) catsByClient.set(a.clientId, new Set());
    catsByClient.get(a.clientId)!.add(a.categoryId);
  }

  return allClients.map(cl => {
    const set = new Set<number>(catsByClient.get(cl.id) ?? []);
    if (cl.cargoType && catByCargo.has(cl.cargoType)) {
      set.add(catByCargo.get(cl.cargoType)!);
    }
    return {
      id: cl.id,
      name: cl.name,
      mcNumber: cl.mcNumber ?? null,
      cargoType: cl.cargoType ?? null,
      status: cl.status,
      categoryIds: Array.from(set),
    };
  });
}

// ─── Enriched Document Rules CRUD ────────────────────────────────────────────

export async function listEnrichedDocumentRules(executor: SelectExecutor = db): Promise<EnrichedDocumentRule[]> {
  const [rules, ruleCarrierLinks, ruleAgentCatLinks, ruleAgentLinks, allCarrierCats, allAgentCats, allStaff] = await Promise.all([
    executor.select().from(documentRules).orderBy(asc(documentRules.sortOrder), asc(documentRules.id)),
    executor.select().from(documentRuleCarrierCategories),
    executor.select().from(documentRuleAgentCategories),
    executor.select().from(documentRuleAgents),
    executor.select().from(carrierCategories),
    executor.select().from(agentCategories),
    executor.select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
    }).from(users),
  ]);

  const carrierCatMap = new Map(allCarrierCats.map(c => [c.id, c]));
  const agentCatMap = new Map(allAgentCats.map(c => [c.id, c]));
  const staffMap = new Map(allStaff.map(u => [u.id, u]));

  const carrierCatsByRule = new Map<number, number[]>();
  for (const l of ruleCarrierLinks) {
    const arr = carrierCatsByRule.get(l.ruleId) ?? [];
    arr.push(l.categoryId);
    carrierCatsByRule.set(l.ruleId, arr);
  }

  const agentCatsByRule = new Map<number, number[]>();
  for (const l of ruleAgentCatLinks) {
    const arr = agentCatsByRule.get(l.ruleId) ?? [];
    arr.push(l.categoryId);
    agentCatsByRule.set(l.ruleId, arr);
  }

  const agentsByRule = new Map<number, string[]>();
  for (const l of ruleAgentLinks) {
    const arr = agentsByRule.get(l.ruleId) ?? [];
    arr.push(l.userId);
    agentsByRule.set(l.ruleId, arr);
  }

  return rules.map(r => {
    const cIds = carrierCatsByRule.get(r.id) ?? [];
    const acIds = agentCatsByRule.get(r.id) ?? [];
    const uIds = agentsByRule.get(r.id) ?? [];
    return {
      id: r.id,
      documentType: r.documentType,
      label: r.label,
      description: r.description ?? null,
      required: r.required,
      requiredForStage: r.requiredForStage as "start_review" | "approve",
      sortOrder: r.sortOrder ?? 0,
      active: r.active,
      allCarrierCategories: r.allCarrierCategories,
      allEligibleAgents: r.allEligibleAgents,
      carrierCategoryIds: cIds,
      carrierCategories: cIds
        .map(id => carrierCatMap.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, active: c.active })),
      agentCategoryIds: acIds,
      agentCategories: acIds
        .map(id => agentCatMap.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, active: c.active })),
      agentIds: uIds,
      agents: uIds
        .map(id => staffMap.get(id))
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map(u => ({ id: u.id, name: formatStaffName(u), role: u.role })),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  });
}

async function validateRuleTargets(input: {
  allCarrierCategories: boolean;
  carrierCategoryIds: number[];
  allEligibleAgents: boolean;
  agentCategoryIds: number[];
  agentIds: string[];
}) {
  if (!input.allCarrierCategories && input.carrierCategoryIds.length === 0) {
    throw httpError(400, "Select at least one carrier category or enable 'All Carrier Categories'");
  }
  if (!input.allEligibleAgents && input.agentCategoryIds.length === 0 && input.agentIds.length === 0) {
    throw httpError(400, "Select at least one agent category or individual agent, or enable 'All Eligible Agents'");
  }

  if (input.carrierCategoryIds.length > 0) {
    const found = await db.select({ id: carrierCategories.id }).from(carrierCategories).where(inArray(carrierCategories.id, input.carrierCategoryIds));
    if (found.length !== input.carrierCategoryIds.length) throw httpError(400, "One or more carrier categories do not exist");
  }
  if (input.agentCategoryIds.length > 0) {
    const found = await db.select({ id: agentCategories.id }).from(agentCategories).where(inArray(agentCategories.id, input.agentCategoryIds));
    if (found.length !== input.agentCategoryIds.length) throw httpError(400, "One or more agent categories do not exist");
  }
  if (input.agentIds.length > 0) {
    const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, input.agentIds));
    if (found.length !== input.agentIds.length) throw httpError(400, "One or more assigned agents do not exist");
  }
}

export async function createEnrichedDocumentRule(raw: unknown, actorId: string): Promise<EnrichedDocumentRule> {
  const input = documentRuleInputSchema.parse(raw);
  if (!SUPPORTED_DOCUMENT_TYPE_VALUES.includes(input.documentType)) {
    throw httpError(400, `Unsupported document type "${input.documentType}". Choose from supported document types.`);
  }

  const carrierCategoryIds = input.allCarrierCategories ? [] : Array.from(new Set(input.carrierCategoryIds));
  const agentCategoryIds = input.allEligibleAgents ? [] : Array.from(new Set(input.agentCategoryIds));
  const agentIds = input.allEligibleAgents ? [] : Array.from(new Set(input.agentIds));

  await validateRuleTargets({
    allCarrierCategories: input.allCarrierCategories,
    carrierCategoryIds,
    allEligibleAgents: input.allEligibleAgents,
    agentCategoryIds,
    agentIds,
  });

  return db.transaction(async tx => {
    const [created] = await tx.insert(documentRules).values({
      documentType: input.documentType,
      label: input.label,
      description: input.description ?? null,
      required: input.required,
      requiredForStage: input.requiredForStage,
      sortOrder: input.sortOrder,
      active: input.active,
      allCarrierCategories: input.allCarrierCategories,
      allEligibleAgents: input.allEligibleAgents,
      createdBy: actorId,
    }).returning();

    if (carrierCategoryIds.length > 0) {
      await tx.insert(documentRuleCarrierCategories).values(
        carrierCategoryIds.map(categoryId => ({ ruleId: created.id, categoryId })),
      ).onConflictDoNothing();
    }
    if (agentCategoryIds.length > 0) {
      await tx.insert(documentRuleAgentCategories).values(
        agentCategoryIds.map(categoryId => ({ ruleId: created.id, categoryId })),
      ).onConflictDoNothing();
    }
    if (agentIds.length > 0) {
      await tx.insert(documentRuleAgents).values(
        agentIds.map(userId => ({ ruleId: created.id, userId })),
      ).onConflictDoNothing();
    }

    const enrichedList = await listEnrichedDocumentRules(tx);
    const enriched = enrichedList.find(r => r.id === created.id)!;

    await recordRuleAudit({
      entityType: "rule",
      entityId: created.id,
      action: "created",
      actorId,
      summary: `Created rule "${enriched.label}" (${enriched.documentType}) for ${enriched.allCarrierCategories ? "All Carrier Categories" : enriched.carrierCategories.map(c => c.name).join(", ")}`,
      afterJson: enriched as unknown as Record<string, unknown>,
    }, tx);

    return enriched;
  });
}

export async function updateEnrichedDocumentRule(id: number, raw: unknown, actorId: string): Promise<EnrichedDocumentRule> {
  const existingList = await listEnrichedDocumentRules(db);
  const existing = existingList.find(r => r.id === id);
  if (!existing) throw httpError(404, "Document rule not found");

  const patch = documentRulePatchSchema.parse(raw);

  const nextDocType = patch.documentType ?? existing.documentType;
  if (patch.documentType && patch.documentType !== existing.documentType && !SUPPORTED_DOCUMENT_TYPE_VALUES.includes(patch.documentType)) {
    throw httpError(400, `Unsupported document type "${patch.documentType}". Choose from supported document types.`);
  }

  const nextAllCarriers = patch.allCarrierCategories ?? existing.allCarrierCategories;
  const nextAllAgents = patch.allEligibleAgents ?? existing.allEligibleAgents;
  const nextCarrierCatIds = nextAllCarriers ? [] : Array.from(new Set(patch.carrierCategoryIds ?? existing.carrierCategoryIds));
  const nextAgentCatIds = nextAllAgents ? [] : Array.from(new Set(patch.agentCategoryIds ?? existing.agentCategoryIds));
  const nextAgentIds = nextAllAgents ? [] : Array.from(new Set(patch.agentIds ?? existing.agentIds));

  await validateRuleTargets({
    allCarrierCategories: nextAllCarriers,
    carrierCategoryIds: nextCarrierCatIds,
    allEligibleAgents: nextAllAgents,
    agentCategoryIds: nextAgentCatIds,
    agentIds: nextAgentIds,
  });

  return db.transaction(async tx => {
    await tx.update(documentRules).set({
      documentType: nextDocType,
      label: patch.label ?? existing.label,
      description: patch.description !== undefined ? patch.description : existing.description,
      required: patch.required ?? existing.required,
      requiredForStage: patch.requiredForStage ?? existing.requiredForStage,
      sortOrder: patch.sortOrder ?? existing.sortOrder,
      active: patch.active ?? existing.active,
      allCarrierCategories: nextAllCarriers,
      allEligibleAgents: nextAllAgents,
      updatedAt: new Date(),
    }).where(eq(documentRules.id, id));

    if (patch.allCarrierCategories !== undefined || patch.carrierCategoryIds !== undefined) {
      await tx.delete(documentRuleCarrierCategories).where(eq(documentRuleCarrierCategories.ruleId, id));
      if (nextCarrierCatIds.length > 0) {
        await tx.insert(documentRuleCarrierCategories).values(
          nextCarrierCatIds.map(categoryId => ({ ruleId: id, categoryId })),
        ).onConflictDoNothing();
      }
    }

    if (patch.allEligibleAgents !== undefined || patch.agentCategoryIds !== undefined) {
      await tx.delete(documentRuleAgentCategories).where(eq(documentRuleAgentCategories.ruleId, id));
      if (nextAgentCatIds.length > 0) {
        await tx.insert(documentRuleAgentCategories).values(
          nextAgentCatIds.map(categoryId => ({ ruleId: id, categoryId })),
        ).onConflictDoNothing();
      }
    }

    if (patch.allEligibleAgents !== undefined || patch.agentIds !== undefined) {
      await tx.delete(documentRuleAgents).where(eq(documentRuleAgents.ruleId, id));
      if (nextAgentIds.length > 0) {
        await tx.insert(documentRuleAgents).values(
          nextAgentIds.map(userId => ({ ruleId: id, userId })),
        ).onConflictDoNothing();
      }
    }

    const updatedList = await listEnrichedDocumentRules(tx);
    const updated = updatedList.find(r => r.id === id)!;

    const action = patch.active !== undefined && patch.active !== existing.active && Object.keys(patch).length === 1
      ? (patch.active ? "activated" : "deactivated")
      : "updated";

    await recordRuleAudit({
      entityType: "rule",
      entityId: id,
      action,
      actorId,
      summary: `${action === "activated" ? "Activated" : action === "deactivated" ? "Deactivated" : "Updated"} rule "${updated.label}"`,
      beforeJson: existing as unknown as Record<string, unknown>,
      afterJson: updated as unknown as Record<string, unknown>,
    }, tx);

    return updated;
  });
}

export async function deleteDocumentRuleWithAudit(id: number, actorId: string): Promise<void> {
  const existingList = await listEnrichedDocumentRules(db);
  const existing = existingList.find(r => r.id === id);
  if (!existing) throw httpError(404, "Document rule not found");

  await db.transaction(async tx => {
    await tx.delete(documentRules).where(eq(documentRules.id, id));
    await recordRuleAudit({
      entityType: "rule",
      entityId: id,
      action: "deleted",
      actorId,
      summary: `Deleted rule "${existing.label}" (${existing.documentType})`,
      beforeJson: existing as unknown as Record<string, unknown>,
    }, tx);
  });
}

export async function listRuleAuditLogs(limit = 50, executor: SelectExecutor = db) {
  const rows = await executor.select({
    id: ruleAuditLogs.id,
    entityType: ruleAuditLogs.entityType,
    entityId: ruleAuditLogs.entityId,
    action: ruleAuditLogs.action,
    actorId: ruleAuditLogs.actorId,
    summary: ruleAuditLogs.summary,
    beforeJson: ruleAuditLogs.beforeJson,
    afterJson: ruleAuditLogs.afterJson,
    createdAt: ruleAuditLogs.createdAt,
  }).from(ruleAuditLogs).orderBy(desc(ruleAuditLogs.createdAt), desc(ruleAuditLogs.id)).limit(Math.min(Math.max(limit, 1), 200));

  const actorIds = Array.from(new Set(rows.map(r => r.actorId).filter((s): s is string => Boolean(s))));
  const actors = actorIds.length > 0
    ? await executor.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email }).from(users).where(inArray(users.id, actorIds))
    : [];
  const actorMap = new Map(actors.map(a => [a.id, formatStaffName(a)]));

  return rows.map(r => ({
    ...r,
    actorName: r.actorId ? (actorMap.get(r.actorId) ?? r.actorId) : "System",
  }));
}

// ─── CSV Import (Preview + Transactional Apply) ──────────────────────────────

function detectCsvMapping(headers: string[], target: "carrier_categories" | "agent_categories" | "broker_categories") {
  const find = (patterns: RegExp[]) => headers.find(h => patterns.some(p => p.test(h.trim().toLowerCase()))) ?? "";
  return {
    categoryName: find([/^category(_?name)?$/, /^name$/, /^title$/, /^group(_?name)?$/, /^tier$/]) || headers[0] || "",
    description: find([/^desc/, /^notes?$/, /^details?$/, /^where\??$/]),
    active: find([/^active$/, /^status$/, /^enabled$/]),
    memberIdentifier: target === "carrier_categories"
      ? find([/^mc(_?number)?$/, /^carrier(_?id|_?name)?$/, /^client(_?id|_?name)?$/, /^company$/])
      : target === "broker_categories"
        ? find([/^mc(_?number)?$/, /^broker(_?id|_?name)?$/, /^debtor(_?id|_?name)?$/, /^company$/])
        : find([/^email$/, /^agent(_?email|_?id|_?name)?$/, /^employee(_?id)?$/, /^staff$/]),
  };
}

function parseActiveCell(value: string | undefined): { ok: boolean; value: boolean } {
  const norm = (value ?? "").trim().toLowerCase();
  if (!norm || ["true", "yes", "1", "active", "enabled", "y"].includes(norm)) return { ok: true, value: true };
  if (["false", "no", "0", "inactive", "disabled", "n"].includes(norm)) return { ok: true, value: false };
  return { ok: false, value: true };
}

export async function previewCategoryCsvImport(raw: unknown): Promise<CsvImportPreviewResponse> {
  const input = csvImportPreviewRequestSchema.parse(raw);

  let records: Record<string, string>[];
  try {
    records = parse(input.csvText, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as Record<string, string>[];
  } catch (err: any) {
    throw httpError(400, `Could not parse CSV: ${err?.message || "Invalid CSV format"}`);
  }

  if (records.length === 0) {
    throw httpError(400, "CSV contains no data rows");
  }

  const headers = Object.keys(records[0] ?? {});
  const suggestedMapping = input.mapping ?? detectCsvMapping(headers, input.target);

  if (input.target === "broker_categories") await ensureBrokerCategoriesTables();
  const [existingCats, existingCarriers, existingAgents, existingBrokers] = await Promise.all([
    input.target === "carrier_categories"
      ? db.select({ id: carrierCategories.id, slug: carrierCategories.slug, name: carrierCategories.name }).from(carrierCategories)
      : input.target === "broker_categories"
        ? db.select({ id: brokerCategories.id, slug: brokerCategories.slug, name: brokerCategories.name }).from(brokerCategories)
        : db.select({ id: agentCategories.id, slug: agentCategories.slug, name: agentCategories.name }).from(agentCategories),
    input.target === "carrier_categories"
      ? db.select({ id: clients.id, name: clients.name, mcNumber: clients.mcNumber }).from(clients)
      : Promise.resolve([]),
    input.target === "agent_categories"
      ? db.select({ id: users.id, email: users.email, firstName: users.firstName, lastName: users.lastName, status: users.status }).from(users)
      : Promise.resolve([]),
    input.target === "broker_categories"
      ? db.select({ id: brokers.id, name: brokers.name, mcNumber: brokers.mcNumber }).from(brokers)
      : Promise.resolve([]),
  ]);

  const existingSlugSet = new Set(existingCats.map(c => c.slug));
  const seenKeysInFile = new Set<string>();
  const newCategorySlugs = new Set<string>();
  const existingCategorySlugsMatched = new Set<string>();

  const rows: CsvImportPreviewRow[] = records.map((rec, idx) => {
    const rowNumber = idx + 2; // 1-based + header row
    const errors: string[] = [];

    const categoryName = (suggestedMapping.categoryName ? rec[suggestedMapping.categoryName] : "")?.trim() ?? "";
    const slug = slugifyCategoryName(categoryName);
    if (!categoryName) errors.push("Missing category name");
    else if (!slug) errors.push("Category name must include letters or numbers");
    else if (categoryName.length > 120) errors.push("Category name exceeds 120 characters");

    const description = suggestedMapping.description ? (rec[suggestedMapping.description]?.trim() || null) : null;
    if (description && description.length > 500) errors.push("Description exceeds 500 characters");

    const activeRaw = suggestedMapping.active ? rec[suggestedMapping.active] : undefined;
    const activeParsed = parseActiveCell(activeRaw);
    if (!activeParsed.ok) errors.push(`Invalid active status "${activeRaw}" (use true/false or active/inactive)`);

    const memberIdentifier = suggestedMapping.memberIdentifier ? (rec[suggestedMapping.memberIdentifier]?.trim() || null) : null;
    let matchedMemberId: number | string | null = null;
    let matchedMemberName: string | null = null;

    if (memberIdentifier) {
      const normMember = memberIdentifier.toLowerCase();
      if (input.target === "carrier_categories") {
        const mcDigits = memberIdentifier.replace(/^mc[-\s#]*/i, "").trim().toLowerCase();
        const match = existingCarriers.find(c =>
          String(c.id) === normMember ||
          (c.mcNumber && c.mcNumber.replace(/^mc[-\s#]*/i, "").trim().toLowerCase() === mcDigits) ||
          c.name.trim().toLowerCase() === normMember,
        );
        if (match) {
          matchedMemberId = match.id;
          matchedMemberName = match.name;
        } else {
          errors.push(`Carrier "${memberIdentifier}" was not found`);
        }
      } else if (input.target === "broker_categories") {
        const mcDigits = memberIdentifier.replace(/^mc[-\s#]*/i, "").trim().toLowerCase();
        const match = existingBrokers.find(b =>
          String(b.id) === normMember ||
          (b.mcNumber && b.mcNumber.replace(/^mc[-\s#]*/i, "").trim().toLowerCase() === mcDigits) ||
          b.name.trim().toLowerCase() === normMember,
        );
        if (match) {
          matchedMemberId = match.id;
          matchedMemberName = match.name;
        } else {
          errors.push(`Broker "${memberIdentifier}" was not found`);
        }
      } else {
        const match = existingAgents.find(u =>
          u.id.toLowerCase() === normMember ||
          (u.email && u.email.trim().toLowerCase() === normMember) ||
          formatStaffName(u).trim().toLowerCase() === normMember,
        );
        if (match) {
          matchedMemberId = match.id;
          matchedMemberName = formatStaffName(match);
        } else {
          errors.push(`Agent "${memberIdentifier}" was not found`);
        }
      }
    }

    const dedupeKey = `${slug}::${matchedMemberId ?? memberIdentifier ?? ""}`;
    const duplicateInFile = Boolean(slug && seenKeysInFile.has(dedupeKey));
    if (slug) seenKeysInFile.add(dedupeKey);

    const duplicateCategory = Boolean(slug && existingSlugSet.has(slug));
    if (slug && errors.length === 0) {
      if (duplicateCategory) existingCategorySlugsMatched.add(slug);
      else newCategorySlugs.add(slug);
    }

    return {
      rowNumber,
      categoryName,
      description,
      active: activeParsed.value,
      memberIdentifier,
      matchedMemberId,
      matchedMemberName,
      duplicateCategory,
      duplicateInFile,
      errors,
      valid: errors.length === 0,
    };
  });

  return {
    target: input.target,
    headers,
    suggestedMapping,
    rows,
    summary: {
      totalRows: rows.length,
      validRows: rows.filter(r => r.valid).length,
      invalidRows: rows.filter(r => !r.valid).length,
      newCategories: newCategorySlugs.size,
      existingCategories: existingCategorySlugsMatched.size,
      duplicateRowsInFile: rows.filter(r => r.duplicateInFile).length,
      matchedMembers: rows.filter(r => r.valid && r.matchedMemberId !== null).length,
    },
  };
}

export async function applyCategoryCsvImport(raw: unknown, actorId: string) {
  const input = csvImportApplyRequestSchema.parse(raw);
  const preview = await previewCategoryCsvImport({
    target: input.target,
    csvText: input.csvText,
    mapping: input.mapping,
  });

  if (!input.skipInvalidRows && preview.summary.invalidRows > 0) {
    throw httpError(400, `CSV import has ${preview.summary.invalidRows} invalid row(s). Fix errors or enable skipping invalid rows.`);
  }

  const validRows = preview.rows.filter(r => r.valid && !r.duplicateInFile);
  if (validRows.length === 0) {
    throw httpError(400, "No valid non-duplicate rows to import");
  }

  return db.transaction(async tx => {
    let createdCategories = 0;
    let updatedCategories = 0;
    let assignmentsCreated = 0;

    const categoryIdBySlug = new Map<string, number>();

    if (input.target === "carrier_categories") {
      const existing = await tx.select().from(carrierCategories);
      for (const c of existing) categoryIdBySlug.set(c.slug, c.id);

      for (const row of validRows) {
        const slug = slugifyCategoryName(row.categoryName);
        let categoryId = categoryIdBySlug.get(slug);
        if (!categoryId) {
          const [created] = await tx.insert(carrierCategories).values({
            name: row.categoryName,
            slug,
            description: row.description,
            active: row.active,
            createdBy: actorId,
          }).returning();
          categoryId = created.id;
          categoryIdBySlug.set(slug, categoryId);
          createdCategories++;
        } else {
          await tx.update(carrierCategories).set({
            ...(row.description !== null ? { description: row.description } : {}),
            active: row.active,
            updatedAt: new Date(),
          }).where(eq(carrierCategories.id, categoryId));
          updatedCategories++;
        }

        if (typeof row.matchedMemberId === "number") {
          const inserted = await tx.insert(carrierCategoryAssignments).values({
            clientId: row.matchedMemberId,
            categoryId,
            assignedBy: actorId,
          }).onConflictDoNothing().returning({ id: carrierCategoryAssignments.id });
          if (inserted.length > 0) assignmentsCreated++;
        }
      }
    } else if (input.target === "broker_categories") {
      const existing = await tx.select().from(brokerCategories);
      for (const c of existing) categoryIdBySlug.set(c.slug, c.id);

      for (const row of validRows) {
        const slug = slugifyCategoryName(row.categoryName);
        let categoryId = categoryIdBySlug.get(slug);
        if (!categoryId) {
          const [created] = await tx.insert(brokerCategories).values({
            name: row.categoryName,
            slug,
            description: row.description,
            active: row.active,
            createdBy: actorId,
          }).returning();
          categoryId = created.id;
          categoryIdBySlug.set(slug, categoryId);
          createdCategories++;
        } else {
          await tx.update(brokerCategories).set({
            ...(row.description !== null ? { description: row.description } : {}),
            active: row.active,
            updatedAt: new Date(),
          }).where(eq(brokerCategories.id, categoryId));
          updatedCategories++;
        }

        if (typeof row.matchedMemberId === "number") {
          const inserted = await tx.insert(brokerCategoryAssignments).values({
            brokerId: row.matchedMemberId,
            categoryId,
            assignedBy: actorId,
          }).onConflictDoNothing().returning({ id: brokerCategoryAssignments.id });
          if (inserted.length > 0) assignmentsCreated++;
        }
      }
    } else {
      const existing = await tx.select().from(agentCategories);
      for (const c of existing) categoryIdBySlug.set(c.slug, c.id);

      for (const row of validRows) {
        const slug = slugifyCategoryName(row.categoryName);
        let categoryId = categoryIdBySlug.get(slug);
        if (!categoryId) {
          const [created] = await tx.insert(agentCategories).values({
            name: row.categoryName,
            slug,
            description: row.description,
            active: row.active,
            createdBy: actorId,
          }).returning();
          categoryId = created.id;
          categoryIdBySlug.set(slug, categoryId);
          createdCategories++;
        } else {
          await tx.update(agentCategories).set({
            ...(row.description !== null ? { description: row.description } : {}),
            active: row.active,
            updatedAt: new Date(),
          }).where(eq(agentCategories.id, categoryId));
          updatedCategories++;
        }

        if (typeof row.matchedMemberId === "string") {
          const inserted = await tx.insert(agentCategoryAssignments).values({
            userId: row.matchedMemberId,
            categoryId,
            assignedBy: actorId,
          }).onConflictDoNothing().returning({ id: agentCategoryAssignments.id });
          if (inserted.length > 0) assignmentsCreated++;
        }
      }
    }

    const result = {
      target: input.target,
      processedRows: validRows.length,
      skippedRows: preview.rows.length - validRows.length,
      createdCategories,
      updatedCategories,
      assignmentsCreated,
    };

    await recordRuleAudit({
      entityType: "csv_import",
      entityId: input.target,
      action: "imported",
      actorId,
      summary: `Imported ${input.target.replace("_", " ")} CSV: ${createdCategories} created, ${updatedCategories} updated, ${assignmentsCreated} assignments`,
      afterJson: result,
    }, tx);

    return result;
  });
}

// ─── Category-Based Rule Resolution & Deduplication ──────────────────────────

export interface ResolvedRuleRequirement {
  rule: DocumentRule;
  canonicalType: string;
  matchedRuleIds: number[];
  matchedCategoryNames: string[];
  isGlobal: boolean;
  allEligibleAgents: boolean;
  responsibleAgentCategories: Array<{ id: number; name: string }>;
  responsibleAgents: Array<{ id: string; name: string; role: string }>;
}

export interface CarrierRuleResolution {
  carrierCategories: Array<{ id: number; name: string; slug: string }>;
  requirements: ResolvedRuleRequirement[];
  allEligibleAgents: boolean;
  responsibleAgentCategories: Array<{ id: number; name: string }>;
  responsibleAgents: Array<{ id: string; name: string; role: string }>;
}

/**
 * Resolves all active rules applicable to a carrier, deduplicating overlapping
 * requirements by canonical document type (strictest required + earliest stage wins)
 * and computing responsible agent categories / individual agents without granting
 * any permissions or overriding funding authorization.
 */
export async function resolveRulesForCarrier(
  clientId: number | null | undefined,
  executor: SelectExecutor = db,
): Promise<CarrierRuleResolution> {
  const [
    carrierRow,
    explicitAssignments,
    allCarrierCats,
    activeRules,
    ruleCarrierLinks,
    ruleAgentCatLinks,
    ruleAgentLinks,
    allAgentCats,
    agentCatMembers,
    activeStaff,
  ] = await Promise.all([
    clientId
      ? executor.select({ id: clients.id, cargoType: clients.cargoType }).from(clients).where(eq(clients.id, clientId)).limit(1)
      : Promise.resolve([]),
    clientId
      ? executor.select({ categoryId: carrierCategoryAssignments.categoryId }).from(carrierCategoryAssignments).where(eq(carrierCategoryAssignments.clientId, clientId))
      : Promise.resolve([]),
    executor.select().from(carrierCategories).where(eq(carrierCategories.active, true)),
    executor.select().from(documentRules).where(eq(documentRules.active, true)).orderBy(asc(documentRules.sortOrder), asc(documentRules.id)),
    executor.select().from(documentRuleCarrierCategories),
    executor.select().from(documentRuleAgentCategories),
    executor.select().from(documentRuleAgents),
    executor.select().from(agentCategories).where(eq(agentCategories.active, true)),
    executor.select().from(agentCategoryAssignments),
    executor.select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
    }).from(users).where(eq(users.status, "active")),
  ]);

  const activeCarrierCatMap = new Map(allCarrierCats.map(c => [c.id, c]));
  const carrierCatIds = new Set<number>();
  for (const a of explicitAssignments) {
    if (activeCarrierCatMap.has(a.categoryId)) carrierCatIds.add(a.categoryId);
  }
  const cargoType = carrierRow[0]?.cargoType;
  if (cargoType) {
    const cargoCat = allCarrierCats.find(c => c.cargoType === cargoType);
    if (cargoCat) carrierCatIds.add(cargoCat.id);
  }

  const matchedCarrierCats = Array.from(carrierCatIds)
    .map(id => activeCarrierCatMap.get(id)!)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Build lookup maps for rules
  const carrierCatsByRule = new Map<number, number[]>();
  for (const l of ruleCarrierLinks) {
    const arr = carrierCatsByRule.get(l.ruleId) ?? [];
    arr.push(l.categoryId);
    carrierCatsByRule.set(l.ruleId, arr);
  }

  const agentCatsByRule = new Map<number, number[]>();
  for (const l of ruleAgentCatLinks) {
    const arr = agentCatsByRule.get(l.ruleId) ?? [];
    arr.push(l.categoryId);
    agentCatsByRule.set(l.ruleId, arr);
  }

  const agentsByRule = new Map<number, string[]>();
  for (const l of ruleAgentLinks) {
    const arr = agentsByRule.get(l.ruleId) ?? [];
    arr.push(l.userId);
    agentsByRule.set(l.ruleId, arr);
  }

  const activeAgentCatMap = new Map(allAgentCats.map(c => [c.id, c]));
  const activeStaffMap = new Map(activeStaff.map(u => [u.id, u]));
  const staffIdsByAgentCat = new Map<number, string[]>();
  for (const m of agentCatMembers) {
    if (!activeStaffMap.has(m.userId)) continue;
    const arr = staffIdsByAgentCat.get(m.categoryId) ?? [];
    arr.push(m.userId);
    staffIdsByAgentCat.set(m.categoryId, arr);
  }

  // Filter rules applicable to this carrier and deduplicate by canonical document type
  const deduped = new Map<string, ResolvedRuleRequirement>();

  const overallAgentCats = new Map<number, { id: number; name: string }>();
  const overallAgents = new Map<string, { id: string; name: string; role: string }>();
  let anySpecificAgentRestriction = false;

  for (const rule of activeRules) {
    const ruleCatIds = carrierCatsByRule.get(rule.id) ?? [];
    const matchingCatNames: string[] = [];

    if (!rule.allCarrierCategories) {
      for (const cid of ruleCatIds) {
        if (carrierCatIds.has(cid)) {
          const cat = activeCarrierCatMap.get(cid);
          if (cat) matchingCatNames.push(cat.name);
        }
      }
      if (matchingCatNames.length === 0) continue; // Rule does not apply to this carrier
    }

    // Resolve rule-level responsible agents / agent categories
    const ruleAgentCatObjs: Array<{ id: number; name: string }> = [];
    const ruleAgentObjs = new Map<string, { id: string; name: string; role: string }>();

    if (!rule.allEligibleAgents) {
      anySpecificAgentRestriction = true;
      for (const acId of (agentCatsByRule.get(rule.id) ?? [])) {
        const ac = activeAgentCatMap.get(acId);
        if (ac) {
          ruleAgentCatObjs.push({ id: ac.id, name: ac.name });
          overallAgentCats.set(ac.id, { id: ac.id, name: ac.name });
          for (const uid of (staffIdsByAgentCat.get(ac.id) ?? [])) {
            const st = activeStaffMap.get(uid);
            if (st) {
              const summary = { id: st.id, name: formatStaffName(st), role: st.role };
              ruleAgentObjs.set(st.id, summary);
              overallAgents.set(st.id, summary);
            }
          }
        }
      }
      for (const uid of (agentsByRule.get(rule.id) ?? [])) {
        const st = activeStaffMap.get(uid);
        if (st) {
          const summary = { id: st.id, name: formatStaffName(st), role: st.role };
          ruleAgentObjs.set(st.id, summary);
          overallAgents.set(st.id, summary);
        }
      }
    }

    const canonical = checklistType(rule.documentType);
    const existing = deduped.get(canonical);

    if (!existing) {
      deduped.set(canonical, {
        rule: { ...rule },
        canonicalType: canonical,
        matchedRuleIds: [rule.id],
        matchedCategoryNames: matchingCatNames,
        isGlobal: rule.allCarrierCategories,
        allEligibleAgents: rule.allEligibleAgents,
        responsibleAgentCategories: ruleAgentCatObjs,
        responsibleAgents: Array.from(ruleAgentObjs.values()),
      });
    } else {
      // Deduplicate overlapping category rules: strictest required + earliest stage wins
      existing.matchedRuleIds.push(rule.id);
      for (const cn of matchingCatNames) {
        if (!existing.matchedCategoryNames.includes(cn)) existing.matchedCategoryNames.push(cn);
      }
      if (rule.allCarrierCategories) existing.isGlobal = true;

      const mergedRequired = existing.rule.required || rule.required;
      let mergedStage = existing.rule.requiredForStage;
      if (rule.required && rule.requiredForStage === "start_review") {
        mergedStage = "start_review";
      } else if (!existing.rule.required && rule.required) {
        mergedStage = rule.requiredForStage;
      }

      existing.rule = {
        ...existing.rule,
        required: mergedRequired,
        requiredForStage: mergedStage,
        sortOrder: Math.min(existing.rule.sortOrder ?? 0, rule.sortOrder ?? 0),
      };

      if (!rule.allEligibleAgents) {
        existing.allEligibleAgents = false;
        const catMap = new Map(existing.responsibleAgentCategories.map(c => [c.id, c]));
        for (const ac of ruleAgentCatObjs) catMap.set(ac.id, ac);
        existing.responsibleAgentCategories = Array.from(catMap.values());

        const agMap = new Map(existing.responsibleAgents.map(a => [a.id, a]));
        for (const a of ruleAgentObjs.values()) agMap.set(a.id, a);
        existing.responsibleAgents = Array.from(agMap.values());
      }
    }
  }

  const requirements = Array.from(deduped.values()).sort(
    (a, b) => (a.rule.sortOrder ?? 0) - (b.rule.sortOrder ?? 0) || a.rule.id - b.rule.id,
  );

  return {
    carrierCategories: matchedCarrierCats.map(c => ({ id: c.id, name: c.name, slug: c.slug })),
    requirements,
    allEligibleAgents: !anySpecificAgentRestriction,
    responsibleAgentCategories: Array.from(overallAgentCats.values()),
    responsibleAgents: Array.from(overallAgents.values()),
  };
}

export { SUPPORTED_DOCUMENT_TYPES };
