import bcrypt from "bcryptjs";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { clientTransaction } from "./clientApiCommon";
import { sendEmail } from "../emailService";
import { wrapEmail, escapeEmailHtml } from "../emailTemplate.js";
import { publicAppUrl } from "./publicAppUrl";
import { AccessError, accessPassword, accessToken, newToken, tokenHash, isAccessEmailDeliveryEnabled } from "./externalAccess";

type Queryable = Pick<PoolClient, "query">;
export type StaffAccessSender = (data: { to: string; token: string; firstName: string }) => Promise<boolean>;

/** Lifecycle records go to the audit ledger, which the activity feed cannot clear. */
export async function auditStaffAccount(eventType: string, userId: string, actorId: string | null,
  details: Record<string, unknown> = {}, tx: Queryable = pool) {
  await tx.query(`INSERT INTO event_ledger(entity_type,entity_id,event_type,actor_type,actor_id,payload_json)
    VALUES('user',0,$1,$2,$3,$4)`,
  [eventType, actorId ? "user" : "system", actorId ?? "system", JSON.stringify({ userId, ...details })]);
}

/** Ends every way an account is currently signed in or could finish signing up. */
export async function revokeStaffAccess(userId: string, tx: Queryable = pool) {
  await tx.query("DELETE FROM sessions WHERE sess->'user'->>'id'=$1", [userId]);
  await tx.query("UPDATE staff_invitations SET revoked_at=now() WHERE user_id=$1 AND redeemed_at IS NULL AND revoked_at IS NULL", [userId]);
  await tx.query("UPDATE client_push_tokens SET active=false WHERE staff_user_id=$1", [userId]);
}

/**
 * "Delete" keeps the row so invoices, messages and audit history still name the person.
 * The email is released for reuse and survives in the audit ledger.
 */
export async function removeStaffAccount(userId: string, actorId: string) {
  return clientTransaction(async tx => {
    const user = (await tx.query("SELECT email,first_name,last_name,role,status FROM users WHERE id=$1 FOR UPDATE", [userId])).rows[0];
    if (!user || user.status === "deleted") throw new AccessError(404, "Account not found.");
    await tx.query("UPDATE users SET status='deleted',email=NULL,password=NULL,updated_at=now() WHERE id=$1", [userId]);
    await revokeStaffAccess(userId, tx);
    await auditStaffAccount("staff_account_deleted", userId, actorId,
      { email: user.email, name: `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim(), role: user.role }, tx);
  });
}

/** Atomic across hosts: only the statement that flips an account records and revokes it. */
export async function expireStaffAccounts(): Promise<string[]> {
  return clientTransaction(async tx => {
    const rows = (await tx.query(`UPDATE users SET status='inactive',updated_at=now()
      WHERE status='active' AND access_expires_at<=now() RETURNING id,access_expires_at`)).rows;
    for (const row of rows) {
      await revokeStaffAccess(row.id, tx);
      await auditStaffAccount("staff_access_expired", row.id, null, { expiredAt: row.access_expires_at }, tx);
    }
    return rows.map(row => row.id as string);
  });
}

export function startStaffAccessExpiry() {
  const run = () => void expireStaffAccounts().catch(error => console.error("[staff-access] expiry failed:", error?.code ?? error?.name));
  run();
  setInterval(run, 60_000).unref();
}

export const sendStaffInvitation: StaffAccessSender = async ({ to, token, firstName }) => {
  if (!isAccessEmailDeliveryEnabled()) return false;
  const link = publicAppUrl("/staff-invite");
  if (!link) return false;
  const url = new URL(link);
  url.hash = new URLSearchParams({ token }).toString();
  const subject = "Your FactorFlux invitation";
  return sendEmail({
    to, subject,
    idempotencyKey: `staff-invitation/${tokenHash(token).slice(0, 32)}`,
    text: `Hi ${firstName},\nSet your FactorFlux password:\n${url.href}\nThis single-use link expires in 48 hours.`,
    html: wrapEmail(subject, `<p>Hi ${escapeEmailHtml(firstName)},</p><p><a href="${escapeEmailHtml(url.href)}">Set your password</a></p><p>This private single-use link expires in 48 hours. Ignore this email if unexpected.</p>`),
    // Never keep the link in the staff-visible email log or retry payload.
    emailLog: { templateName: "staff_invitation", sensitive: true },
  });
};

export function createStaffAccess(send: StaffAccessSender = sendStaffInvitation) {
  const open = `SELECT i.id AS invitation_id,u.id,u.email,u.first_name,i.expires_at FROM staff_invitations i
    JOIN users u ON u.id=i.user_id WHERE i.token_hash=$1 AND i.redeemed_at IS NULL AND i.revoked_at IS NULL
    AND i.expires_at>now() AND u.status='active' AND (u.access_expires_at IS NULL OR u.access_expires_at>now())`;
  const unavailable = () => new AccessError(410, "This invitation is invalid, expired, or no longer available.");

  /** Issues (or reissues) a link for an active account that has not set a password. */
  async function invite(userId: string, staffId: string) {
    const token = newToken();
    const row = await clientTransaction(async tx => {
      const user = (await tx.query(`SELECT id,email,first_name,password,status,access_expires_at FROM users WHERE id=$1 FOR UPDATE`, [userId])).rows[0];
      if (!user) throw new AccessError(404, "Account not found.");
      if (user.password || user.status !== "active" || (user.access_expires_at && +user.access_expires_at <= Date.now())) {
        throw new AccessError(409, "Only an active account that has not set a password can be invited.");
      }
      await tx.query("UPDATE staff_invitations SET revoked_at=now() WHERE user_id=$1 AND redeemed_at IS NULL AND revoked_at IS NULL", [userId]);
      const created = (await tx.query(`INSERT INTO staff_invitations(user_id,token_hash,created_by,expires_at)
        VALUES($1,$2,$3,now()+interval '48 hours') RETURNING id`, [userId, tokenHash(token), staffId])).rows[0];
      await auditStaffAccount("staff_invitation_issued", userId, staffId, { invitationId: created.id }, tx);
      return { ...user, invitationId: created.id };
    });
    let sent = false;
    try { sent = await send({ to: row.email, token, firstName: row.first_name || "there" }); } catch { /* Never log links. */ }
    await pool.query("UPDATE staff_invitations SET delivery_status=$2 WHERE id=$1", [row.invitationId, sent ? "sent" : "failed"]);
    return { invitationSent: sent };
  }
  async function inspect(token: string) {
    const row = (await pool.query(open, [tokenHash(accessToken.parse(token))])).rows[0];
    if (!row) throw unavailable();
    return { email: row.email as string, firstName: row.first_name as string, expiresAt: row.expires_at };
  }
  async function accept(token: string, password: string) {
    const hash = tokenHash(accessToken.parse(token));
    const passwordHash = await bcrypt.hash(accessPassword.parse(password), 12);
    await clientTransaction(async tx => {
      const row = (await tx.query(`${open} FOR UPDATE OF i,u`, [hash])).rows[0];
      if (!row) throw unavailable();
      await tx.query("UPDATE users SET password=$2,auth_type='local',verified=true,updated_at=now() WHERE id=$1", [row.id, passwordHash]);
      await tx.query("UPDATE staff_invitations SET redeemed_at=now() WHERE id=$1", [row.invitation_id]);
      await auditStaffAccount("staff_invitation_accepted", row.id, row.id, { invitationId: row.invitation_id }, tx);
    });
    return { success: true, message: "Your password is set. Sign in to continue." };
  }
  /** Invitation state for the agent table. */
  async function pending() {
    const rows = (await pool.query(`SELECT DISTINCT ON (i.user_id) i.user_id,i.expires_at,i.revoked_at FROM staff_invitations i
      JOIN users u ON u.id=i.user_id AND u.password IS NULL ORDER BY i.user_id,i.id DESC`)).rows;
    return new Map<string, "pending" | "expired">(rows.map(row => [row.user_id, row.revoked_at || +row.expires_at <= Date.now() ? "expired" : "pending"]));
  }
  return { invite, inspect, accept, pending };
}
export const staffAccess = createStaffAccess();
