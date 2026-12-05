import { customerSmsInput } from "../../shared/sms-consent";
import { writeCustomerSmsConsent } from "./customerSmsConsent";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { clientTransaction } from "./clientApiCommon";
import { sendEmail } from "../emailService";
import { wrapEmail, escapeEmailHtml } from "../emailTemplate.js";
import { PRODUCTION_APP_URL } from "../../shared/production-urls";
import { ROLE_DEFAULT_PERMISSIONS } from "../../shared/schema";

export class AccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const accessRole = z.enum(["carrier", "broker"]);
export type AccessRole = z.infer<typeof accessRole>;
export const accessEmail = z.string().trim().toLowerCase().email().max(254);
export const accessPassword = z.string().min(12, "Use at least 12 characters.")
  .refine(v => Buffer.byteLength(v, "utf8") <= 72, "Use at most 72 UTF-8 bytes.");
export const accessToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
type Queryable = Pick<PoolClient, "query">;
const accountTable = (role: AccessRole) => role === "carrier" ? "carrier_portal_users" : "broker_portal_users";
const companyTable = (role: AccessRole) => role === "carrier" ? "clients" : "brokers";
export async function credentialRealms(address: string, tx: Queryable = pool, forLogin = false) {
  // Only the credential dispatcher requests this private snapshot. Never return
  // it to a client or retain it beyond the request; it avoids a second staff
  // identity round trip without bypassing bcrypt, ambiguity or status checks.
  const staffSnapshot = forLogin ? `jsonb_build_object('id',id,'email',email,'password',password,
    'firstName',first_name,'lastName',last_name,'role',role,'status',status,
    'verified',verified,'profileImageUrl',profile_image_url,'accentTheme',accent_theme)` : "NULL::jsonb";
  return (await tx.query(`SELECT 'staff' AS role,id::text,${staffSnapshot} AS staff_user FROM users WHERE lower(btrim(email))=$1
    UNION ALL SELECT 'carrier',id::text,NULL::jsonb FROM carrier_portal_users WHERE lower(btrim(email))=$1
    UNION ALL SELECT 'broker',id::text,NULL::jsonb FROM broker_portal_users WHERE lower(btrim(email))=$1`, [address])).rows;
}
async function lockEmail(tx: Queryable, email: string) {
  await tx.query("SELECT pg_advisory_xact_lock(747337,hashtext($1))", [email]);
}
async function audit(tx: Queryable, event: string, role: AccessRole, company: number, staff: string | null, invitation: number | null, account: number | null = null) {
  await tx.query(`INSERT INTO external_access_audit(event,role,company_id,staff_id,invitation_id,account_id)
    VALUES($1,$2,$3,$4,$5,$6)`, [event, role, company, staff, invitation, account]);
}
export async function companyFor(role: AccessRole, id: number, tx: Queryable = pool) {
  const row = (await tx.query(`SELECT id,name,status FROM ${companyTable(role)} WHERE id=$1`, [id])).rows[0];
  if (!row || row.status === "inactive") throw new AccessError(404, "Company is unavailable.");
  return row;
}
export type AccessSender = (data: { to: string; token: string; kind: "invitation" | "reset"; companyName: string }) => Promise<boolean>;
export const sendAccessEmail: AccessSender = async ({ to, token, kind, companyName }) => {
  // Explicitly opt in only after live delivery approval. Tests inject a capture.
  if (process.env.ACCESS_EMAIL_DELIVERY_ENABLED !== "true") return false;
  const path = kind === "invitation" ? "/activate" : "/reset-password";
  const url = new URL(path, PRODUCTION_APP_URL);
  url.hash = new URLSearchParams({ token }).toString();
  const subject = kind === "invitation" ? "Your Trucking Pros Financial invitation" : "Reset your Trucking Pros Financial password";
  return sendEmail({
    to, subject,
    text: `${subject}\n${companyName}\n${url.href}\nThis single-use link expires in ${kind === "invitation" ? "48 hours" : "30 minutes"}.`,
    html: wrapEmail(subject, `<p>${escapeEmailHtml(companyName)}</p><p><a href="${escapeEmailHtml(url.href)}">${kind === "invitation" ? "Accept invitation" : "Reset password"}</a></p><p>This private single-use link expires in ${kind === "invitation" ? "48 hours" : "30 minutes"}. Ignore this email if unexpected.</p>`),
    // Do not persist bearer links in the staff-visible email log or retry payload.
    emailLog: { templateName: `external_access_${kind}`, sensitive: true },
  });
};
function safeInvitation(row: any) {
  return { id: row.id, role: row.role, email: row.email, companyId: row.carrier_id ?? row.broker_id,
    companyName: row.company_name, expiresAt: row.expires_at, deliveryStatus: row.delivery_status,
    status: row.revoked_at ? "revoked" : row.redeemed_at ? "redeemed" : +new Date(row.expires_at) <= Date.now() ? "expired" : "pending" };
}
const invitationSelect = `SELECT i.*,coalesce(c.name,b.name) AS company_name FROM external_access_invitations i
  LEFT JOIN clients c ON c.id=i.carrier_id LEFT JOIN brokers b ON b.id=i.broker_id`;

export function createExternalAccess(send: AccessSender = sendAccessEmail) {
  async function deliver(row: any, token: string) {
    let sent = false;
    try { sent = await send({ to: row.email, token, kind: "invitation", companyName: row.company_name }); } catch { /* No bearer/provider error logging. */ }
    const status = sent ? "sent" : process.env.ACCESS_EMAIL_DELIVERY_ENABLED === "true" ? "failed" : "disabled";
    // A concurrent resend must not let this older delivery update the new generation.
    await pool.query("UPDATE external_access_invitations SET delivery_status=$3 WHERE id=$1 AND token_hash=$2", [row.id, tokenHash(token), status]);
    row.delivery_status = status;
    return { invitation: safeInvitation(row), deliverySent: sent,
      ...(!sent ? { deliveryNotice: "Invitation saved, but email was not sent. Live delivery requires explicit enablement; resend after delivery is available." } : {}) };
  }
  async function issue(role: AccessRole, companyId: number, email: string, staffId: string) {
    const token = newToken();
    const row = await clientTransaction(async tx => {
      await lockEmail(tx, email);
      const company = await companyFor(role, companyId, tx);
      if ((await credentialRealms(email, tx)).length) throw new AccessError(409, "An account already uses this email. Use account recovery or another authorized representative.");
      await tx.query("UPDATE external_access_invitations SET revoked_at=now() WHERE email=$1 AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at<=now()", [email]);
      if ((await tx.query("SELECT id FROM external_access_invitations WHERE email=$1 AND redeemed_at IS NULL AND revoked_at IS NULL", [email])).rowCount)
        throw new AccessError(409, "An open invitation already exists. Resend or revoke it first.");
      const result = await tx.query(`INSERT INTO external_access_invitations(role,carrier_id,broker_id,email,token_hash,created_by,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,now()+interval '48 hours') RETURNING *`,
      [role, role === "carrier" ? companyId : null, role === "broker" ? companyId : null, email, tokenHash(token), staffId]);
      await audit(tx, "invitation_created", role, companyId, staffId, result.rows[0].id);
      return { ...result.rows[0], company_name: company.name };
    });
    return deliver(row, token);
  }
  async function inspect(token: string) {
    const row = (await pool.query(`${invitationSelect} WHERE i.token_hash=$1 AND i.revoked_at IS NULL
      AND i.redeemed_at IS NULL AND i.expires_at>now()`, [tokenHash(accessToken.parse(token))])).rows[0];
    if (!row) throw new AccessError(410, "This invitation is invalid, expired, or no longer available.");
    await companyFor(row.role, row.carrier_id ?? row.broker_id);
    return { email: row.email, role: row.role, companyName: row.company_name, expiresAt: row.expires_at };
  }
  async function activate(input: unknown) {
    const value = z.object({ token: accessToken, displayName: z.string().trim().min(1).max(150), password: accessPassword, sms: customerSmsInput.optional() }).strict().parse(input);
    const hash = await bcrypt.hash(value.password, 12);
    const sms = await clientTransaction(async tx => {
      const row = (await tx.query("SELECT * FROM external_access_invitations WHERE token_hash=$1 FOR UPDATE", [tokenHash(value.token)])).rows[0];
      if (!row || row.revoked_at || row.redeemed_at || +row.expires_at <= Date.now()) throw new AccessError(410, "This invitation is invalid, expired, or no longer available.");
      await lockEmail(tx, row.email);
      const companyId = row.carrier_id ?? row.broker_id, company = await companyFor(row.role, companyId, tx);
      // The issuing staff account must still have authority; the route layer also
      // rechecks permissions before issue/resend. Revoked issuers cannot activate.
      const issuer = (await tx.query("SELECT id,role,status FROM users WHERE id=$1", [row.created_by])).rows[0];
      if (!issuer || issuer.status !== "active") throw new AccessError(410, "This invitation is no longer available. Request another invitation.");
      if (issuer.role !== "admin") {
        const saved = (await tx.query("SELECT permission FROM user_permissions WHERE user_id=$1", [issuer.id])).rows.map(value => value.permission);
        const effective = saved.length ? saved : ROLE_DEFAULT_PERMISSIONS[issuer.role] ?? [];
        const assignment = (await tx.query(`SELECT assigned_processor FROM ${row.role === "carrier" ? "clients" : "brokers"} WHERE id=$1`, [companyId])).rows[0];
        if (!effective.includes(row.role === "carrier" ? "carriers" : "brokers") ||
            (issuer.role !== "manager" && assignment?.assigned_processor !== issuer.id)) {
          throw new AccessError(410, "This invitation is no longer available. Request another invitation.");
        }
      }
      if ((await credentialRealms(row.email, tx)).length) throw new AccessError(409, "An account already uses this email. Sign in or recover your account.");
      const account = row.role === "carrier"
        ? await tx.query(`INSERT INTO carrier_portal_users(email,password_hash,carrier_id,company_name,client_contact_name,status,
            client_email_verified_at,access_invited_at,reviewed_by,reviewed_at)
          VALUES($1,$2,$3,$4,$5,'active',now(),now(),$6,now()) RETURNING id`,
          [row.email, hash, companyId, company.name, value.displayName, row.created_by])
        : await tx.query(`INSERT INTO broker_portal_users(email,password_hash,broker_id,company_name,contact_name,phone,verified_at,access_invited_at)
          VALUES($1,$2,$3,$4,$5,'',now(),now()) RETURNING id`, [row.email, hash, companyId, company.name, value.displayName]);
      await tx.query(`UPDATE external_access_invitations SET redeemed_at=now(),${row.role === "carrier" ? "carrier_user_id" : "broker_user_id"}=$2 WHERE id=$1`, [row.id, account.rows[0].id]);
      await audit(tx, "invitation_redeemed", row.role, companyId, null, row.id, account.rows[0].id);
      try {
        return await writeCustomerSmsConsent(tx, { id: account.rows[0].id, role: row.role, companyId }, value.sms || { phone: "", consent: false }, "invitation_activation");
      } catch (error: any) {
        if ([400, 403, 409].includes(error.status)) throw new AccessError(error.status, error.message);
        throw error;
      }
    });
    return { success: true, message: "Account activated. Sign in with your invited email and password.", sms };
  }
  async function change(id: number, action: "resend" | "revoke", staffId: string, authorize: (role: AccessRole, companyId: number) => Promise<void>) {
    const token = newToken();
    // Lock/check the exact company binding before any mutation.
    const row = await clientTransaction(async tx => {
      const current = (await tx.query("SELECT * FROM external_access_invitations WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!current) throw new AccessError(404, "Invitation not found.");
      const companyId = current.carrier_id ?? current.broker_id;
      await authorize(current.role, companyId);
      if (current.redeemed_at || current.revoked_at) throw new AccessError(409, "This invitation is already closed.");
      const company = await companyFor(current.role, companyId, tx);
      if (action === "revoke") await tx.query("UPDATE external_access_invitations SET revoked_at=now() WHERE id=$1", [id]);
      else {
        if ((await credentialRealms(current.email, tx)).length) throw new AccessError(409, "An account already uses this email.");
        await tx.query(`UPDATE external_access_invitations SET token_hash=$2,expires_at=now()+interval '48 hours',
          generation=generation+1,delivery_status='pending',created_by=$3 WHERE id=$1`, [id, tokenHash(token), staffId]);
      }
      await audit(tx, `invitation_${action === "resend" ? "resent" : "revoked"}`, current.role, companyId, staffId, id);
      const updated = (await tx.query("SELECT * FROM external_access_invitations WHERE id=$1", [id])).rows[0];
      return { ...updated, company_name: company.name };
    });
    return action === "resend" ? deliver(row, token) : { invitation: safeInvitation(row), deliverySent: false };
  }
  async function recovery(email: string) {
    const realms = await credentialRealms(email);
    if (realms.length === 1 && ["carrier", "broker"].includes(realms[0].role)) {
      const role = realms[0].role as AccessRole, token = newToken();
      const row = await clientTransaction(async tx => {
        await lockEmail(tx, email);
        const account = (await tx.query(`SELECT * FROM ${accountTable(role)} WHERE id=$1 FOR UPDATE`, [realms[0].id])).rows[0];
        if (!account || (role === "carrier" ? account.status !== "active" || !account.client_email_verified_at : account.disabled || !account.verified_at)) return null;
        await tx.query("UPDATE external_password_resets SET consumed_at=now() WHERE role=$1 AND account_id=$2 AND consumed_at IS NULL", [role, account.id]);
        await tx.query(`INSERT INTO external_password_resets(token_hash,role,account_id,credential_version,expires_at)
          VALUES($1,$2,$3,$4,now()+interval '30 minutes')`, [tokenHash(token), role, account.id, account.auth_version]);
        await audit(tx, "recovery_requested", role, account.carrier_id ?? account.broker_id, null, null, account.id);
        return account;
      });
      if (row) {
        try { await send({ to: email, token, kind: "reset", companyName: row.company_name }); } catch { /* Generic response regardless of delivery. */ }
      }
    }
    return { message: "If an eligible customer account exists, password recovery instructions will be emailed. Staff should contact their administrator." };
  }
  async function reset(input: unknown) {
    const value = z.object({ token: accessToken, password: accessPassword }).strict().parse(input);
    const hash = await bcrypt.hash(value.password, 12);
    await clientTransaction(async tx => {
      const challenge = (await tx.query("SELECT * FROM external_password_resets WHERE token_hash=$1 FOR UPDATE", [tokenHash(value.token)])).rows[0];
      if (!challenge || challenge.consumed_at || +challenge.expires_at <= Date.now()) throw new AccessError(410, "This reset link is invalid or expired.");
      const role = accessRole.parse(challenge.role);
      const row = (await tx.query(`SELECT * FROM ${accountTable(role)} WHERE id=$1 FOR UPDATE`, [challenge.account_id])).rows[0];
      if (!row || row.auth_version !== challenge.credential_version || (role === "carrier" ? row.status !== "active" : row.disabled))
        throw new AccessError(410, "This reset link is no longer available.");
      await tx.query(`UPDATE ${accountTable(role)} SET password_hash=$2,auth_version=auth_version+1 WHERE id=$1`, [row.id, hash]);
      await revokeAccountSessions(tx, role, row.id);
      await tx.query("UPDATE external_password_resets SET consumed_at=now() WHERE role=$1 AND account_id=$2 AND consumed_at IS NULL", [role, row.id]);
      await audit(tx, "password_reset", role, row.carrier_id ?? row.broker_id, null, null, row.id);
    });
    return { success: true, message: "Password updated. Sign in again on all devices." };
  }
  return { issue, inspect, activate, change, recovery, reset };
}
export async function revokeAccountSessions(tx: Queryable, role: AccessRole, id: number) {
  if (role === "broker") await tx.query("DELETE FROM broker_portal_sessions WHERE portal_user_id=$1", [id]);
  await tx.query(`DELETE FROM sessions WHERE (sess->'externalUser'->>'role'=$1 AND sess->'externalUser'->>'id'=$2)
    OR ($1='carrier' AND sess->'portalUser'->>'id'=$2)`, [role, String(id)]);
}
export async function deactivateExternal(role: AccessRole, id: number, staffId: string, authorize: (role: AccessRole, companyId: number) => Promise<void>) {
  await clientTransaction(async tx => {
    const row = (await tx.query(`SELECT * FROM ${accountTable(role)} WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!row) throw new AccessError(404, "Account not found.");
    const companyId = row.carrier_id ?? row.broker_id;
    await authorize(role, companyId);
    await tx.query(`UPDATE ${accountTable(role)} SET ${role === "carrier" ? "status='suspended'" : "disabled=true"},auth_version=auth_version+1 WHERE id=$1`, [id]);
    await revokeAccountSessions(tx, role, id);
    await tx.query("UPDATE external_password_resets SET consumed_at=now() WHERE role=$1 AND account_id=$2", [role, id]);
    await audit(tx, "account_deactivated", role, companyId, staffId, null, id);
  });
}
export const externalAccess = createExternalAccess();
export { safeInvitation, invitationSelect };
