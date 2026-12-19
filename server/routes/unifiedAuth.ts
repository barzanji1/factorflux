import { portalTimer } from "../services/portalTimings";
import type { Express, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { staffLoginSchema } from "../../shared/staff-auth";
import { credentialRealms } from "../services/externalAccess";
import { accessCors, accessOrigin, assertExternalRealm, currentExternal, establishExternal, retireBrowserIdentity } from "../services/accessSession";
import { brokerPortalAuth, brokerIdentity } from "../services/brokerPortalAuth";
import { authorizedBinding } from "../services/clientApiAuth";
import { sessionBinding } from "../services/unifiedNotifications";

export function registerUnifiedAuth(app: Express, staffAuth: RequestHandler) {
  app.use(async (req, res, next) => {
    // Legacy carrier endpoints have several independent guards. Apply credential
    // version revocation consistently before any of those handlers can run.
    if (!/^\/api\/(?:portal(?:\/|$)|portal-chat\/)/.test(req.path) || !(req.session as any)?.portalUser) return next();
    try {
      assertExternalRealm(req, "carrier");
      const saved = (req.session as any).portalUser;
      if ((req.session as any)?.externalUser) {
        const external = await currentExternal(req, "carrier");
        if (external.id !== saved.id) return void res.status(401).json({ message: "Carrier session identities do not match." });
      }
      const row = (await pool.query("SELECT status,auth_version,carrier_id FROM carrier_portal_users WHERE id=$1", [saved.id])).rows[0];
      if (!row || !row.carrier_id || (saved.carrierId != null && row.carrier_id !== saved.carrierId) || row.status !== "active" || Number(row.auth_version ?? 0) !== Number(saved.authVersion ?? 0))
        return void res.status(401).json({ message: "Customer access expired or revoked." });
      next();
    } catch (error: any) {
      res.status(error?.status === 401 ? 401 : 503).json({ message: "Unable to verify customer access." });
    }
  });
  app.use("/api/auth", accessCors);
  const limit = rateLimit({ windowMs: 15 * 60000, limit: 20, standardHeaders: true, legacyHeaders: false });
  app.post("/api/auth/login", accessOrigin, limit, async (req, res, next) => {
    try {
      const timed = portalTimer(res);
      const { username: email, password } = staffLoginSchema.parse(req.body);
      const realms = await credentialRealms(email, pool, true);
      if (realms.length > 1) return void res.status(409).json({ message: "This email has conflicting account identities. Contact TPF to restore unambiguous access." });
      if (realms.length === 1 && realms[0].role === "staff") {
        // Staff credentials must be verified before retiring an existing session.
        res.locals.staffLoginUser = realms[0].staff_user;
        return next();
      }
      const role = realms[0]?.role;
      if (role !== "carrier" && role !== "broker") {
        await bcrypt.compare(password, "$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxIv.UHrROG7PSUrD8W90mkH1ru");
        return void res.status(401).json({ message: "Invalid email or password." });
      }
      let row: any, landingPage: string;
      if (role === "carrier") {
        row = (await pool.query("SELECT * FROM carrier_portal_users WHERE id=$1", [realms[0].id])).rows[0];
        if (!row || !await bcrypt.compare(password, row.password_hash)) return void res.status(401).json({ message: "Invalid email or password." });
        if (row.status !== "active" || !row.carrier_id) return void res.status(403).json({ message: "Your customer account is pending approval or access is disabled." });
        if (row.client_email_verified_at && !await authorizedBinding(row)) return void res.status(403).json({ message: "Your carrier association requires review." });
        landingPage = row.client_email_verified_at ? "/portal" : "/portal/dashboard?legacy=1";
        timed("credentials");
        await establishExternal(req, res, role, row);
        timed("persist");
        await pool.query("UPDATE carrier_portal_users SET last_login_at=now() WHERE id=$1", [row.id]);
        timed("lastLogin");
      } else {
        const token = await brokerPortalAuth.login({ email, password });
        const [broker, account] = await Promise.all([
          brokerIdentity(token), pool.query("SELECT * FROM broker_portal_users WHERE id=$1", [realms[0].id]),
        ]);
        row = account.rows[0];
        if (!row || row.id !== broker.id || row.broker_id !== broker.brokerId) return void res.status(401).json({message:"Account changed. Retry sign in."});
        timed("credentials");
        await establishExternal(req, res, role, row, sessionBinding(token));
        timed("persist");
        res.cookie("tpf_broker_session", token, { path: "/api/broker", httpOnly: true,
          secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 8 * 3600000 });
        landingPage = "/broker/activity";
      }
      res.json({ success: true, identity: { role, id: row.id, companyId: (req.session as any).externalUser.companyId }, landingPage });
    } catch (error: any) {
      const status = error?.name === "ZodError" ? 400 : error?.status === 401 || error?.status === 403 ? error.status : 503;
      if (status === 503) res.setHeader("Retry-After", "5");
      res.status(status)
        .json({ message: error?.name === "ZodError" ? "Enter a valid email address and password." : "Unable to sign in. Check your credentials or contact TPF." });
    }
  });
  app.get("/api/auth/session", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if ((req.session as any)?.user) return staffAuth(req, res, () => res.json({ role: "staff", landingPage: "/" }));
    try {
      const row = await currentExternal(req);
      res.json({ role: row.role, id: row.id, companyId: row.companyId, landingPage: row.role === "broker" ? "/broker/activity" : row.client_email_verified_at ? "/portal" : "/portal/dashboard?legacy=1" });
    } catch { res.status(401).json({ message: "Not authenticated." }); }
  });
  // All legacy/public registration aliases are closed before any route can write.
  app.post(["/api/portal/register", "/api/client/register", "/api/broker/register", "/api/carrier/register", "/api/carrier-registration"], (_req, res) =>
    res.status(403).json({ message: "Registration is invitation-only. Contact your TPF representative." }));
  app.post("/api/auth/logout", accessOrigin, async (req, _res, next) => {
    try {
      await retireBrowserIdentity(req, _res);
      _res.clearCookie("connect.sid", { path: "/" });
      next();
    } catch { next(new Error("Unable to revoke customer access.")); }
  });
}
