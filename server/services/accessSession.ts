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

export async function currentExternal(req: Request, role?: AccessRole) {
  const identity = (req.session as any)?.externalUser;
  if (!identity || (role && identity.role !== role)) throw new AccessError(401, "Sign in to your customer account.");
  const carrier = identity.role === "carrier";
  if (!carrier && identity.role !== "broker") throw new AccessError(401, "Invalid customer session.");
  const row = (await pool.query(`SELECT * FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE id=$1`, [identity.id])).rows[0];
  if (!row || Number(row.auth_version ?? 0) !== identity.version ||
      (carrier ? row.status !== "active" || !row.carrier_id : row.disabled || !row.verified_at)) {
    throw new AccessError(401, "Customer access expired or revoked.");
  }
  const companyId = carrier ? row.carrier_id : row.broker_id;
  if (companyId !== identity.companyId) throw new AccessError(401, "Customer association changed. Sign in again.");
  // Invited accounts have an explicit immutable staff-approved binding.
  // Legacy carrier cookie sessions retain their historical status-based access;
  // modern JWT and broker sessions additionally retain their existing binding checks.
  return { ...row, role: identity.role as AccessRole, companyId };
}
export async function establishExternal(req: Request, res: Response, role: AccessRole, row: any) {
  await regenerateSession(req);
  (req.session as any).externalUser = { id: row.id, role, companyId: row.carrier_id ?? row.broker_id, version: row.auth_version ?? 0 };
  if (role === "carrier") (req.session as any).portalUser = {
    id: row.id, email: row.email, companyName: row.company_name, status: row.status, authVersion: row.auth_version ?? 0,
  };
  await saveSession(req);
  res.setHeader("Cache-Control", "no-store");
}
