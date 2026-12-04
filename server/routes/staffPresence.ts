import type { Express, RequestHandler } from "express";
import { authenticateCurrentUserReadOnly } from "../middleware/requirePermission";
import { createStaffPresenceService } from "../services/staffPresence";
import { STAFF_PRESENCE_ROLES } from "@shared/staff-presence";

export function registerStaffPresenceRoutes(
  app: Express,
  service = createStaffPresenceService(),
  authenticate: RequestHandler = authenticateCurrentUserReadOnly,
) {
  const staffOnly: RequestHandler = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const role = (req as any).user?.role;
    if (!(STAFF_PRESENCE_ROLES as readonly string[]).includes(role)) {
      return res.status(403).json({ message: "Staff access required" });
    }
    next();
  };
  app.get("/api/staff-presence", authenticate, staffOnly, async (_req, res) => {
    try {
      res.json(await service.directory());
    } catch (error) {
      console.error("[presence] directory read failed", error instanceof Error ? error.name : "unknown");
      res.status(503).json({ message: "Staff status is temporarily unavailable" });
    }
  });
  app.post("/api/staff-presence/heartbeat", authenticate, staffOnly, async (req, res) => {
    try {
      if (!await service.heartbeat(req.sessionID, String((req as any).user.id))) {
        return res.status(401).json({ message: "Session expired" });
      }
      res.status(204).end();
    } catch (error) {
      console.error("[presence] heartbeat failed", error instanceof Error ? error.name : "unknown");
      res.status(503).json({ message: "Could not update staff status" });
    }
  });
}
