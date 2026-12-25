import { Router, type Express, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { storage } from "../storage";
import { ROLE_DEFAULT_PERMISSIONS } from "../../shared/schema";
import { accessCors, accessOrigin } from "../services/accessSession";
import { AccessError, accessEmail, accessRole, type AccessRole } from "../services/externalAccess";
import { createAccessApplications } from "../services/accessApplications";

const idValue = z.coerce.number().int().positive().max(2147483647);
const wrap = (work: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  try { await work(req, res); }
  catch (error: any) {
    // Never echo or log submitted application data.
    if (error instanceof z.ZodError) return void res.status(400).json({ message: error.issues[0]?.message || "Check the form fields.", field: error.issues[0]?.path[0] });
    const status = error instanceof AccessError ? error.status : 503;
    if (status === 503 && !(error instanceof AccessError)) console.error("[access-applications]", error?.code ?? error?.name);
    res.status(status).json({ message: error instanceof AccessError ? error.message : "The request could not be completed. Please try again." });
  }
};

/** Admins review both kinds; managers only the company types they manage. */
async function reviewerRoles(user: { id: string; role: string }): Promise<AccessRole[]> {
  if (user.role === "admin") return ["carrier", "broker"];
  if (user.role !== "manager") return [];
  const saved = await storage.getUserPermissions(user.id);
  const permissions: readonly string[] = saved.length ? saved : ROLE_DEFAULT_PERMISSIONS.manager ?? [];
  return (["carrier", "broker"] as const).filter(role => permissions.includes(`${role}s`));
}

export function registerAccessApplicationRoutes(app: Express, authenticate: RequestHandler, service = createAccessApplications()) {
  const noStore: RequestHandler = (_req, res, next) => { res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next(); };
  const submitLimit = rateLimit({ windowMs: 60 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false,
    message: { message: "Too many applications from this connection. Try again later." } });
  const statusLimit = rateLimit({ windowMs: 15 * 60000, limit: 20, standardHeaders: true, legacyHeaders: false,
    message: { message: "Too many status checks. Try again later." } });

  app.use("/api/auth/apply", accessCors, noStore);
  app.post("/api/auth/apply", accessOrigin, submitLimit, wrap(async (req, res) => res.status(202).json(await service.submit(req.body))));
  app.post("/api/auth/apply/status", accessOrigin, statusLimit, wrap(async (req, res) => {
    const value = z.object({ reference: z.string().trim().regex(/^[A-Za-z0-9_-]{24}$/, "Enter the reference exactly as shown."), email: accessEmail }).strict().parse(req.body);
    res.json(await service.status(value.reference, value.email));
  }));

  const staff = Router();
  staff.use(authenticate, noStore, async (req: any, res, next) => {
    try {
      req.reviewerRoles = await reviewerRoles(req.user);
      if (!req.reviewerRoles.length) return void res.status(403).json({ message: "Only administrators and company managers can review applications." });
      next();
    } catch { res.status(503).json({ message: "Unable to verify permissions." }); }
  });
  staff.get("/", wrap(async (req, res) => {
    const query = z.object({
      status: z.enum(["pending", "approved", "declined"]).default("pending"),
      role: accessRole.optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1),
    }).parse(req.query);
    const roles = req.reviewerRoles.filter((role: AccessRole) => !query.role || role === query.role);
    res.json(await service.list(roles, query.status, query.page));
  }));
  staff.get("/:id", wrap(async (req, res) => res.json(await service.detail(idValue.parse(req.params.id), req.reviewerRoles))));
  staff.post("/:id/approve", accessOrigin, wrap(async (req, res) =>
    res.json(await service.approve(idValue.parse(req.params.id), req.body, req.user.id, req.reviewerRoles))));
  staff.post("/:id/decline", accessOrigin, wrap(async (req, res) => {
    const { note } = z.object({ note: z.string().trim().max(1000).default("") }).strict().parse(req.body ?? {});
    res.json(await service.decline(idValue.parse(req.params.id), note, req.user.id, req.reviewerRoles));
  }));
  app.use("/api/access/applications", staff);
}
