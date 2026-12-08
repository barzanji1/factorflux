import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { OPERATIONAL_ACCESS_POINTS } from "../../shared/operational-rules";
import { storage } from "../storage";
import { resolveStaffPermissions } from "../services/staff-permissions";
import {
  createOperationalRule,
  deleteOperationalRule,
  getEffectiveOperationalAccessForUser,
  getOperationalRuleGrantedPermissions,
  invalidateOperationalRulesCache,
  listAgentAssignmentOverviews,
  listEnrichedOperationalRules,
  updateOperationalRule,
} from "../services/operationalRules";
import {
  SUPPORTED_DOCUMENT_TYPES,
  applyCategoryCsvImport,
  createAgentCategory,
  createBrokerCategory,
  createCarrierCategory,
  createEnrichedDocumentRule,
  deleteDocumentRuleWithAudit,
  listAgentCategories,
  listAssignableAgents,
  listAssignableBrokers,
  listAssignableCarriers,
  listBrokerCategories,
  listCarrierCategories,
  listEnrichedDocumentRules,
  listRuleAuditLogs,
  previewCategoryCsvImport,
  setAgentCategoryMembers,
  setBrokerCategoryMembers,
  setCarrierCategoryMembers,
  updateAgentCategory,
  updateBrokerCategory,
  updateCarrierCategory,
  updateEnrichedDocumentRule,
} from "../services/rulesEngine";

function handleRouteError(res: any, err: any, fallback: string) {
  if (err instanceof z.ZodError) {
    return res.status(400).json({ message: err.errors[0]?.message || "Invalid input", errors: err.errors });
  }
  if (typeof err?.status === "number") {
    return res.status(err.status).json({ message: err.message });
  }
  if (err?.code === "23505") {
    return res.status(409).json({ message: "A record with this identifier already exists" });
  }
  console.error(fallback, err);
  return res.status(500).json({ message: fallback });
}

function requireManagerOrAdmin(req: any, res: any): boolean {
  if (req.user?.role !== "manager" && req.user?.role !== "admin") {
    res.status(403).json({ message: "Manager or admin required" });
    return false;
  }
  return true;
}

export function registerRulesEngineRoutes(app: Express, requireAuth: RequestHandler) {
  // ─── Document Rules (enriched with categories & agent assignments) ─────────
  app.get("/api/document-rules", requireAuth, async (_req, res) => {
    try {
      res.json(await listEnrichedDocumentRules());
    } catch (err) {
      handleRouteError(res, err, "Failed to fetch document rules");
    }
  });

  app.post("/api/document-rules", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      const rule = await createEnrichedDocumentRule(req.body, req.user.id);
      res.status(201).json(rule);
    } catch (err) {
      handleRouteError(res, err, "Failed to create document rule");
    }
  });

  app.put("/api/document-rules/:id", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid rule ID" });
    try {
      const rule = await updateEnrichedDocumentRule(id, req.body, req.user.id);
      res.json(rule);
    } catch (err) {
      handleRouteError(res, err, "Failed to update document rule");
    }
  });

  app.delete("/api/document-rules/:id", requireAuth, async (req: any, res) => {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ message: "Admin required" });
    }
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid rule ID" });
    try {
      await deleteDocumentRuleWithAudit(id, req.user.id);
      res.json({ success: true });
    } catch (err) {
      handleRouteError(res, err, "Failed to delete document rule");
    }
  });

  // ─── Supported Document Types ─────────────────────────────────────────────
  app.get("/api/rules/supported-document-types", requireAuth, (_req, res) => {
    res.json(SUPPORTED_DOCUMENT_TYPES);
  });

  // ─── Carrier Categories ───────────────────────────────────────────────────
  app.get("/api/rules/carrier-categories", requireAuth, async (_req, res) => {
    try {
      res.json(await listCarrierCategories());
    } catch (err) {
      handleRouteError(res, err, "Failed to load carrier categories");
    }
  });

  app.post("/api/rules/carrier-categories", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      res.status(201).json(await createCarrierCategory(req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to create carrier category");
    }
  });

  app.put("/api/rules/carrier-categories/:id", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid carrier category ID" });
    try {
      res.json(await updateCarrierCategory(id, req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to update carrier category");
    }
  });

  app.put("/api/rules/carrier-categories/:id/members", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid carrier category ID" });
    try {
      const schema = z.object({ clientIds: z.array(z.number().int().positive()) });
      const { clientIds } = schema.parse(req.body);
      res.json(await setCarrierCategoryMembers(id, clientIds, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to update carrier category assignments");
    }
  });

  // ─── Agent Categories ─────────────────────────────────────────────────────
  app.get("/api/rules/agent-categories", requireAuth, async (_req, res) => {
    try {
      res.json(await listAgentCategories());
    } catch (err) {
      handleRouteError(res, err, "Failed to load agent categories");
    }
  });

  app.post("/api/rules/agent-categories", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      res.status(201).json(await createAgentCategory(req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to create agent category");
    }
  });

  app.put("/api/rules/agent-categories/:id", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid agent category ID" });
    try {
      const updated = await updateAgentCategory(id, req.body, req.user.id);
      invalidateOperationalRulesCache();
      res.json(updated);
    } catch (err) {
      handleRouteError(res, err, "Failed to update agent category");
    }
  });

  app.put("/api/rules/agent-categories/:id/members", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid agent category ID" });
    try {
      const schema = z.object({ userIds: z.array(z.string().trim().min(1)) });
      const { userIds } = schema.parse(req.body);
      const updated = await setAgentCategoryMembers(id, userIds, req.user.id);
      invalidateOperationalRulesCache();
      res.json(updated);
    } catch (err) {
      handleRouteError(res, err, "Failed to update agent category assignments");
    }
  });

  // ─── Broker Categories ────────────────────────────────────────────────────
  app.get("/api/rules/broker-categories", requireAuth, async (_req, res) => {
    try {
      res.json(await listBrokerCategories());
    } catch (err) {
      handleRouteError(res, err, "Failed to load broker categories");
    }
  });

  app.post("/api/rules/broker-categories", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      res.status(201).json(await createBrokerCategory(req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to create broker category");
    }
  });

  app.put("/api/rules/broker-categories/:id", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid broker category ID" });
    try {
      res.json(await updateBrokerCategory(id, req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to update broker category");
    }
  });

  app.put("/api/rules/broker-categories/:id/members", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid broker category ID" });
    try {
      const schema = z.object({ brokerIds: z.array(z.number().int().positive()) });
      const { brokerIds } = schema.parse(req.body);
      res.json(await setBrokerCategoryMembers(id, brokerIds, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to update broker category assignments");
    }
  });

  app.get("/api/rules/assignable-brokers", requireAuth, async (_req, res) => {
    try {
      res.json(await listAssignableBrokers());
    } catch (err) {
      handleRouteError(res, err, "Failed to load assignable brokers");
    }
  });

  // ─── Operational Rules & Agent Access Engine ──────────────────────────────
  app.get("/api/rules/access-points", requireAuth, (_req, res) => {
    res.json(OPERATIONAL_ACCESS_POINTS);
  });

  app.get("/api/rules/operational", requireAuth, async (_req, res) => {
    try {
      res.json(await listEnrichedOperationalRules());
    } catch (err) {
      handleRouteError(res, err, "Failed to load operational rules");
    }
  });

  app.post("/api/rules/operational", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      const base = await resolveStaffPermissions(req.user, id => storage.getUserPermissions(id));
      const grants = await getOperationalRuleGrantedPermissions(req.user.id, req.user.role);
      const effectivePermissions = Array.from(new Set([...base, ...grants]));
      const created = await createOperationalRule(req.body, {
        id: req.user.id,
        role: req.user.role,
        effectivePermissions,
      });
      res.status(201).json(created);
    } catch (err) {
      handleRouteError(res, err, "Failed to create operational rule");
    }
  });

  app.put("/api/rules/operational/:id", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid operational rule ID" });
    try {
      const base = await resolveStaffPermissions(req.user, id => storage.getUserPermissions(id));
      const grants = await getOperationalRuleGrantedPermissions(req.user.id, req.user.role);
      const effectivePermissions = Array.from(new Set([...base, ...grants]));
      const updated = await updateOperationalRule(id, req.body, {
        id: req.user.id,
        role: req.user.role,
        effectivePermissions,
      });
      res.json(updated);
    } catch (err) {
      handleRouteError(res, err, "Failed to update operational rule");
    }
  });

  app.delete("/api/rules/operational/:id", requireAuth, async (req: any, res) => {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ message: "Admin required" });
    }
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: "Invalid operational rule ID" });
    try {
      await deleteOperationalRule(id, req.user.id);
      res.json({ success: true });
    } catch (err) {
      handleRouteError(res, err, "Failed to delete operational rule");
    }
  });

  app.get("/api/rules/agent-assignments", requireAuth, async (_req, res) => {
    try {
      res.json(await listAgentAssignmentOverviews());
    } catch (err) {
      handleRouteError(res, err, "Failed to load agent assignments");
    }
  });

  app.get("/api/rules/agent-assignments/:userId/effective", requireAuth, async (req: any, res) => {
    if (req.user?.role !== "admin" && req.user?.role !== "manager" && req.user?.id !== req.params.userId) {
      return res.status(403).json({ message: "Manager or admin required to inspect another agent's permissions" });
    }
    try {
      res.json(await getEffectiveOperationalAccessForUser(req.params.userId));
    } catch (err) {
      handleRouteError(res, err, "Failed to preview effective permissions");
    }
  });

  // ─── Assignable Agents & Carriers ─────────────────────────────────────────
  app.get("/api/rules/assignable-agents", requireAuth, async (_req, res) => {
    try {
      res.json(await listAssignableAgents());
    } catch (err) {
      handleRouteError(res, err, "Failed to load assignable agents");
    }
  });

  app.get("/api/rules/assignable-carriers", requireAuth, async (_req, res) => {
    try {
      res.json(await listAssignableCarriers());
    } catch (err) {
      handleRouteError(res, err, "Failed to load assignable carriers");
    }
  });

  // ─── Validated CSV Import (Preview + Apply) ───────────────────────────────
  app.post("/api/rules/csv-import/preview", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      res.json(await previewCategoryCsvImport(req.body));
    } catch (err) {
      handleRouteError(res, err, "Failed to preview CSV import");
    }
  });

  app.post("/api/rules/csv-import/apply", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      res.json(await applyCategoryCsvImport(req.body, req.user.id));
    } catch (err) {
      handleRouteError(res, err, "Failed to apply CSV import");
    }
  });

  // ─── Audit History ────────────────────────────────────────────────────────
  app.get("/api/rules/audit-logs", requireAuth, async (req: any, res) => {
    if (!requireManagerOrAdmin(req, res)) return;
    try {
      const limit = Number(req.query.limit) || 50;
      res.json(await listRuleAuditLogs(limit));
    } catch (err) {
      handleRouteError(res, err, "Failed to load rule audit history");
    }
  });
}
