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
import { publicAppUrl } from "./publicAppUrl";
import { activationPause } from "../../shared/invitation-maintenance";
import { ROLE_DEFAULT_PERMISSIONS } from "../../shared/schema";

export type AccessErrorDetails = {
  code?: string;
  conflictType?:
    | "conflicting_identities"
    | "staff_active"
    | "staff_inactive"
    | "existing_same_company_active"
    | "existing_same_company_inactive"
    | "existing_same_company_pending"
    | "existing_other_company"
    | "existing_other_role"
    | "pending_invitation_same_company"
    | "pending_invitation_other_company";
  invitationId?: number;
  canResend?: boolean;
  accountId?: number;
  canReactivate?: boolean;
};

export class AccessError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: AccessErrorDetails,
  ) {
    super(message);
  }
}
export const accessRole = z.enum(["carrier", "broker"]);
export type AccessRole = z.infer<typeof accessRole>;
export const accessEmail = z.string().trim().toLowerCase().email().max(254);
export const accessPassword = z.string().min(12, "Use at least 12 characters.")
  .refine(v => Buffer.byteLength(v, "utf8") <= 72, "Use at most 72 UTF-8 bytes.");
export const accessToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
type Queryable = Pick<PoolClient, "query">;
const accountTable = (role: AccessRole) => role === "carrier" ? "carrier_portal_users" : "broker_portal_users";
const companyTable = (role: AccessRole) => role === "carrier" ? "clients" : "brokers";

export async function credentialRealms(address: string, tx: Queryable = pool, forLogin = false) {
  const normalized = address.trim().toLowerCase();
  // Only the credential dispatcher requests this private snapshot. Never return
  // it to a client or retain it beyond the request; it avoids a second staff
  // identity round trip without bypassing bcrypt, ambiguity or status checks.
  const staffSnapshot = forLogin ? `jsonb_build_object('id',id,'email',email,'password',password,
    'firstName',first_name,'lastName',last_name,'role',role,'status',status,
    'verified',verified,'profileImageUrl',profile_image_url,'accentTheme',accent_theme,
    'accessExpiresAt',access_expires_at)` : "NULL::jsonb";
  return (await tx.query(`SELECT 'staff' AS role,id::text,${staffSnapshot} AS staff_user FROM users WHERE lower(btrim(email))=$1
    UNION ALL SELECT 'carrier',id::text,NULL::jsonb FROM carrier_portal_users WHERE lower(btrim(email))=$1
    UNION ALL SELECT 'broker',id::text,NULL::jsonb FROM broker_portal_users WHERE lower(btrim(email))=$1`, [normalized])).rows;
}

type IdentityRow = {
  realm: "staff" | "carrier" | "broker";
  id: string;
  status: string | null;
  company_id: number | null;
  verified: boolean;
  invited: boolean;
  disabled: boolean;
};

async function findIdentityRows(email: string, tx: Queryable): Promise<IdentityRow[]> {
  const normalized = email.trim().toLowerCase();
  const result = await tx.query<IdentityRow>(
    `SELECT 'staff'::text AS realm, id::text, status, NULL::int AS company_id, COALESCE(verified, false) AS verified, false AS invited, (status <> 'active') AS disabled
       FROM users WHERE lower(btrim(email))=$1
     UNION ALL
     SELECT 'carrier'::text AS realm, id::text, status, carrier_id AS company_id, (client_email_verified_at IS NOT NULL) AS verified, (access_invited_at IS NOT NULL) AS invited, (status <> 'active') AS disabled
       FROM carrier_portal_users WHERE lower(btrim(email))=$1
     UNION ALL
     SELECT 'broker'::text AS realm, id::text, CASE WHEN disabled THEN 'disabled' WHEN verified_at IS NULL THEN 'unverified' ELSE 'active' END AS status, broker_id AS company_id, (verified_at IS NOT NULL) AS verified, (access_invited_at IS NOT NULL) AS invited, COALESCE(disabled, false) AS disabled
       FROM broker_portal_users WHERE lower(btrim(email))=$1`,
    [normalized],
  );
  return result.rows;
}

function isReusableAbandonedLegacyRow(row: IdentityRow, role: AccessRole, companyId: number): boolean {
  if (row.realm !== role) return false;
  if (row.invited || row.verified) return false;
  if (row.company_id !== null && Number(row.company_id) !== companyId) return false;
  if (row.realm === "broker") return !row.disabled && row.status === "unverified";
  if (row.realm === "carrier") return row.status === "rejected";
  return false;
}

function assertNoBlockingIdentity(rows: IdentityRow[], role: AccessRole, companyId: number): IdentityRow | null {
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    throw new AccessError(
      409,
      "This email has conflicting identities across multiple account types. An administrator must resolve the duplicate identity before inviting this email.",
      { code: "CONFLICTING_IDENTITY", conflictType: "conflicting_identities" },
    );
  }
  const existing = rows[0];
  if (isReusableAbandonedLegacyRow(existing, role, companyId)) {
    return existing;
  }
  if (existing.realm === "staff") {
    if (existing.status === "active") {
      throw new AccessError(
        409,
        "This email belongs to an active FactorFlux staff account. Staff accounts cannot be invited as customer portal users—enter a separate customer email.",
        { code: "EXISTING_STAFF_ACCOUNT", conflictType: "staff_active" },
      );
    }
    throw new AccessError(
      409,
      "This email belongs to an inactive FactorFlux staff account. Staff emails cannot be reused for customer access—enter a different customer email.",
      { code: "INACTIVE_STAFF_ACCOUNT", conflictType: "staff_inactive" },
    );
  }
  if (existing.realm !== role) {
    throw new AccessError(
      409,
      `This email is already registered as a ${existing.realm} portal account. Use a separate email address for ${role} portal access.`,
      { code: "EXISTING_OTHER_ROLE_ACCOUNT", conflictType: "existing_other_role" },
    );
  }
  if (existing.company_id !== null && Number(existing.company_id) !== companyId) {
    throw new AccessError(
      409,
      `This email is already linked to a ${role} account for another company. Customer accounts are bound to a single company—use another representative email.`,
      { code: "EXISTING_OTHER_COMPANY_ACCOUNT", conflictType: "existing_other_company" },
    );
  }
  if (existing.realm === "carrier" && existing.status === "pending") {
    throw new AccessError(
      409,
      "A pending carrier registration for this company already uses this email. Review the pending registration instead of creating a duplicate invitation.",
      { code: "PENDING_COMPANY_ACCOUNT", conflictType: "existing_same_company_pending" },
    );
  }
  if (existing.disabled || (existing.realm === "carrier" && existing.status !== "active")) {
    throw new AccessError(
      409,
      `A deactivated ${role} account for this company already uses this email. Reactivate the existing representative below or invite another representative email.`,
      {
        code: "INACTIVE_COMPANY_ACCOUNT",
        conflictType: "existing_same_company_inactive",
        accountId: Number(existing.id),
        canReactivate: existing.verified,
      },
    );
  }
  throw new AccessError(
    409,
    `An active ${role} account for this company already uses this email. The representative can sign in or use password recovery.`,
    { code: "EXISTING_COMPANY_ACCOUNT", conflictType: "existing_same_company_active" },
  );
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
export function isAccessEmailDeliveryEnabled(): boolean {
  if (process.env.ACCESS_EMAIL_DELIVERY_ENABLED === "false") return false;
  if (process.env.NODE_ENV === "test") return process.env.ACCESS_EMAIL_DELIVERY_ENABLED === "true";
  return true;
}

export const sendAccessEmail: AccessSender = async ({ to, token, kind, companyName }) => {
  if (!isAccessEmailDeliveryEnabled()) return false;
  const path = kind === "invitation" ? "/activate" : "/reset-password";
  const link = publicAppUrl(path);
  if (!link) return false;
  const url = new URL(link);
  url.hash = new URLSearchParams({ token }).toString();
  const subject = kind === "invitation" ? "Your Trucking Pros Financial invitation" : "Reset your Trucking Pros Financial password";
  return sendEmail({
    to, subject,
    idempotencyKey: `external-access/${kind}/${tokenHash(token).slice(0, 32)}`,
    text: `${subject}\n${companyName}\n${url.href}\nThis single-use link expires in ${kind === "invitation" ? "48 hours" : "30 minutes"}.`,
    html: wrapEmail(subject, `<p>${escapeEmailHtml(companyName)}</p><p><a href="${escapeEmailHtml(url.href)}">${kind === "invitation" ? "Accept invitation" : "Reset password"}</a></p><p>This private single-use link expires in ${kind === "invitation" ? "48 hours" : "30 minutes"}. Ignore this email if unexpected.</p>`),
    // Do not persist bearer links in the staff-visible email log or retry payload.
    emailLog: { templateName: `external_access_${kind}`, sensitive: true },
  });
};
/**
 * PORTAL_INVITATION_ACTIVATION=controlled-test lets only the companies listed in
 * PORTAL_ACTIVATION_TEST_COMPANIES ("carrier:12,broker:34") use an invitation.
 * An empty or missing list allows nobody.
 */
function assertActivationAllowed(role: string, companyId: number) {
  if (process.env.PORTAL_INVITATION_ACTIVATION !== "controlled-test") return;
  const allowed = (process.env.PORTAL_ACTIVATION_TEST_COMPANIES ?? "").split(",").map(value => value.trim());
  if (!allowed.includes(`${role}:${companyId}`)) throw new AccessError(503, activationPause.message, { code: activationPause.code });
}
function invitationCompany(row: any): number {
  const id = row.role === "carrier" ? row.carrier_id : row.broker_id;
  const conflicting = row.role === "carrier" ? row.broker_id : row.carrier_id;
  if (!accessRole.safeParse(row.role).success || !Number.isSafeInteger(id) || id <= 0 || conflicting != null)
    throw new AccessError(410, "This invitation is unavailable.");
  return id;
}
export type InvitationLifecycleStatus = "pending" | "accepted_active" | "expired" | "revoked" | "access_disabled";

function safeInvitation(row: any) {
  const status = row.revoked_at ? "revoked" : row.redeemed_at ? "redeemed" : +new Date(row.expires_at) <= Date.now() ? "expired" : "pending";
  const accountEnabled = typeof row.account_enabled === "boolean" ? row.account_enabled : null;
  const lifecycleStatus: InvitationLifecycleStatus =
    status === "revoked" ? "revoked"
      : status === "redeemed" ? (accountEnabled === false ? "access_disabled" : "accepted_active")
      : status === "expired" ? "expired"
      : "pending";
  return {
    id: row.id,
    role: row.role,
    email: row.email,
    companyId: row.carrier_id ?? row.broker_id,
    companyName: row.company_name,
    createdAt: row.created_at ?? null,
    expiresAt: row.expires_at,
    redeemedAt: row.redeemed_at ?? null,
    revokedAt: row.revoked_at ?? null,
    deliveryStatus: row.delivery_status,
    status,
    lifecycleStatus,
    accountId: row.linked_account_id ?? row.carrier_user_id ?? row.broker_user_id ?? null,
    accountEnabled,
    displayName: row.linked_display_name ?? null,
  };
}
const invitationSelect = `SELECT i.*,
  coalesce(c.name,b.name) AS company_name,
  CASE
    WHEN i.role='carrier' AND cu.id IS NOT NULL THEN (cu.status='active' AND cu.client_email_verified_at IS NOT NULL)
    WHEN i.role='broker' AND bu.id IS NOT NULL THEN (NOT COALESCE(bu.disabled,false) AND bu.verified_at IS NOT NULL)
    ELSE NULL
  END AS account_enabled,
  coalesce(cu.id,bu.id) AS linked_account_id,
  coalesce(cu.client_contact_name,bu.contact_name) AS linked_display_name
  FROM external_access_invitations i
  LEFT JOIN clients c ON c.id=i.carrier_id
  LEFT JOIN brokers b ON b.id=i.broker_id
  LEFT JOIN carrier_portal_users cu ON cu.id=i.carrier_user_id AND i.role='carrier'
  LEFT JOIN broker_portal_users bu ON bu.id=i.broker_user_id AND i.role='broker'`;

export function createExternalAccess(send: AccessSender = sendAccessEmail) {
  async function deliver(row: any, token: string) {
    let sent = false;
    try { sent = await send({ to: row.email, token, kind: "invitation", companyName: row.company_name }); } catch { /* No bearer/provider error logging. */ }
    const enabled = isAccessEmailDeliveryEnabled();
    const status = sent ? "sent" : enabled ? "failed" : "disabled";
    // A concurrent resend must not let this older delivery update the new generation.
    await pool.query("UPDATE external_access_invitations SET delivery_status=$3 WHERE id=$1 AND token_hash=$2", [row.id, tokenHash(token), status]);
    row.delivery_status = status;
    return { invitation: safeInvitation(row), deliverySent: sent,
      ...(!sent ? { deliveryNotice: enabled ? "Invitation saved, but email delivery failed. Check email configuration and click Resend." : "Invitation saved, but email delivery is disabled." } : {}) };
  }
  // A resolver may create or verify the company in the same transaction, so an
  // approval can never leave a company or decision behind without its invitation.
  async function issue(role: AccessRole, target: number | ((tx: PoolClient) => Promise<number>), rawEmail: string, staffId: string,
    onIssued?: (tx: PoolClient, invitationId: number, companyId: number) => Promise<void>) {
    const email = accessEmail.parse(rawEmail);
    const token = newToken();
    const row = await clientTransaction(async tx => {
      await lockEmail(tx, email);
      const companyId = typeof target === "function" ? await target(tx) : target;
      const company = await companyFor(role, companyId, tx);
      const identities = await findIdentityRows(email, tx);
      assertNoBlockingIdentity(identities, role, companyId);
      await tx.query(
        "UPDATE external_access_invitations SET revoked_at=now() WHERE lower(btrim(email))=$1 AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at<=now()",
        [email],
      );
      const open = (await tx.query(
        "SELECT id,role,carrier_id,broker_id FROM external_access_invitations WHERE lower(btrim(email))=$1 AND redeemed_at IS NULL AND revoked_at IS NULL LIMIT 1",
        [email],
      )).rows[0];
      if (open) {
        const openCompanyId = open.carrier_id ?? open.broker_id;
        if (open.role === role && Number(openCompanyId) === companyId) {
          throw new AccessError(
            409,
            "A pending invitation already exists for this email and company. Use Resend to issue a fresh 48-hour link, or revoke it first.",
            { code: "PENDING_INVITATION_EXISTS", conflictType: "pending_invitation_same_company", invitationId: Number(open.id), canResend: true },
          );
        }
        throw new AccessError(
          409,
          "An open invitation for this email already exists for another company or portal role. Revoke that invitation first or use another email.",
          { code: "PENDING_INVITATION_OTHER_COMPANY", conflictType: "pending_invitation_other_company", canResend: false },
        );
      }
      const result = await tx.query(`INSERT INTO external_access_invitations(role,carrier_id,broker_id,email,token_hash,created_by,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,now()+interval '48 hours') RETURNING *`,
      [role, role === "carrier" ? companyId : null, role === "broker" ? companyId : null, email, tokenHash(token), staffId]);
      await audit(tx, "invitation_created", role, companyId, staffId, result.rows[0].id);
      await onIssued?.(tx, result.rows[0].id, companyId);
      return { ...result.rows[0], company_name: company.name };
    });
    return deliver(row, token);
  }
  async function inspect(token: string) {
    const row = (await pool.query(`${invitationSelect} WHERE i.token_hash=$1 AND i.revoked_at IS NULL
      AND i.redeemed_at IS NULL AND i.expires_at>now()`, [tokenHash(accessToken.parse(token))])).rows[0];
    if (!row) throw new AccessError(410, "This invitation is invalid, expired, or no longer available.");
    assertActivationAllowed(row.role, invitationCompany(row));
    await companyFor(row.role, invitationCompany(row));
    return { email: row.email, role: row.role, companyName: row.company_name, expiresAt: row.expires_at };
  }
  async function activate(input: unknown, beforeActivation?: () => Promise<void>) {
    const value = z.object({ token: accessToken, displayName: z.string().trim().min(1).max(150), password: accessPassword, sms: customerSmsInput.optional() }).strict().parse(input);
    if (beforeActivation) {
      await inspect(value.token);
      await beforeActivation();
    }
    const hash = await bcrypt.hash(value.password, 12);
    const sms = await clientTransaction(async tx => {
      const row = (await tx.query("SELECT * FROM external_access_invitations WHERE token_hash=$1 FOR UPDATE", [tokenHash(value.token)])).rows[0];
      if (!row || row.revoked_at || row.redeemed_at || +row.expires_at <= Date.now()) throw new AccessError(410, "This invitation is invalid, expired, or no longer available.");
      const normalizedEmail = String(row.email).trim().toLowerCase();
      await lockEmail(tx, normalizedEmail);
      assertActivationAllowed(row.role, invitationCompany(row));
      const companyId = invitationCompany(row), company = await companyFor(row.role, companyId, tx);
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
      const identities = await findIdentityRows(normalizedEmail, tx);
      const reusableLegacy = assertNoBlockingIdentity(identities, row.role, companyId);
      let account: { rows: Array<{ id: number }> };
      if (reusableLegacy) {
        account = row.role === "carrier"
          ? await tx.query(
              `UPDATE carrier_portal_users
                 SET email=$2, password_hash=$3, carrier_id=$4, company_name=$5, client_contact_name=$6,
                     status='active', rejection_reason=NULL, client_email_verified_at=now(),
                     access_invited_at=now(), reviewed_by=$7, reviewed_at=now(), auth_version=COALESCE(auth_version,0)+1
               WHERE id=$1 RETURNING id`,
              [Number(reusableLegacy.id), normalizedEmail, hash, companyId, company.name, value.displayName, row.created_by],
            )
          : await tx.query(
              `UPDATE broker_portal_users
                 SET email=$2, password_hash=$3, broker_id=$4, company_name=$5, contact_name=$6,
                     disabled=false, verified_at=now(), access_invited_at=now(), auth_version=COALESCE(auth_version,0)+1
               WHERE id=$1 RETURNING id`,
              [Number(reusableLegacy.id), normalizedEmail, hash, companyId, company.name, value.displayName],
            );
      } else {
        account = row.role === "carrier"
          ? await tx.query(`INSERT INTO carrier_portal_users(email,password_hash,carrier_id,company_name,client_contact_name,status,
              client_email_verified_at,access_invited_at,reviewed_by,reviewed_at)
            VALUES($1,$2,$3,$4,$5,'active',now(),now(),$6,now()) RETURNING id`,
            [normalizedEmail, hash, companyId, company.name, value.displayName, row.created_by])
          : await tx.query(`INSERT INTO broker_portal_users(email,password_hash,broker_id,company_name,contact_name,phone,verified_at,access_invited_at)
            VALUES($1,$2,$3,$4,$5,'',now(),now()) RETURNING id`, [normalizedEmail, hash, companyId, company.name, value.displayName]);
      }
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
        const normalizedEmail = String(current.email).trim().toLowerCase();
        await lockEmail(tx, normalizedEmail);
        const identities = await findIdentityRows(normalizedEmail, tx);
        assertNoBlockingIdentity(identities, current.role, companyId);
        await tx.query(`UPDATE external_access_invitations SET email=$4,token_hash=$2,expires_at=now()+interval '48 hours',
          generation=generation+1,delivery_status='pending',created_by=$3 WHERE id=$1`, [id, tokenHash(token), staffId, normalizedEmail]);
      }
      await audit(tx, `invitation_${action === "resend" ? "resent" : "revoked"}`, current.role, companyId, staffId, id);
      const updated = (await tx.query("SELECT * FROM external_access_invitations WHERE id=$1", [id])).rows[0];
      return { ...updated, company_name: company.name };
    });
    return action === "resend" ? deliver(row, token) : { invitation: safeInvitation(row), deliverySent: false };
  }
  async function recovery(rawEmail: string) {
    const email = accessEmail.parse(rawEmail);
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
export async function reactivateExternal(role: AccessRole, id: number, staffId: string, authorize: (role: AccessRole, companyId: number) => Promise<void>) {
  await clientTransaction(async tx => {
    const row = (await tx.query(`SELECT * FROM ${accountTable(role)} WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!row) throw new AccessError(404, "Account not found.");
    const companyId = row.carrier_id ?? row.broker_id;
    await authorize(role, companyId);
    await companyFor(role, companyId, tx);
    const normalizedEmail = String(row.email || "").trim().toLowerCase();
    await lockEmail(tx, normalizedEmail);
    const realms = await credentialRealms(normalizedEmail, tx);
    if (realms.length > 1) {
      throw new AccessError(409, "This email has conflicting identities across account types. Resolve the duplicate identity before reactivating access.", {
        code: "CONFLICTING_IDENTITY",
        conflictType: "conflicting_identities",
      });
    }
    const verified = role === "carrier" ? Boolean(row.client_email_verified_at) : Boolean(row.verified_at);
    const isDisabled = role === "carrier" ? row.status === "suspended" : Boolean(row.disabled);
    if (!verified || !isDisabled) {
      throw new AccessError(409, "Only verified deactivated customer accounts can be reactivated.");
    }
    await tx.query(`UPDATE ${accountTable(role)} SET ${role === "carrier" ? "status='active'" : "disabled=false"},auth_version=COALESCE(auth_version,0)+1 WHERE id=$1`, [id]);
    await audit(tx, "account_reactivated", role, companyId, staffId, null, id);
  });
}
export const externalAccess = createExternalAccess();
export { safeInvitation, invitationSelect };
