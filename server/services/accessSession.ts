import type { Request, Response, RequestHandler } from "express";
import type { AccessRole } from "./externalAccess";
import { AccessError } from "./externalAccess";
import { pool } from "../db";

const nativeOrigins = new Set(["capacitor://localhost", "https://localhost", "http://localhost"]);
export function isTrustedAccessOrigin(req: Request) {
  const origin = req.get("origin");
  if (origin && nativeOrigins.has(origin)) return true;
  if (req.get("sec-fetch-site") === "cross-site") return false;
  if (!origin) return true; // Native HTTP is not a browser's ambient-cookie request.
  try {
    const source = new URL(origin);
    if (!["http:", "https:"].includes(source.protocol)) return false;
    return source.host === req.get("host") || req.get("sec-fetch-site") === "same-origin";
  }
  catch { return false; }
}
export const accessOrigin: RequestHandler = (req, res, next) => {
  if (!isTrustedAccessOrigin(req)) return void res.status(403).json({ message: "Cross-site request rejected." });
  next();
};
export const accessCors: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin && nativeOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Broker-CSRF");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.vary("Origin");
    if (req.method === "OPTIONS") return void res.sendStatus(204);
  }
  next();
};
export const regenerateSession = (req: Request) => new Promise<void>((resolve, reject) =>
  req.session.regenerate(error => error ? reject(error) : resolve()));
export const saveSession = (req: Request) => new Promise<void>((resolve, reject) =>
  req.session.save(error => error ? reject(error) : resolve()));

// A legacy credential may fill an absent session, but must never override an
// authenticated identity from another realm (including staff).
export function assertExternalRealm(req: Request, role: AccessRole) {
  const session = req.session as any;
  if (session?.user || (session?.externalUser && session.externalUser.role !== role) ||
      (role === "broker" && session?.portalUser)) {
    throw new AccessError(401, "Sign in to the correct company workspace.");
  }
}

function companyBinding(role: AccessRole, row: any): number {
  const id = role === "carrier" ? row?.carrier_id : row?.broker_id;
  const other = role === "carrier" ? row?.broker_id : row?.carrier_id;
  if (!["carrier", "broker"].includes(role) || !Number.isSafeInteger(id) || id <= 0 || other != null) {
    throw new AccessError(401, "Invalid customer company association.");
  }
  return id;
}

export async function currentExternal(req: Request, role?: AccessRole) {
  const identity = (req.session as any)?.externalUser;
  if (!identity || (role && identity.role !== role)) throw new AccessError(401, "Sign in to your customer account.");
  const carrier = identity.role === "carrier";
  if (!carrier && identity.role !== "broker") throw new AccessError(401, "Invalid customer session.");
  assertExternalRealm(req, identity.role);
  const row = (await pool.query(`SELECT u.* FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} u
    JOIN ${carrier ? "clients" : "brokers"} c ON c.id=u.${carrier ? "carrier_id" : "broker_id"}
    WHERE u.id=$1 AND c.status <> 'inactive'`, [identity.id])).rows[0];
  if (!row || Number(row.auth_version ?? 0) !== identity.version ||
      (carrier ? row.status !== "active" || !row.carrier_id : row.disabled || !row.verified_at)) {
    throw new AccessError(401, "Customer access expired or revoked.");
  }
  const companyId = companyBinding(identity.role, row);
  if (companyId !== identity.companyId) throw new AccessError(401, "Customer association changed. Sign in again.");
  if (!carrier && identity.brokerBinding) {
    const valid = await pool.query("SELECT 1 FROM broker_portal_sessions WHERE token_hash=$1 AND portal_user_id=$2 AND expires_at>now()", [identity.brokerBinding, identity.id]);
    if (!valid.rowCount) throw new AccessError(401, "Broker session expired.");
  }
  // Invited accounts have an explicit immutable staff-approved binding.
  // Legacy carrier cookie sessions retain their historical status-based access;
  // modern JWT and broker sessions additionally retain their existing binding checks.
  return { ...row, role: identity.role as AccessRole, companyId };
}
// Broker cookies are path-scoped and do not accompany /api/auth requests.
// Retain only a digest so switching can retire this browser's broker session.
export async function retireBrowserIdentity(req: Request, res: Response, replacingBroker = false) {
  const previous = req.session as any;
  if (previous?.externalUser || previous?.portalUser || previous?.user) {
    const { revokeSessionDevices, sessionBinding } = await import("./unifiedNotifications");
    await revokeSessionDevices(sessionBinding(req.sessionID));
    const actor = previous.externalUser;
    if (actor?.role === "broker" && actor.brokerBinding) {
      await revokeSessionDevices(`broker:${actor.brokerBinding}`);
      await pool.query("UPDATE broker_portal_sessions SET expires_at=now() WHERE portal_user_id=$1 AND token_hash=$2 AND expires_at>now()", [actor.id, actor.brokerBinding]);
    }
  }
  await regenerateSession(req);
  if (!replacingBroker) res.clearCookie("tpf_broker_session", { path: "/api/broker" });
  res.setHeader("Cache-Control", "private, no-store");
}

export async function establishExternal(req: Request, res: Response, role: AccessRole, row: any, brokerBinding?: string) {
  const companyId = companyBinding(role, row);
  await retireBrowserIdentity(req, res, role === "broker");
  (req.session as any).externalUser = { id: row.id, role, companyId, brokerBinding, version: row.auth_version ?? 0 };
  if (role === "carrier") (req.session as any).portalUser = {
    id: row.id, carrierId: companyId, email: row.email, companyName: row.company_name, status: row.status, authVersion: row.auth_version ?? 0,
  };
  await saveSession(req);
  res.setHeader("Cache-Control", "no-store");
}
