import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { accentThemeIds, isAccentTheme } from "../../shared/accent-theme";
import { isTrustedAccessOrigin } from "../services/accessSession";

export function registerUserAccentThemeRoutes(app: Express, authenticate: RequestHandler, storage: {
  getUser(id: string): Promise<any>;
  updateUserProfile(id: string, updates: any): Promise<any>;
}) {
  const body = z.object({ accentTheme: z.enum(accentThemeIds) }).strict();
  app.get("/api/user/accent-theme", authenticate, async (req: any, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const user = await storage.getUser(req.user.id);
      if (!user || !["admin", "manager", "employee"].includes(user.role)) return void res.sendStatus(403);
      if (!isAccentTheme(user.accentTheme)) return void res.status(503).json({ message: "The saved accent theme could not be verified." });
      res.json({ userId: user.id, accentTheme: user.accentTheme });
    } catch { res.status(503).json({ message: "Theme preferences are temporarily unavailable." }); }
  });
  app.patch("/api/user/accent-theme", authenticate, async (req: any, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      if (!isTrustedAccessOrigin(req)) return void res.status(403).json({ message: "Cross-site preference changes are not allowed." });
      if (req.get("X-FactorFlux-Preference-User") !== req.user.id) return void res.status(409).json({ message: "Your session changed. Refresh before changing themes." });
      const input = body.parse(req.body);
      const user = await storage.getUser(req.user.id);
      if (!user || !["admin", "manager", "employee"].includes(user.role)) return void res.sendStatus(403);
      const saved = await storage.updateUserProfile(user.id, input);
      res.json({ userId: saved.id, accentTheme: saved.accentTheme });
    } catch (error) {
      res.status(error instanceof z.ZodError ? 400 : 503).json({ message: error instanceof z.ZodError ? "Choose one of the four supported accent themes." : "Your theme could not be saved. Please retry." });
    }
  });
}
