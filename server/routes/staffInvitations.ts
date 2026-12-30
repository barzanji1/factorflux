import { Router, type Express, type RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { accessCors, accessOrigin, retireBrowserIdentity } from "../services/accessSession";
import { AccessError } from "../services/externalAccess";
import { staffAccess } from "../services/staffAccess";

const wrap = (work: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  try { await work(req, res); }
  catch (error: any) {
    const status = error instanceof z.ZodError ? 400 : error instanceof AccessError ? error.status : 503;
    res.status(status).json({ message: status === 400 ? "Check the password requirements."
      : error instanceof AccessError ? error.message : "The request could not be completed. Please try again." });
  }
};

/** Public redemption only. Customer activation and its pause are separate and unaffected. */
export function registerStaffInvitationRoutes(app: Express, service = staffAccess) {
  const router = Router();
  router.use(accessCors, (_req, res, next) => { res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next(); });
  router.use(rateLimit({ windowMs: 15 * 60000, limit: 20, standardHeaders: true, legacyHeaders: false }));
  router.post("/", accessOrigin, wrap(async (req, res) => res.json(await service.inspect(String(req.body?.token ?? "")))));
  router.post("/accept", accessOrigin, wrap(async (req, res) => {
    const value = z.object({ token: z.string(), password: z.string() }).strict().parse(req.body);
    const result = await service.accept(value.token, value.password);
    // Setting a password is not a sign-in; drop whoever was signed in here.
    await retireBrowserIdentity(req, res);
    res.status(201).json(result);
  }));
  app.use("/api/auth/staff-invitation", router);
}
