import type { Express, RequestHandler } from "express";
import { createHealthHandler, createLivenessHandler, createReadinessHandler } from "../services/health";
import { BackupInProgressError, runDatabaseBackup } from "../services/databaseBackup";

export function registerHealthRoute(
  app: Express,
  health = createHealthHandler(),
  liveness = createLivenessHandler(),
  readiness = createReadinessHandler(),
) {
  app.get("/health/live", liveness);
  app.get("/health/ready", readiness);
  app.get("/api/health", health);
}

export function registerBackupRoute(
  app: Express,
  requireAuth: RequestHandler,
  backup: () => ReturnType<typeof runDatabaseBackup> = () =>
    runDatabaseBackup({ target: process.env.NODE_ENV === "production" ? "production" : "development" }),
) {
  app.post("/api/admin/backup", requireAuth, async (req, res) => {
    // DB exports require the actual admin role, not a delegated module toggle.
    const user = (req as typeof req & { user?: { role: string } }).user;
    if (user?.role !== "admin") return res.status(403).json({ message: "Admin access required" });
    try {
      return res.status(201).json({ status: "completed", ...await backup() });
    } catch (error) {
      return res.status(error instanceof BackupInProgressError ? 409 : 500).json({
        message: error instanceof BackupInProgressError ? error.message : "Database backup failed; alert attempted",
      });
    }
  });
}
