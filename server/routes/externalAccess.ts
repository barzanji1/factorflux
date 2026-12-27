import { activationPause } from "../../shared/invitation-maintenance";
import { Router, type Express, type RequestHandler } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { pool } from "../db";
import { storage } from "../storage";
import { ROLE_DEFAULT_PERMISSIONS } from "../../shared/schema";
import { accessOrigin, accessCors, retireBrowserIdentity } from "../services/accessSession";
import { AccessError, accessRole, accessEmail, accessToken, externalAccess, invitationSelect, safeInvitation, companyFor, deactivateExternal, reactivateExternal, type AccessRole } from "../services/externalAccess";

const idValue = z.coerce.number().int().positive().max(2147483647);
const pageValue = z.coerce.number().int().min(1).max(100000).default(1);
const wrap = (work: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  try { await work(req, res); }
  catch (error: any) {
    const status = error instanceof z.ZodError ? 400 : error instanceof AccessError ? error.status : error?.code === "23505" ? 409 : 503;
    res.status(status).json({
      message: status === 400 ? "Check the form fields and password requirements."
        : error instanceof AccessError ? error.message : status === 409 ? "An account or invitation already exists." : "Customer access setup is unavailable. Please contact your administrator.",
      ...(error instanceof AccessError && error.details ? error.details : {}),
    });
  }
};
// Reopening the verified web flow does not enable bundled Capacitor origins.
// This is a rollout control, not an identity check. Redemption still requires
// a valid invitation and the normal authorization and origin checks.
export function activationPaused(mode = process.env.NODE_ENV, policy = process.env.PORTAL_INVITATION_ACTIVATION,
  origin?: string, host?: string) {
  if (policy === undefined) return mode !== "test" && mode !== "development";
  // "controlled-test" keeps the same web-only rule and adds a company list in the service.
  if ((policy !== "verified-web" && policy !== "controlled-test") || !origin || !host) return true;
  try {
    const url = new URL(origin);
    return url.protocol !== "https:" || url.hostname === "localhost" || url.origin !== origin || url.host !== host;
  } catch { return true; }
}
const checkActivation: RequestHandler = (req, res, next) => {
  if (!activationPaused(process.env.NODE_ENV, process.env.PORTAL_INVITATION_ACTIVATION,
    req.get("origin"), req.get("host"))) return next();
  res.set("Retry-After", "900").status(503).json(activationPause);
};

export function registerExternalAccessRoutes(app: Express, authenticate: RequestHandler) {
  const auth = Router();
  auth.use(accessCors, (_req, res, next) => { res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); next(); });
  const limit = rateLimit({ windowMs: 15 * 60000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const recoveryLimit = rateLimit({ windowMs: 60 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false });
  auth.get("/invitation", checkActivation, limit, wrap(async (req, res) => res.json(await externalAccess.inspect(accessToken.parse(req.query.token)))));
  auth.post("/invitation", accessOrigin, checkActivation, limit, wrap(async (req, res) => res.json(await externalAccess.inspect(accessToken.parse(req.body?.token)))));
  auth.post("/activate", accessOrigin, checkActivation, limit, wrap(async (req, res) => {
    const result = await externalAccess.activate(req.body, async () => {
      await retireBrowserIdentity(req, res);
      // Activation is not a login. Do not persist even the anonymous session
      // created by express-session regeneration on a rolling-cookie server.
      await new Promise<void>((resolve, reject) => req.session.destroy((error: unknown) => error ? reject(error) : resolve()));
      res.clearCookie("connect.sid", { path: "/" });
    });
    res.status(201).json(result);
  }));
  auth.post("/recovery", accessOrigin, recoveryLimit, wrap(async (req, res) => res.json(await externalAccess.recovery(accessEmail.parse(req.body?.email)))));
  auth.post("/reset", accessOrigin, limit, wrap(async (req, res) => res.json(await externalAccess.reset(req.body))));
  app.use("/api/auth", (req, res, next) => /^\/(?:invitation|activate|recovery|reset)\/?$/.test(req.path) ? auth(req, res, next) : next());

  const staff = Router();
  staff.use(authenticate, (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  const managementLimit = rateLimit({ windowMs: 15 * 60000, limit: 60, standardHeaders: true, legacyHeaders: false });
  staff.use(managementLimit);
  async function authorize(req: any, role: AccessRole, companyId: number) {
    const company = await companyFor(role, companyId);
    if (req.user.role === "admin") return company;
    const saved = await storage.getUserPermissions(req.user.id);
    const permissions = saved.length ? saved : ROLE_DEFAULT_PERMISSIONS[req.user.role] ?? [];
    const module = role === "carrier" ? "carriers" : "brokers";
    if (!permissions.includes(module)) throw new AccessError(403, "You do not have permission to manage this company's access.");
    if (req.user.role !== "manager") {
      const row = (await pool.query(`SELECT assigned_processor FROM ${role === "carrier" ? "clients" : "brokers"} WHERE id=$1`, [companyId])).rows[0];
      if (!row || row.assigned_processor !== req.user.id) throw new AccessError(404, "Company not found.");
    }
    return company;
  }
  staff.get("/companies", wrap(async (req, res) => {
    const role = accessRole.parse(req.query.role), page = pageValue.parse(req.query.page);
    const saved = await storage.getUserPermissions(req.user.id);
    const permissions = saved.length ? saved : ROLE_DEFAULT_PERMISSIONS[req.user.role] ?? [];
    if (req.user.role !== "admin" && !permissions.includes(role === "carrier" ? "carriers" : "brokers")) throw new AccessError(403, "Company access required.");
    const search = z.string().max(100).default("").parse(req.query.search).replace(/[\\%_]/g, "\\$&");
    const rows = await pool.query(`SELECT id,name,count(*) OVER()::int AS total FROM ${role === "carrier" ? "clients" : "brokers"}
      WHERE status<>'inactive' AND name ILIKE $1 ESCAPE '\\' AND ($2::boolean OR assigned_processor=$3)
      ORDER BY name,id LIMIT 15 OFFSET $4`, [`%${search}%`, ["admin", "manager"].includes(req.user.role), req.user.id, (page - 1) * 15]);
    res.json({ items: rows.rows.map(({ total, ...row }) => row), total: rows.rows[0]?.total ?? 0, page, pageSize: 15 });
  }));
  staff.get("/invitations", wrap(async (req, res) => {
    const role = accessRole.parse(req.query.role), companyId = idValue.parse(req.query.companyId), page = pageValue.parse(req.query.page);
    await authorize(req, role, companyId);
    const [result, summaryResult] = await Promise.all([
      pool.query(`${invitationSelect} WHERE i.role=$1 AND coalesce(i.carrier_id,i.broker_id)=$2 ORDER BY i.id DESC LIMIT 15 OFFSET $3`, [role, companyId, (page - 1) * 15]),
      pool.query(
        `SELECT count(*)::int AS total,
          count(*) FILTER (WHERE i.revoked_at IS NULL AND i.redeemed_at IS NULL AND i.expires_at>now())::int AS pending,
          count(*) FILTER (WHERE i.revoked_at IS NULL AND i.redeemed_at IS NULL AND i.expires_at<=now())::int AS expired,
          count(*) FILTER (WHERE i.revoked_at IS NOT NULL)::int AS revoked,
          count(*) FILTER (WHERE i.revoked_at IS NULL AND i.redeemed_at IS NOT NULL AND CASE
            WHEN i.role='carrier' THEN (cu.status='active' AND cu.client_email_verified_at IS NOT NULL)
            WHEN i.role='broker' THEN (NOT COALESCE(bu.disabled,false) AND bu.verified_at IS NOT NULL)
            ELSE true END)::int AS active,
          count(*) FILTER (WHERE i.revoked_at IS NULL AND i.redeemed_at IS NOT NULL AND CASE
            WHEN i.role='carrier' AND cu.id IS NOT NULL THEN NOT (cu.status='active' AND cu.client_email_verified_at IS NOT NULL)
            WHEN i.role='broker' AND bu.id IS NOT NULL THEN NOT (NOT COALESCE(bu.disabled,false) AND bu.verified_at IS NOT NULL)
            ELSE false END)::int AS disabled
         FROM external_access_invitations i
         LEFT JOIN carrier_portal_users cu ON cu.id=i.carrier_user_id AND i.role='carrier'
         LEFT JOIN broker_portal_users bu ON bu.id=i.broker_user_id AND i.role='broker'
         WHERE i.role=$1 AND coalesce(i.carrier_id,i.broker_id)=$2`,
        [role, companyId],
      ),
    ]);
    const counts = summaryResult.rows[0] ?? { total: 0, pending: 0, expired: 0, revoked: 0, active: 0, disabled: 0 };
    res.json({
      items: result.rows.map(safeInvitation),
      total: counts.total,
      summary: { pending: counts.pending, active: counts.active, disabled: counts.disabled, expired: counts.expired, revoked: counts.revoked },
      page,
      pageSize: 15,
    });
  }));
  staff.post("/invitations", accessOrigin, wrap(async (req, res) => {
    const value = z.object({ role: accessRole, companyId: idValue, email: accessEmail }).strict().parse(req.body);
    await authorize(req, value.role, value.companyId);
    res.status(201).json(await externalAccess.issue(value.role, value.companyId, value.email, req.user.id));
  }));
  for (const action of ["resend", "revoke"] as const) staff.post(`/invitations/:id/${action}`, accessOrigin, wrap(async (req, res) =>
    res.json(await externalAccess.change(idValue.parse(req.params.id), action, req.user.id, (role, id) => authorize(req, role, id).then(() => undefined)))));
  staff.get("/accounts", wrap(async (req, res) => {
    const role = accessRole.parse(req.query.role), companyId = idValue.parse(req.query.companyId), page = pageValue.parse(req.query.page);
    await authorize(req, role, companyId);
    const carrier = role === "carrier";
    const enabledExpr = carrier ? "status='active' AND client_email_verified_at IS NOT NULL" : "NOT COALESCE(disabled,false) AND verified_at IS NOT NULL";
    const reactivatableExpr = carrier ? "status='suspended' AND client_email_verified_at IS NOT NULL" : "COALESCE(disabled,false) AND verified_at IS NOT NULL";
    const [result, summaryResult] = await Promise.all([
      pool.query(`SELECT id,email,${carrier ? "client_contact_name" : "contact_name"} AS "displayName",
        company_name AS "companyName",
        (${enabledExpr}) AS enabled,
        (${reactivatableExpr}) AS "canReactivate",
        ${carrier ? "client_email_verified_at" : "verified_at"} AS "activatedAt",
        access_invited_at AS "invitedAt",
        count(*) OVER()::int AS total
        FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE ${carrier ? "carrier_id" : "broker_id"}=$1
        ORDER BY (${enabledExpr}) DESC, id DESC LIMIT 15 OFFSET $2`, [companyId, (page - 1) * 15]),
      pool.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE ${enabledExpr})::int AS active,
        count(*) FILTER (WHERE ${reactivatableExpr})::int AS disabled
        FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE ${carrier ? "carrier_id" : "broker_id"}=$1`, [companyId]),
    ]);
    const counts = summaryResult.rows[0] ?? { total: 0, active: 0, disabled: 0 };
    res.json({
      items: result.rows.map(({ total, ...row }) => ({
        ...row,
        role,
        accessStatus: row.enabled ? "accepted_active" : row.canReactivate ? "access_disabled" : "pending",
      })),
      total: counts.total,
      summary: { active: counts.active, disabled: counts.disabled },
      page,
      pageSize: 15,
    });
  }));
  staff.post("/accounts/:role/:id/deactivate", accessOrigin, wrap(async (req, res) => {
    await deactivateExternal(accessRole.parse(req.params.role), idValue.parse(req.params.id), req.user.id, (role, id) => authorize(req, role, id).then(() => undefined));
    res.json({ success: true });
  }));
  staff.post("/accounts/:role/:id/reactivate", accessOrigin, wrap(async (req, res) => {
    await reactivateExternal(accessRole.parse(req.params.role), idValue.parse(req.params.id), req.user.id, (role, id) => authorize(req, role, id).then(() => undefined));
    res.json({ success: true });
  }));
  staff.use((_req, res) => { res.status(404).json({ message: "Access management endpoint not found." }); });
  app.use("/api/access", staff);
}
