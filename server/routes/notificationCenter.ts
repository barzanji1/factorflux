import { Router, type Express, type RequestHandler } from "express";
import { z } from "zod";
import { currentExternal, accessOrigin, accessCors } from "../services/accessSession";
import { authenticateCurrentUser } from "../middleware/requirePermission";
import { pool } from "../db";
import {
  type NotificationPrincipal, principalKey, sessionBinding, notificationRuntime, notificationPreference,
  webPushConfig, unifiedDeviceStatus, registerUnifiedDevice, unregisterUnifiedDevice, unifiedInbox, updateUnifiedRead,
} from "../services/unifiedNotifications";

export function notificationCenterRouter(principal: (req: any) => Promise<NotificationPrincipal>) {
  const router = Router();
  router.use((req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!["GET", "HEAD"].includes(req.method)) return accessOrigin(req, res, next);
    next();
  });
  const run = (fn: (p: NotificationPrincipal, req: any) => Promise<unknown>): RequestHandler => async (req, res) => {
    try { res.json(await fn(await principal(req), req)); }
    catch (error: any) {
      res.status(error instanceof z.ZodError ? 400 : [400, 401, 403, 404, 409, 503].includes(error?.status) ? error.status : 503)
        .json({ message: error instanceof z.ZodError ? "Invalid notification request." : error?.status ? error.message : "Notifications are temporarily unavailable." });
    }
  };
  router.get("/config", run(async (p, req) => {
    const runtime = notificationRuntime();
    return { principal: principalKey(p), registrationKey: p.binding, configured: runtime.enabled, environment: runtime.environment, csrfToken: req.notificationCsrf,
      deliveryEnabled: runtime.live, web: runtime.enabled ? webPushConfig(runtime.project) : null };
  }));
  router.get("/device", run((p, req) => unifiedDeviceStatus(p, req.query.installationId)));
  router.get("/inbox", run((p, req) => unifiedInbox(p, req.query.page ?? 1)));
  router.post("/read-all", run(p => updateUnifiedRead(p, null)));
  router.post("/:id/read", run((p, req) => updateUnifiedRead(p, z.coerce.number().int().positive().parse(req.params.id))));
  router.post("/:id/acknowledge", run((p, req) => updateUnifiedRead(p, z.coerce.number().int().positive().parse(req.params.id), true)));
  router.get("/preferences", run(p => notificationPreference(p)));
  router.post("/preferences", run((p, req) => {
    const change = z.object({ pushEnabled: z.boolean(), principal: z.string().optional() }).strict().parse(req.body);
    if (change.principal !== undefined && change.principal !== principalKey(p)) {
      throw Object.assign(new Error("Account changed. Refresh and retry."), { status: 409 });
    }
    return notificationPreference(p, change.pushEnabled);
  }));
  router.post("/device", run((p, req) => registerUnifiedDevice(p, req.body)));
  router.delete("/device", run((p, req) => unregisterUnifiedDevice(p, req.body)));
  return router;
}
export function registerNotificationCenter(app: Express) {
  const router = Router();
  router.use(accessCors);
  router.use((req: any, res, next) => {
    if (req.session?.externalUser) return next();
    return authenticateCurrentUser(req, res, next);
  });
  router.use(notificationCenterRouter(async req => {
    const external = req.session?.externalUser;
    if (external) {
      const user = await currentExternal(req);
      return { role: user.role, id: String(user.id), companyId: user.companyId, version: user.auth_version, binding: sessionBinding(req.sessionID) };
    }
    const user = (await pool.query("SELECT id FROM users WHERE id=$1 AND status='active'", [req.user.id])).rows[0];
    if (!user) throw Object.assign(new Error("Active staff access required."), { status: 403 });
    return { role: "staff", id: user.id, version: 0, binding: sessionBinding(req.sessionID) };
  }));
  app.use("/api/notification-center", router);
}
