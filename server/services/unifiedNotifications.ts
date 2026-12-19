import { createHash, randomUUID } from "node:crypto";
import { getApps } from "firebase-admin/app";
import { getMessaging, type Message } from "firebase-admin/messaging";
import { z } from "zod";
import { pool } from "../db";
import { ClientApiError, clientTransaction } from "./clientApiCommon";
import { smsActor, smsRecord } from "./sms";
import { authorizedBinding } from "./clientApiAuth";
import { resolveStaffPermissions } from "./staff-permissions";

export type NotificationPrincipal = {
  role: "staff" | "carrier" | "broker"; id: string; companyId?: number;
  version: number; binding: string;
};
export const principalKey = (p: Pick<NotificationPrincipal, "role" | "id">) => `${p.role}:${p.id}`;
export const sessionBinding = (session: string) => createHash("sha256").update(session).digest("hex");
const ownerColumn = (p: NotificationPrincipal) => p.role === "staff" ? "staff_user_id" : p.role === "carrier" ? "portal_user_id" : "broker_user_id";
export function webPushConfig(project: string | null) {
  const apiKey = process.env.PUSH_WEB_API_KEY?.trim();
  const appId = process.env.PUSH_WEB_APP_ID?.trim();
  const messagingSenderId = process.env.PUSH_WEB_SENDER_ID?.trim();
  const vapidKey = process.env.PUSH_WEB_VAPID_KEY?.trim();
  if (!project || !apiKey || !appId || !messagingSenderId || !vapidKey ||
      !/^\d+$/.test(messagingSenderId) || !appId.startsWith(`1:${messagingSenderId}:web:`) ||
      !/^[A-Za-z0-9_-]{87}$/.test(vapidKey)) return null;
  const key = Buffer.from(vapidKey, 'base64url');
  if (key.length !== 65 || key[0] !== 4) return null;
  return { projectId: project, apiKey, appId, messagingSenderId, vapidKey };
}
export function notificationRuntime() {
  const environment = process.env.PUSH_ENVIRONMENT;
  const project = process.env.PUSH_FIREBASE_PROJECT_ID;
  const valid = ["development", "production"].includes(environment || "") && !!project &&
    (environment !== "production" || process.env.NODE_ENV === "production");
  return { environment: valid ? environment! : "unconfigured", project: valid ? project! : null,
    enabled: valid && process.env.UNIFIED_NOTIFICATIONS_ENABLED === "true",
    live: valid && environment === "production" && process.env.UNIFIED_NOTIFICATIONS_ENABLED === "true" && process.env.NODE_ENV === "production" && process.env.UNIFIED_PUSH_LIVE_ENABLED === "true" &&
      getApps().some(app => app.options.projectId === project) };
}
export const safePushPreview = Object.freeze({
  title: "Trucking Pros Financial", body: "You have an account update. Sign in to review it.",
});
export function safeNotificationDestination(role: NotificationPrincipal["role"], value: unknown) {
  const fallback = role === "staff" ? "/profile?notifications=1" : role === "carrier" ? "/portal/notifications" : "/broker/preferences";
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") ||
      /[\\\u0000-\u001f]/.test(value)) return fallback;
  const parsed = new URL(value, "https://notification.invalid");
  if (parsed.origin !== "https://notification.invalid") return fallback;
  const allowed = role === "staff"
    ? /^\/(?:invoices|clients|brokers|portal-submissions|service-tickets|fuel-advance|sms-review|profile|chat|tasks)(?:\/|$)/
    : role === "carrier" ? /^\/portal(?:\/|$)/ : /^\/broker(?:\/|$)/;
  return allowed.test(parsed.pathname) ? parsed.pathname + parsed.search : fallback;
}

export async function unifiedDeviceStatus(p: NotificationPrincipal, installation: unknown) {
  const id = z.string().uuid().parse(installation);
  const runtime = notificationRuntime();
  const row = (await pool.query(`SELECT environment, firebase_project FROM client_push_tokens
    WHERE ${ownerColumn(p)}=$1 AND installation_id=$2 AND session_binding=$3 AND auth_version=$4 AND active`,
    [p.id, id, p.binding, p.version])).rows;
  return { registered: row.some(r => r.environment === runtime.environment && r.firebase_project === runtime.project) };
}
export async function registerUnifiedDevice(p: NotificationPrincipal, input: unknown) {
  const data = z.object({ token: z.string().trim().min(20).max(4096), platform: z.enum(["ios", "android", "web"]),
    principal: z.string().max(150), installationId: z.string().uuid(), registrationKey: z.string().max(100) }).strict().parse(input);
  if (data.principal !== principalKey(p) || data.registrationKey !== p.binding) throw new ClientApiError(409, "Account changed. Enable notifications again.");
  const runtime = notificationRuntime();
  if (!runtime.enabled) throw new ClientApiError(503, "Notifications are not configured for this environment.");
  return clientTransaction(async tx => {
    // Serializes first registrations as well as updates, including token transfer.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`push:${runtime.environment}:${data.token}`]);
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`devices:${principalKey(p)}`]);
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`installation:${runtime.environment}:${data.installationId}`]);
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`session:${p.binding}`]);
    if ((await tx.query("SELECT 1 FROM notification_revoked_bindings WHERE binding=$1", [p.binding])).rowCount) {
      throw new ClientApiError(401, "This session has signed out. Sign in again.");
    }
    const row = (await tx.query("SELECT * FROM client_push_tokens WHERE token=$1 FOR UPDATE", [data.token])).rows[0];
    const col = ownerColumn(p);
    if (row?.active && (String(row[col]) !== p.id || row.environment !== runtime.environment || row.firebase_project !== runtime.project)) {
      throw new ClientApiError(409, "This device is registered to another account or environment. Sign out first.");
    }
    const other = (await tx.query(`SELECT id FROM client_push_tokens WHERE installation_id=$1 AND environment=$2
      AND active AND (${col} IS NULL OR ${col}::text<>$3)`, [data.installationId, runtime.environment, p.id])).rows[0];
    if (other) throw new ClientApiError(409, "This installation belongs to another account. Sign out first.");
    const count = (await tx.query(`SELECT count(*)::int AS n FROM client_push_tokens WHERE ${col}=$1 AND active
      AND installation_id IS DISTINCT FROM $2::uuid`, [p.id, data.installationId])).rows[0].n;
    if (count >= 10 && !row?.active) throw new ClientApiError(409, "Maximum ten registered devices per account.");
    const ids = [p.role === "carrier" ? Number(p.id) : null, p.role === "staff" ? p.id : null, p.role === "broker" ? Number(p.id) : null];
    await tx.query(`UPDATE client_push_tokens SET active=false,updated_at=now()
      WHERE installation_id=$1 AND environment=$2 AND ${col}=$3 AND token<>$4`, [data.installationId, runtime.environment, p.id, data.token]);
    await tx.query(`INSERT INTO client_push_tokens(portal_user_id,staff_user_id,broker_user_id,token,platform,environment,firebase_project,session_binding,auth_version,installation_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(token) DO UPDATE SET
      portal_user_id=$1,staff_user_id=$2,broker_user_id=$3,platform=$5,environment=$6,firebase_project=$7,
      session_binding=$8,auth_version=$9,installation_id=$10,active=true,updated_at=now()`, [...ids, data.token, data.platform, runtime.environment, runtime.project, p.binding, p.version, data.installationId]);
    return { registered: true, deliveryEnabled: runtime.live };
  });
}
export async function unregisterUnifiedDevice(p: NotificationPrincipal, input: unknown) {
  const { token, principal, registrationKey } = z.object({ token: z.string().min(20).max(4096), principal: z.string(), registrationKey: z.string().max(100) }).strict().parse(input);
  if (principal !== principalKey(p) || registrationKey !== p.binding) throw new ClientApiError(409, "Account changed. Retry from the current account.");
  await pool.query(`UPDATE client_push_tokens SET active=false,updated_at=now()
    WHERE ${ownerColumn(p)}=$1 AND token=$2 AND session_binding=$3`, [p.id, token, p.binding]);
  return { registered: false };
}
export async function revokeSessionDevices(binding: string) {
  // Old installations without the additive migration still log out normally.
  // No live registration is possible until that migration is installed.
  const exists = await pool.query("SELECT 1 FROM information_schema.columns WHERE table_name='client_push_tokens' AND column_name='session_binding'");
  if (exists.rowCount) await clientTransaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`session:${binding}`]);
    await tx.query("INSERT INTO notification_revoked_bindings(binding) VALUES($1) ON CONFLICT DO NOTHING", [binding]);
    await tx.query("UPDATE client_push_tokens SET active=false,updated_at=now() WHERE session_binding=$1 AND active", [binding]);
  });
}
export async function unifiedInbox(p: NotificationPrincipal, pageValue: unknown = 1) {
  const page = z.coerce.number().int().min(1).max(100000).parse(pageValue);
  const staff = p.role === "staff", table = staff ? "notifications" : "client_notifications";
  const col = staff ? "user_id" : ownerColumn(p);
  const companyScope = staff ? "" : ` AND ${p.role === "carrier" ? "carrier_id" : "broker_id"}=$3`;
  const result = await pool.query(`SELECT id,title,${staff ? "message AS body,read" : "body,read_at IS NOT NULL AS read"},
    ${staff ? "action_url" : "destination"} AS destination,created_at AS "createdAt",acknowledged_at AS "acknowledgedAt"
    FROM ${table} WHERE ${col}=$1${companyScope} ORDER BY created_at DESC,id DESC LIMIT 15 OFFSET $2`,
    staff ? [p.id, (page - 1) * 15] : [p.id, (page - 1) * 15, p.companyId]);
  const counts = (await pool.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE ${staff ? "NOT read" : "read_at IS NULL"})::int AS unread
    FROM ${table} WHERE ${col}=$1${staff ? "" : ` AND ${p.role === "carrier" ? "carrier_id" : "broker_id"}=$2`}`,
    staff ? [p.id] : [p.id, p.companyId])).rows[0];
  return { items: result.rows.map(row => ({ ...row, destination: safeNotificationDestination(p.role, row.destination) })), ...counts, page };
}
export async function updateUnifiedRead(p: NotificationPrincipal, id: number | null, acknowledge = false) {
  const staff = p.role === "staff", table = staff ? "notifications" : "client_notifications", col = staff ? "user_id" : ownerColumn(p);
  const result = await pool.query(`UPDATE ${table} SET ${staff ? "read=true" : "read_at=COALESCE(read_at,now())"}
    ${acknowledge ? ",acknowledged_at=COALESCE(acknowledged_at,now())" : ""}
    WHERE ${col}=$1 AND ($2::int IS NULL OR id=$2)${staff ? "" : ` AND ${p.role === "carrier" ? "carrier_id" : "broker_id"}=$3`} RETURNING id`,
    staff ? [p.id, id] : [p.id, id, p.companyId]);
  if (id && !result.rowCount) throw new ClientApiError(404, "Notification not found.");
  return { success: true };
}
export async function notificationPreference(p: NotificationPrincipal, value?: boolean) {
  if (value !== undefined) await pool.query(`INSERT INTO notification_channel_preferences(principal,push_enabled) VALUES($1,$2)
    ON CONFLICT(principal) DO UPDATE SET push_enabled=$2,updated_at=now()`, [principalKey(p), value]);
  const row = (await pool.query("SELECT push_enabled FROM notification_channel_preferences WHERE principal=$1", [principalKey(p)])).rows[0];
  return { pushEnabled: row?.push_enabled ?? true };
}

/** Project committed inboxes, including existing SMS alerts, without touching producers.
 * Anti-joins, not ID watermarks, retain late commits and replay safely.
 */
export async function projectExistingInboxes() {
  const runtime = notificationRuntime();
  if (!runtime.enabled) return false;
  return clientTransaction(async tx => {
    const records = (await tx.query(`SELECT * FROM (
      SELECT 'staff/'||n.id AS source_key,'staff' AS role,n.user_id::text AS owner,n.action_url AS destination,n.created_at
        FROM notifications n
      UNION ALL SELECT 'customer/'||n.id,CASE WHEN n.broker_user_id IS NULL THEN 'carrier' ELSE 'broker' END,
        COALESCE(n.portal_user_id,n.broker_user_id)::text,n.destination,n.created_at FROM client_notifications n
      ) s WHERE NOT EXISTS(SELECT 1 FROM notification_projection_receipts r WHERE r.source_key=s.source_key)
      ORDER BY created_at,source_key LIMIT 100`)).rows;
    for (const source of records) {
      const inserted = await tx.query("INSERT INTO notification_projection_receipts(source_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING source_key", [source.source_key]);
      if (!inserted.rowCount) continue;
      const p = { role: source.role, id: source.owner, version: 0, binding: "" } as NotificationPrincipal;
      const col = ownerColumn(p);
      await tx.query(`INSERT INTO client_push_deliveries(dedupe_key,token_id,title,body,unified,environment,source_key,destination)
        SELECT $1::text||'/'||t.id,t.id,$2::text,$3::text,true,$4::text,$1::text,$5::text FROM client_push_tokens t
        WHERE t.${col}=$6 AND t.active AND t.environment=$4::text AND t.firebase_project=$7::text
        AND NOT EXISTS(SELECT 1 FROM notification_channel_preferences WHERE principal=$8 AND NOT push_enabled)
        ON CONFLICT(dedupe_key) DO NOTHING`,
      [source.source_key, safePushPreview.title, safePushPreview.body, runtime.environment,
        safeNotificationDestination(p.role, source.destination), source.owner, runtime.project, principalKey(p)]);
    }
    return records.length > 0;
  });
}

async function deliveryOwner(job: any) {
  const t = (await pool.query("SELECT * FROM client_push_tokens WHERE id=$1 AND active", [job.token_id])).rows[0];
  const runtime = notificationRuntime();
  if (!t || t.environment !== runtime.environment || t.firebase_project !== runtime.project) return null;
  let p: NotificationPrincipal;
  if (t.staff_user_id) {
    const user = (await pool.query("SELECT * FROM users WHERE id=$1 AND status='active'", [t.staff_user_id])).rows[0];
    if (!user) return null;
    p = { role: "staff", id: user.id, version: 0, binding: t.session_binding };
    const n = (await pool.query("SELECT * FROM notifications WHERE id=$1 AND user_id=$2", [job.source_key.split("/")[1], user.id])).rows[0];
    if (!n) return null;
    if (n.entity_type === "sms_review") {
      if (!["admin", "manager"].includes(user.role)) return null;
      try { await smsActor(user.id, "carrier"); await smsActor(user.id, "broker"); }
      catch { return null; }
    }
    if (["carrier", "broker"].includes(n.entity_type) && n.entity_id) {
      try { await smsRecord(pool, n.entity_type, n.entity_id, await smsActor(user.id, n.entity_type)); }
      catch { return null; }
    }
    if (["invoice", "carrier_submission", "portal_chat"].includes(n.entity_type) && n.entity_id) {
      const permissions = await resolveStaffPermissions(user, async id => {
        const rows = (await pool.query("SELECT permission,granted FROM user_permissions WHERE user_id=$1", [id])).rows;
        return rows.length ? rows.filter(r => r.granted).map(r => r.permission).concat(rows.every(r => !r.granted) ? ["__none__"] : []) : [];
      });
      if (!permissions.some(module => ["invoices", "factoring", "carriers"].includes(module))) return null;
      const record = (await pool.query(n.entity_type === "invoice"
        ? "SELECT COALESCE(i.assigned_to,c.assigned_processor) AS owner FROM invoices i JOIN clients c ON c.id=i.client_id WHERE i.id=$1"
        : "SELECT c.assigned_processor AS owner FROM carrier_submissions s JOIN clients c ON c.id=s.carrier_id WHERE s.id=$1", [n.entity_id])).rows[0];
      if (!record || (!["admin", "manager"].includes(user.role) && record.owner !== user.id)) return null;
    }
  } else {
    const carrier = !!t.portal_user_id, col = carrier ? "portal_user_id" : "broker_user_id";
    const u = (await pool.query(`SELECT * FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE id=$1`, [t[col]])).rows[0];
    if (!u || (carrier ? u.status !== "active" || !u.client_email_verified_at : u.disabled || !u.verified_at) || u.auth_version !== t.auth_version) return null;
    if (carrier && !await authorizedBinding(u)) return null;
    if (!carrier && !(await pool.query(`SELECT 1 FROM brokers b WHERE b.id=$1 AND b.status='active' AND
      ($2::boolean OR (lower(btrim(b.email))=$3 AND (SELECT count(*) FROM brokers WHERE lower(btrim(email))=$3)=1))`,
    [u.broker_id, !!u.access_invited_at, u.email])).rowCount) return null;
    p = { role: carrier ? "carrier" : "broker", id: String(u.id), companyId: carrier ? u.carrier_id : u.broker_id, version: u.auth_version, binding: t.session_binding };
    const n = (await pool.query(`SELECT * FROM client_notifications WHERE id=$1 AND ${col}=$2 AND ${carrier ? "carrier_id" : "broker_id"}=$3`,
      [job.source_key.split("/")[1], p.id, p.companyId])).rows[0];
    if (!n) return null;
  }
  if (!(await notificationPreference(p)).pushEnabled) return null;
  // Registrations are session-bound and expire with the cookie/session, even if
  // an offline device could not explicitly unregister before another login.
  if (p.role === "broker" && t.session_binding?.startsWith("broker:")) {
    const valid = await pool.query("SELECT 1 FROM broker_portal_sessions WHERE token_hash=$1 AND portal_user_id=$2 AND expires_at>now()", [t.session_binding.slice(7), p.id]);
    return valid.rowCount ? { token: t.token, p } : null;
  }
  const sessions = await pool.query("SELECT sess FROM sessions WHERE encode(sha256(sid::bytea),'hex')=$1 AND expire>now()", [t.session_binding]);
  if (!sessions.rowCount) return null;
  const session = sessions.rows[0].sess;
  if (p.role === "staff" ? session.user?.id !== p.id :
    session.externalUser?.role !== p.role || String(session.externalUser?.id) !== p.id) return null;
  return { token: t.token, p };
}
export async function deliverUnifiedPush(send?: (message: Message) => Promise<string>) {
  const runtime = notificationRuntime();
  if (!runtime.enabled || (!send && !runtime.live)) return false;
  const lease = randomUUID();
  await pool.query(`UPDATE client_push_deliveries SET state='failed',lease_token=NULL,last_error_code='LEASE_EXHAUSTED'
    WHERE unified AND environment=$1 AND state='sending' AND attempts>=5 AND claimed_at<now()-interval '2 minutes'`, [runtime.environment]);
  const job = (await pool.query(`WITH candidate AS (
    SELECT id FROM client_push_deliveries WHERE unified AND environment=$1 AND attempts<5 AND
    ((state='queued' AND next_attempt_at<=now()) OR (state='sending' AND claimed_at<now()-interval '2 minutes'))
    ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE client_push_deliveries d SET state='sending',lease_token=$2,claimed_at=now(),attempts=attempts+1
    FROM candidate c WHERE d.id=c.id RETURNING d.*`, [runtime.environment, lease])).rows[0];
  if (!job) return false;
  const finish = (state: string, code: string | null) => pool.query(`WITH finished AS (UPDATE client_push_deliveries SET state=$1::text,last_error_code=$2,
    accepted_at=CASE WHEN $1::text='sent' THEN now() ELSE accepted_at END,lease_token=NULL,claimed_at=NULL,
    next_attempt_at=now()+interval '1 minute'*LEAST(60,power(2,attempts)) WHERE id=$3 AND lease_token=$4 RETURNING id)
    INSERT INTO notification_delivery_attempts(delivery_id,lease_token,outcome,error_code)
    SELECT id,$4::uuid,$1::text,$2::text FROM finished ON CONFLICT(lease_token) DO NOTHING`, [state, code, job.id, lease]);
  try {
    const owner = await deliveryOwner(job);
    if (!owner) { await finish("skipped", "RECIPIENT_NO_LONGER_AUTHORIZED"); return true; }
    const collapse = createHash("sha256").update(job.dedupe_key).digest("hex");
    await (send ?? (message => getMessaging(getApps().find(app => app.options.projectId === runtime.project)!).send(message)))({
      token: owner.token, notification: safePushPreview,
      data: { eventId: job.source_key, destination: safeNotificationDestination(owner.p.role, job.destination), principal: principalKey(owner.p) },
      android: { collapseKey: collapse, ttl: 3600000 },
      apns: { headers: { "apns-collapse-id": collapse }, payload: { aps: { sound: "default" } } },
      webpush: { headers: { TTL: "3600" }, notification: { tag: collapse }, fcmOptions: undefined },
    });
    await finish("sent", null); // Provider acceptance, never read/acknowledged.
  } catch (error: any) {
    const invalid = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(error?.code);
    if (invalid) await pool.query("UPDATE client_push_tokens SET active=false WHERE id=$1", [job.token_id]);
    await finish(invalid ? "skipped" : job.attempts >= 5 ? "failed" : "queued", invalid ? "INVALID_DEVICE_TOKEN" : "PUSH_DELIVERY_FAILED");
  }
  return true;
}
