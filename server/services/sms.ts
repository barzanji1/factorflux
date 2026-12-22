import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, workerPool } from "../db";
import { resolveStaffPermissions } from "./staff-permissions";
import { mergeSmsStatus, normalizeSmsPhone, smsDraft, smsKeyword, smsSegments, smsTemplates, type SmsEntity } from "../../shared/sms";
import { isSmsPhoneAllowlisted, smsConfig, smsPublicReadiness, twilioCreate, type SmsConfig } from "./smsPolicy";

type Q = Pick<PoolClient, "query">;
export type SmsActor = { id: string; role: string; privileged: boolean };
const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function smsTransaction<T>(fn: (q: PoolClient) => Promise<T>, targetPool: typeof pool = pool) {
  const q = await targetPool.connect();
  try { await q.query("BEGIN"); const result = await fn(q); await q.query("COMMIT"); return result; }
  catch (error) { await q.query("ROLLBACK"); throw error; } finally { q.release(); }
}
export async function smsActor(id: string, entityType?: SmsEntity, q: Q = pool): Promise<SmsActor> {
  const result = await q.query("SELECT id,role,status FROM users WHERE id=$1", [id]);
  const user = result.rows[0];
  if (!user || user.status !== "active" || !["admin", "manager", "employee"].includes(user.role)) return fail(403, "Active staff access required");
  if (entityType && user.role !== "admin") {
    const permissions = await resolveStaffPermissions(user, async () => {
      const rows = await q.query("SELECT permission,granted FROM user_permissions WHERE user_id=$1", [id]);
      const granted = rows.rows.filter(r => r.granted).map(r => r.permission);
      return rows.rowCount && !granted.length ? ["__none__"] : granted;
    });
    if (!permissions.includes(entityType === "carrier" ? "carriers" : "brokers")) fail(403, "This module is not authorized");
  }
  return { id, role: user.role, privileged: ["admin", "manager"].includes(user.role) };
}
export async function smsRecord(q: Q, type: SmsEntity, id: number, actor: SmsActor) {
  const table = type === "carrier" ? "clients" : "brokers";
  const result = await q.query(`SELECT id,name,phone,contact_person,assigned_processor,status,${type === "carrier" ? "owners" : "'[]'::jsonb AS owners"} FROM ${table} WHERE id=$1`, [id]);
  const row = result.rows[0];
  if (!row) return fail(404, "Company not found");
  if (!actor.privileged && row.assigned_processor !== actor.id) fail(403, "Company is not assigned to you");
  return row;
}
export async function smsContacts(q: Q, type: SmsEntity, id: number, row: any) {
  const contacts: Array<{ key: string; name: string; phone: string }> = [];
  const add = (key: string, name: string, phone: string) => {
    const normalized = normalizeSmsPhone(phone || "");
    if (normalized) contacts.push({ key, name, phone: normalized });
  };
  if (row.status === "active") add("primary", row.contact_person || row.name, row.phone);
  if (type === "carrier" && row.status === "active" && Array.isArray(row.owners)) {
    for (const owner of row.owners) {
      const name = [owner.firstName, owner.lastName].filter(v => typeof v === "string").join(" ").trim();
      if (name && typeof owner.phone === "string") add(`owner:${hash([name, owner.phone]).slice(0, 32)}`, name, owner.phone);
    }
  }
  if (type === "broker" && row.status === "active") {
    const branches = await q.query("SELECT id,branch_name,contact_name,phone FROM broker_branches WHERE broker_id=$1 AND status='active' ORDER BY id", [id]);
    for (const b of branches.rows) add(`branch:${b.id}`, b.contact_name || b.branch_name, b.phone);
  }
  if (row.status === "active") {
    const carrier = type === "carrier";
    const representatives = await q.query(`SELECT id,phone,${carrier ? "client_contact_name" : "contact_name"} AS name
      FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE ${carrier ? "carrier_id" : "broker_id"}=$1
      AND ${carrier ? "status='active'" : "NOT disabled AND verified_at IS NOT NULL"} ORDER BY id`, [id]);
    for (const representative of representatives.rows) add(`portal:${representative.id}`, representative.name || "Customer representative", representative.phone);
  }
  return contacts;
}
async function audit(q: Q, config: SmsConfig, actorId: string | null, action: string, messageId: string | null, data: unknown) {
  await q.query("INSERT INTO sms_events(id,environment,message_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5,$6)", [randomUUID(), config.environment, messageId, actorId, action, JSON.stringify(data)]);
}
async function phoneLock(q: Q, config: SmsConfig, phone: string) {
  await q.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`tpf-sms:${config.environment}:${phone}`]);
}
async function suppressProviderOptOut(q: Q, config: SmsConfig, phone: string) {
  await q.query(`INSERT INTO sms_suppressions(id,environment,phone,state,reason) VALUES($1,$2,$3,'suppressed','provider_stop')
    ON CONFLICT(environment,phone) DO UPDATE SET state='suppressed',reason='provider_stop',updated_at=now()`, [randomUUID(), config.environment, phone]);
  await q.query("UPDATE sms_consents SET state='revoked',withdrawn_at=now(),updated_at=now() WHERE environment=$1 AND phone=$2", [config.environment, phone]);
}
async function allowed(q: Q, config: SmsConfig, _type: SmsEntity, _id: number, contact: { key: string; phone: string; name: string }) {
  const suppressed = await q.query(
    "SELECT 1 FROM sms_suppressions WHERE environment=$1 AND phone=$2 AND state='suppressed'",
    [config.environment, contact.phone],
  );
  if (suppressed.rowCount) {
    fail(409, "Recipient is opted out or suppressed");
  }
}
async function completedPayout(q: Q, type: SmsEntity, id: number, payoutId?: number | null) {
  if (type !== "carrier" || !payoutId) fail(400, "Select a completed carrier payout");
  const result = await q.query(`SELECT p.id,i.invoice_number FROM payouts p JOIN invoices i ON i.id=p.invoice_id
    WHERE p.id=$1 AND p.client_id=$2 AND i.client_id=$2 AND p.advance_paid_at IS NOT NULL
    AND p.payment_status IN ('advance_paid','reserve_pending','reserve_released','complete')`, [payoutId, id]);
  if (!result.rowCount) fail(409, "Funding completion requires a verified completed payment, not an invoice status");
  return result.rows[0];
}
export async function listSms(type: SmsEntity, id: number, actor: SmsActor, page = 1, config = smsConfig()) {
  const row = await smsRecord(pool, type, id, actor);
  const contacts = await smsContacts(pool, type, id, row);
  const consents = await pool.query(
    `SELECT contact_key,phone,contact_name,state,source,disclosure_version,consented_at,withdrawn_at,user_id,user_role
     FROM sms_consents WHERE environment=$1 AND entity_type=$2 AND entity_id=$3`,
    [config.environment, type, id],
  );
  const suppressions = await pool.query("SELECT phone FROM sms_suppressions WHERE environment=$1 AND state='suppressed' AND phone=ANY($2::text[])", [config.environment, contacts.map(c => c.phone)]);
  const messages = await pool.query("SELECT id,body,direction,status,contact_name,phone,actor_id,created_at FROM sms_messages WHERE environment=$1 AND entity_type=$2 AND entity_id=$3 ORDER BY created_at DESC,id DESC LIMIT 15 OFFSET $4", [config.environment, type, id, (page - 1) * 15]);
  const count = await pool.query("SELECT count(*)::int total FROM sms_messages WHERE environment=$1 AND entity_type=$2 AND entity_id=$3", [config.environment, type, id]);
  const payouts = type === "carrier" ? await pool.query(`SELECT p.id,p.invoice_id AS "invoiceId",i.invoice_number AS "invoiceNumber" FROM payouts p JOIN invoices i ON i.id=p.invoice_id
    WHERE p.client_id=$1 AND i.client_id=$1 AND p.advance_paid_at IS NOT NULL AND p.payment_status IN ('advance_paid','reserve_pending','reserve_released','complete')
    ORDER BY p.advance_paid_at DESC LIMIT 50`, [id]) : { rows: [] };

  const suppressedSet = new Set(suppressions.rows.map(r => String(r.phone)));
  const isQualifyingGrant = (r: any, isPortal: boolean, key: string) => {
    if (!r || r.state !== "granted" || !r.consented_at || !r.user_id) return false;
    if (!String(r.source || "").trim() || !String(r.disclosure_version || "").trim()) return false;
    if (r.withdrawn_at && +new Date(r.consented_at) <= +new Date(r.withdrawn_at)) return false;
    if (isPortal) return r.user_role === type && String(r.user_id) === key.slice("portal:".length);
    return true;
  };

  // Map active portal representatives' verified SMS opt-ins by normalized phone for same-company sync.
  const portalConsentByPhone = new Map<string, { row: any; repName: string }>();
  for (const c of contacts) {
    if (!c.key.startsWith("portal:") || suppressedSet.has(c.phone)) continue;
    const match = consents.rows.find(r => r.contact_key === c.key && r.phone === c.phone);
    if (match && isQualifyingGrant(match, true, c.key) && ["invitation_activation", "customer_preferences"].includes(match.source)) {
      if (!portalConsentByPhone.has(c.phone)) portalConsentByPhone.set(c.phone, { row: match, repName: c.name });
    }
  }

  return {
    contacts: contacts.map(c => {
      const isPortal = c.key.startsWith("portal:");
      const suppressed = suppressedSet.has(c.phone);
      const direct = consents.rows.find(r => r.contact_key === c.key && r.phone === c.phone && (isPortal || r.contact_name === c.name));
      const directGranted = !suppressed && isQualifyingGrant(direct, isPortal, c.key);
      const directRevoked = direct?.state === "revoked";
      const inherited = !suppressed && !directGranted && !directRevoked && !isPortal ? portalConsentByPhone.get(c.phone) : undefined;
      const effective = directGranted ? direct : inherited?.row;
      const consent: "granted" | "revoked" | "none" = suppressed ? "revoked" : "granted";
      const consentStatus: "consent_verified" | "consent_required" | "opted_out" =
        suppressed ? "opted_out" : "consent_verified";
      const staffStatus: "consent_verified" | "consent_required" | "opted_out" | "delivery_unavailable" =
        suppressed ? "opted_out"
          : config.liveEnabled ? "consent_verified" : "delivery_unavailable";
      return {
        ...c,
        primary: c.key === "primary",
        consent,
        suppressed,
        consentStatus,
        staffStatus,
        consentOrigin: effective ? (["invitation_activation", "customer_preferences"].includes(effective.source) ? "portal" : "manual") : null,
        consentSource: effective?.source ?? direct?.source ?? null,
        disclosureVersion: effective?.disclosure_version ?? direct?.disclosure_version ?? null,
        consentedAt: effective?.consented_at ?? null,
        withdrawnAt: direct?.withdrawn_at ?? null,
        consentScope: effective ? "TPF operational SMS" : null,
        verifiedByRepresentative: inherited ? inherited.repName : null,
      };
    }),
    items: messages.rows,
    completedPayouts: payouts.rows,
    total: count.rows[0].total,
    page,
    pageSize: 15,
    canManageConsent: actor.privileged,
    config: { liveEnabled: config.liveEnabled, message: config.message, readiness: smsPublicReadiness(config) },
    templates: smsTemplates,
  };
}
export const consentInput = z.object({
  contactKey: z.string().max(80), state: z.enum(["granted", "revoked"]),
  source: z.string().trim().min(3).max(200), evidence: z.string().trim().min(10).max(2000),
  disclosureVersion: z.string().trim().min(1).max(100), affirmed: z.literal(true),
}).strict();
export async function saveSmsConsent(type: SmsEntity, id: number, actor: SmsActor, raw: unknown, config = smsConfig()) {
  const input = consentInput.parse(raw);
  if (!actor.privileged) fail(403, "A manager or administrator must document consent");
  return smsTransaction(async q => {
    const row = await smsRecord(q, type, id, actor);
    const contact = (await smsContacts(q, type, id, row)).find(c => c.key === input.contactKey) || fail(400, "Select an active registered contact");
    if (contact.key.startsWith("portal:") && input.state === "granted") fail(409, "This representative must manage their own SMS consent in their customer account");
    await phoneLock(q, config, contact.phone);
    // A staff checkbox cannot override a brand-wide STOP. A START from the
    // recipient removes suppression, but still requires fresh documented consent.
    if (input.state === "granted") {
      const stopped = await q.query("SELECT 1 FROM sms_suppressions WHERE environment=$1 AND phone=$2 AND state='suppressed'", [config.environment, contact.phone]);
      if (stopped.rowCount) fail(409, "Recipient opted out. Staff cannot override STOP; recipient must first opt in through the approved sender");
    } else {
      await q.query(`INSERT INTO sms_suppressions(id,environment,phone,state,reason) VALUES($1,$2,$3,'suppressed','manual_revocation')
        ON CONFLICT(environment,phone) DO UPDATE SET state='suppressed',reason='manual_revocation',updated_at=now()`, [randomUUID(), config.environment, contact.phone]);
      await q.query("UPDATE sms_consents SET state='revoked',withdrawn_at=now(),updated_at=now() WHERE environment=$1 AND phone=$2", [config.environment, contact.phone]);
    }
    await q.query(`INSERT INTO sms_consents(id,environment,entity_type,entity_id,contact_key,phone,contact_name,state,evidence,user_id,user_role,source,disclosure_version,consented_at,withdrawn_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'staff',$11,$12,CASE WHEN $8='granted' THEN now() END,CASE WHEN $8='revoked' THEN now() END)
      ON CONFLICT(environment,entity_type,entity_id,contact_key,phone) DO UPDATE SET state=excluded.state,evidence=excluded.evidence,contact_name=excluded.contact_name,
      user_id=excluded.user_id,user_role=excluded.user_role,source=excluded.source,disclosure_version=excluded.disclosure_version,
      consented_at=CASE WHEN $8='granted' THEN now() ELSE sms_consents.consented_at END,withdrawn_at=excluded.withdrawn_at,updated_at=now()`,
    [randomUUID(), config.environment, type, id, contact.key, contact.phone, contact.name, input.state, JSON.stringify({ ...input, actorId: actor.id, scope: "TPF operational SMS", recordedAt: new Date().toISOString() }), actor.id, input.source, input.disclosureVersion]);
    await audit(q, config, actor.id, `consent_${input.state}`, null, { entityType: type, entityId: id, phone: contact.phone, ...input });
    return { saved: true };
  });
}
// A preparation is durable and single-use via its idempotent message ID. It
// binds the exact authorized contact, number and content, never a mutable UI draft.
export async function prepareSms(type: SmsEntity, id: number, actor: SmsActor, raw: unknown, config = smsConfig()) {
  const input = smsDraft.parse(raw);
  const template = smsTemplates.find(t => t.id === input.template) || fail(400, "Unknown template");
  if ("disabled" in template && template.disabled) fail(409, template.reason);
  if (!config.liveEnabled) fail(503, config.message);
  return smsTransaction(async q => {
    const row = await smsRecord(q, type, id, actor);
    const contact = (await smsContacts(q, type, id, row)).find(c => c.key === input.contactKey) || fail(400, "Select an active registered contact");
    await phoneLock(q, config, contact.phone);
    await allowed(q, config, type, id, contact);
    if (!isSmsPhoneAllowlisted(config, contact.phone)) {
      console.warn("[sms] TEST_ALLOWLIST_BLOCKED", { stage: "prepare", entityType: type, entityId: id, contactKey: contact.key });
      fail(409, "TEST_ALLOWLIST_BLOCKED: Recipient is not in SMS_TEST_ALLOWLIST");
    }
    const payout = input.template === "funding_completed" ? await completedPayout(q, type, id, input.payoutId) : null;
    const token = randomUUID();
    const body = payout ? input.body.replaceAll("{{invoiceNumber}}", payout.invoice_number) : input.body;
    if (/\{\{[^}]+\}\}/.test(body) || body.length > 1200) fail(400, "Resolve message placeholders before confirming");
    const fingerprint = hash([actor.id, type, id, contact.key, contact.phone, body, input.payoutId || null]);
    await q.query(`INSERT INTO sms_messages(id,environment,entity_type,entity_id,contact_key,contact_name,phone,sender,direction,body,actor_id,fingerprint,status,template,payout_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'outbound',$9,$10,$11,'prepared',$12,$13)`, [token, config.environment, type, id, contact.key, contact.name, contact.phone, config.from, body, actor.id, fingerprint, input.template, input.payoutId || null]);
    await audit(q, config, actor.id, "prepared", token, { fingerprint });
    return { confirmationToken: token, recipient: { name: contact.name, phone: contact.phone }, body, segments: smsSegments(body), expiresAt: new Date(Date.now() + 300000).toISOString() };
  });
}
export async function queueSms(type: SmsEntity, id: number, actor: SmsActor, token: string, key: string, config = smsConfig()) {
  if (!config.liveEnabled) fail(503, config.message);
  return smsTransaction(async q => {
    await q.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`sms-confirm:${config.environment}:${actor.id}:${key}`]);
    const result = await q.query("SELECT * FROM sms_messages WHERE id=$1 AND environment=$2 FOR UPDATE", [token, config.environment]);
    const m = result.rows[0];
    if (!m || m.actor_id !== actor.id || m.entity_type !== type || m.entity_id !== id) fail(404, "Confirmation not found");
    const row = await smsRecord(q, type, id, actor);
    const contact = (await smsContacts(q, type, id, row)).find(c => c.key === m.contact_key && c.phone === m.phone && c.name === m.contact_name) || fail(409, "Contact changed. Prepare a new message");
    await phoneLock(q, config, contact.phone);
    await allowed(q, config, type, id, contact);
    if (!isSmsPhoneAllowlisted(config, contact.phone)) {
      await audit(q, config, actor.id, "TEST_ALLOWLIST_BLOCKED", token, { entityType: type, entityId: id, contactKey: contact.key });
      console.warn("[sms] TEST_ALLOWLIST_BLOCKED", { stage: "queue", messageId: token, entityType: type, entityId: id });
      fail(409, "TEST_ALLOWLIST_BLOCKED: Recipient is not in SMS_TEST_ALLOWLIST");
    }
    if (m.template === "funding_completed") await completedPayout(q, type, id, m.payout_id);
    const duplicate = await q.query("SELECT id,fingerprint FROM sms_messages WHERE environment=$1 AND actor_id=$2 AND idempotency_key=$3", [config.environment, actor.id, key]);
    if (duplicate.rowCount && duplicate.rows[0].id !== token) fail(409, "Idempotency key was already used for different content");
    if (m.status !== "prepared") {
      if (m.idempotency_key === key) return { message: { id: m.id, status: m.status } };
      fail(409, "This confirmation was already used");
    }
    if (Date.now() - new Date(m.created_at).getTime() > 300000) fail(409, "Confirmation expired. Review the message again");
    const rate = await q.query(`SELECT count(*)::int n FROM sms_messages WHERE environment=$1 AND direction='outbound' AND status<>'prepared' AND created_at>now()-interval '1 hour'
      AND (actor_id=$2 OR phone=$3)`, [config.environment, actor.id, m.phone]);
    if (rate.rows[0].n >= 20) fail(429, "Hourly SMS limit reached");
    await q.query("UPDATE sms_messages SET status='queued',idempotency_key=$2,updated_at=now() WHERE id=$1", [token, key]);
    await audit(q, config, actor.id, "confirmed", token, { fingerprint: m.fingerprint });
    return { message: { id: token, status: "queued" } };
  });
}
export async function reviewSms(actor: SmsActor, page = 1, config = smsConfig()) {
  if (!actor.privileged) fail(403, "Manager or administrator access required");
  // Unassociated content can concern either module, so a restricted manager
  // cannot inspect the global queue with only one (or neither) permission.
  await smsActor(actor.id, "carrier");
  await smsActor(actor.id, "broker");
  const items = await pool.query("SELECT id,body,phone,created_at,status FROM sms_messages WHERE environment=$1 AND direction='inbound' AND entity_id IS NULL ORDER BY created_at DESC,id DESC LIMIT 15 OFFSET $2", [config.environment, (page - 1) * 15]);
  const count = await pool.query("SELECT count(*)::int total FROM sms_messages WHERE environment=$1 AND direction='inbound' AND entity_id IS NULL", [config.environment]);
  const enriched = [];
  for (const message of items.rows) enriched.push({ ...message, candidates: await smsBindings(pool, message.phone, config) });
  return { items: enriched, total: count.rows[0].total, page, pageSize: 15 };
}
async function smsBindings(q: Q, phone: string, _config: SmsConfig) {
  const digits = phone.replace(/\D/g, "");
  const last10 = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const digitCandidates = last10 !== digits ? [digits, last10] : [digits];
  const valid: Array<{ entityType: SmsEntity; entityId: number; entityName: string; contactKey: string; contactName: string; phone: string }> = [];
  const seen = new Set<string>();

  const carriers = await q.query(
    `SELECT c.id, c.name, c.phone, c.contact_person, c.status, c.owners
     FROM clients c
     WHERE c.status = 'active'
       AND (
         regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') = ANY($1::text[])
         OR EXISTS (
           SELECT 1 FROM jsonb_array_elements(COALESCE(c.owners, '[]'::jsonb)) o
           WHERE regexp_replace(COALESCE(o->>'phone', ''), '\\D', '', 'g') = ANY($1::text[])
         )
         OR EXISTS (
           SELECT 1 FROM carrier_portal_users cpu
           WHERE cpu.carrier_id = c.id AND cpu.status = 'active'
             AND regexp_replace(COALESCE(cpu.phone, ''), '\\D', '', 'g') = ANY($1::text[])
         )
       )`,
    [digitCandidates],
  );
  for (const row of carriers.rows) {
    const contacts = await smsContacts(q, "carrier", row.id, row);
    for (const c of contacts) {
      if (c.phone !== phone) continue;
      const key = `carrier:${row.id}:${c.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({ entityType: "carrier", entityId: row.id, entityName: row.name, contactKey: c.key, contactName: c.name, phone });
    }
  }

  const brokers = await q.query(
    `SELECT b.id, b.name, b.phone, b.contact_person, b.status, '[]'::jsonb AS owners
     FROM brokers b
     WHERE b.status = 'active'
       AND (
         regexp_replace(COALESCE(b.phone, ''), '\\D', '', 'g') = ANY($1::text[])
         OR EXISTS (
           SELECT 1 FROM broker_branches bb
           WHERE bb.broker_id = b.id AND bb.status = 'active'
             AND regexp_replace(COALESCE(bb.phone, ''), '\\D', '', 'g') = ANY($1::text[])
         )
         OR EXISTS (
           SELECT 1 FROM broker_portal_users bpu
           WHERE bpu.broker_id = b.id AND NOT bpu.disabled AND bpu.verified_at IS NOT NULL
             AND regexp_replace(COALESCE(bpu.phone, ''), '\\D', '', 'g') = ANY($1::text[])
         )
       )`,
    [digitCandidates],
  );
  for (const row of brokers.rows) {
    const contacts = await smsContacts(q, "broker", row.id, row);
    for (const c of contacts) {
      if (c.phone !== phone) continue;
      const key = `broker:${row.id}:${c.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({ entityType: "broker", entityId: row.id, entityName: row.name, contactKey: c.key, contactName: c.name, phone });
    }
  }

  return valid;
}
async function notifySms(q: Q, config: SmsConfig, message: any) {
  // Existing desktop bell history only. Generic safe text, no phone, content,
  // financial amounts, or FCM calls here. Unified push projects committed inbox
  // records asynchronously; SMS transactions never depend on push delivery.
  const candidates = await q.query("SELECT id FROM users WHERE status='active' AND role IN ('admin','manager','employee')");
  for (const candidate of candidates.rows) {
    try {
      const actor = await smsActor(candidate.id, message.entity_type || undefined, q);
      if (!message.entity_id && !actor.privileged) continue;
      if (!message.entity_id) {
        await smsActor(candidate.id, "carrier", q);
        await smsActor(candidate.id, "broker", q);
      }
      if (message.entity_id) await smsRecord(q, message.entity_type, message.entity_id, actor);
      const eventId = `alert:${message.id}:${actor.id}`;
      const inserted = await q.query("INSERT INTO sms_events(id,environment,message_id,actor_id,action,data) VALUES($1,$2,$3,$4,'desktop_alert','{}') ON CONFLICT DO NOTHING RETURNING id", [eventId, config.environment, message.id, actor.id]);
      if (!inserted.rowCount) continue;
      await q.query(`INSERT INTO notifications(user_id,title,message,type,entity_type,entity_id,action_url)
        VALUES($1,'SMS reply received','Open the authorized SMS history to review this reply.','info',$2,$3,$4)`, [actor.id, message.entity_type || "sms_review", message.entity_id, message.entity_id ? `/${message.entity_type === "carrier" ? "clients" : "brokers"}/${message.entity_id}?sms=1` : "/sms-review"]);
    } catch (error: any) { if (error.status !== 403 && error.status !== 404) throw error; }
  }
}
export async function associateSms(actor: SmsActor, messageId: string, input: { entityType: SmsEntity; entityId: number; contactKey: string; note: string }, config = smsConfig()) {
  if (!actor.privileged) fail(403, "Manager or administrator access required");
  await smsActor(actor.id, "carrier");
  await smsActor(actor.id, "broker");
  await smsActor(actor.id, input.entityType);
  return smsTransaction(async q => {
    const result = await q.query("SELECT * FROM sms_messages WHERE id=$1 AND environment=$2 AND direction='inbound' FOR UPDATE", [messageId, config.environment]);
    const m = result.rows[0];
    if (!m || m.entity_id) fail(409, "Message is not awaiting association");
    const row = await smsRecord(q, input.entityType, input.entityId, actor);
    const c = (await smsContacts(q, input.entityType, input.entityId, row)).find(c => c.key === input.contactKey && c.phone === m.phone) || fail(409, "Sender must match an active registered contact");
    await q.query("UPDATE sms_messages SET entity_type=$2,entity_id=$3,contact_key=$4,contact_name=$5,updated_at=now() WHERE id=$1", [m.id, input.entityType, input.entityId, c.key, c.name]);
    await audit(q, config, actor.id, "manual_association", m.id, { ...input, grantsConsent: false });
    await notifySms(q, config, { ...m, entity_type: input.entityType, entity_id: input.entityId });
    return { saved: true };
  });
}
export async function inboundSms(fields: Record<string, string>, config = smsConfig()) {
  return smsTransaction(async q => {
    const phone = normalizeSmsPhone(fields.From) || fail(400, "Invalid sender");
    await phoneLock(q, config, phone);
    const existing = await q.query("SELECT id FROM sms_messages WHERE environment=$1 AND provider_sid=$2", [config.environment, fields.MessageSid]);
    if (existing.rowCount) return;
    const keyword = smsKeyword(fields.Body || "");
    const optOut = fields.OptOutType?.toUpperCase();
    if (keyword === "stop" || optOut === "STOP") {
      await suppressProviderOptOut(q, config, phone);
      await audit(q, config, null, "recipient_stop", null, { phone, providerSid: fields.MessageSid });
    } else if (keyword === "start" || optOut === "START") {
      await q.query("UPDATE sms_suppressions SET state='released',updated_at=now() WHERE environment=$1 AND phone=$2", [config.environment, phone]);
      await audit(q, config, null, "recipient_start_requires_fresh_consent", null, { phone, providerSid: fields.MessageSid });
    } else if (keyword === "help" || optOut === "HELP") {
      // Advanced Opt-Out provides the approved HELP reply at Twilio. Do not
      // create a duplicate billable reply or turn HELP into consent.
      await audit(q, config, null, "recipient_help_requested", null, { phone, providerSid: fields.MessageSid, support: "support@truckingprosfinancial.com", acknowledgement: "twilio_advanced_opt_out" });
    }
    // Route automatically when one active company matches. When multiple active
    // companies share a phone number (e.g. a shared dispatcher/owner or test
    // phone), route to the active matching company that most recently sent an
    // outbound SMS to this phone; otherwise route to Inbound Review.
    const valid = await smsBindings(q, phone, config);
    const companies = new Set(valid.map(c => `${c.entityType}:${c.entityId}`));
    let binding = companies.size === 1
      ? (valid.find(c => c.contactKey.startsWith("portal:")) || valid.find(c => c.contactKey === "primary") || valid[0])
      : null;
    if (!binding && companies.size > 1) {
      const recent = await q.query(
        `SELECT entity_type, entity_id, contact_key
         FROM sms_messages
         WHERE environment=$1 AND phone=$2 AND direction='outbound' AND status NOT IN ('prepared','cancelled')
           AND entity_type IS NOT NULL AND entity_id IS NOT NULL
         ORDER BY created_at DESC, id DESC
         LIMIT 20`,
        [config.environment, phone],
      );
      for (const row of recent.rows) {
        const match = valid.find(c => c.entityType === row.entity_type && c.entityId === row.entity_id && c.contactKey === row.contact_key)
          || valid.find(c => c.entityType === row.entity_type && c.entityId === row.entity_id);
        if (match) {
          binding = match;
          break;
        }
      }
    }
    const m = { id: randomUUID(), entity_type: binding?.entityType || null, entity_id: binding?.entityId || null };
    await q.query(`INSERT INTO sms_messages(id,environment,entity_type,entity_id,contact_key,contact_name,phone,sender,direction,body,provider_sid,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'inbound',$9,$10,$11)`, [m.id, config.environment, m.entity_type, m.entity_id, binding?.contactKey, binding?.contactName, phone, config.from, fields.Body || "", fields.MessageSid, binding ? "received" : "review_required"]);
    await audit(q, config, null, "inbound_received", m.id, { keyword, providerSid: fields.MessageSid, ambiguous: companies.size > 1 });
    await notifySms(q, config, m);
    // Advanced Opt-Out owns STOP/START/HELP replies. Return empty TwiML so no
    // duplicate (or unexpectedly billable) application acknowledgement is sent.
  });
}
export async function statusSms(id: string, fields: Record<string, string>, config = smsConfig()) {
  return smsTransaction(async q => {
    const result = await q.query("SELECT * FROM sms_messages WHERE id=$1 AND environment=$2 AND direction='outbound' FOR UPDATE", [id, config.environment]);
    const m = result.rows[0] || fail(404, "Message not found");
    if (m.provider_sid && m.provider_sid !== fields.MessageSid) fail(409, "Provider message mismatch");
    if (fields.To !== m.phone || fields.From !== m.sender) fail(400, "Callback recipient mismatch");
    if (fields.ErrorCode === "21610") {
      await phoneLock(q, config, m.phone);
      await suppressProviderOptOut(q, config, m.phone);
    }
    const status = mergeSmsStatus(m.status, fields.MessageStatus);
    await q.query("UPDATE sms_messages SET provider_sid=$2,status=$3,lease_until=NULL,updated_at=now() WHERE id=$1", [id, fields.MessageSid, status]);
    const eventId = `status:${config.environment}:${fields.MessageSid}:${fields.MessageStatus}`;
    await q.query("INSERT INTO sms_events(id,environment,message_id,action,data) VALUES($1,$2,$3,'provider_status',$4) ON CONFLICT DO NOTHING", [eventId, config.environment, id, JSON.stringify({ status: fields.MessageStatus, errorCode: fields.ErrorCode || null })]);
  });
}
export async function dispatchSms(config = smsConfig(), transport = twilioCreate, targetPool: typeof pool = pool) {
  if (!config.liveEnabled) return;
  // Recover a crash after claim as unknown acceptance, NEVER queued for resend.
  await targetPool.query("UPDATE sms_messages SET status='acceptance_unknown',updated_at=now() WHERE environment=$1 AND status='sending' AND lease_until<now()", [config.environment]);
  const message = await smsTransaction(async q => {
    await q.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`sms-dispatch:${config.environment}`]);
    const found = await q.query("SELECT * FROM sms_messages WHERE environment=$1 AND status='queued' AND next_attempt_at<=now() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED", [config.environment]);
    if (!found.rowCount) return null;
    const m = found.rows[0];
    try {
      const actor = await smsActor(m.actor_id, m.entity_type, q);
      const row = await smsRecord(q, m.entity_type, m.entity_id, actor);
      const c = (await smsContacts(q, m.entity_type, m.entity_id, row)).find(c => c.key === m.contact_key && c.phone === m.phone && c.name === m.contact_name) || fail(409, "Contact changed");
      await phoneLock(q, config, m.phone);
      await allowed(q, config, m.entity_type, m.entity_id, c);
      if (!isSmsPhoneAllowlisted(config, m.phone)) {
        console.warn("[sms] TEST_ALLOWLIST_BLOCKED", { stage: "dispatch", messageId: m.id, entityType: m.entity_type, entityId: m.entity_id });
        fail(409, "TEST_ALLOWLIST_BLOCKED");
      }
      if (m.template === "funding_completed") await completedPayout(q, m.entity_type, m.entity_id, m.payout_id);
      if (m.sender !== config.from || m.fingerprint !== hash([actor.id, m.entity_type, m.entity_id, c.key, c.phone, m.body, m.payout_id || null])) fail(409, "Message binding changed");
      const usage = await q.query("SELECT body FROM sms_messages WHERE environment=$1 AND direction='outbound' AND created_at>=date_trunc('day',now()) AND status NOT IN ('prepared','queued','cancelled')", [config.environment]);
      if (usage.rows.reduce((n, r) => n + smsSegments(r.body).segments, 0) + smsSegments(m.body).segments > config.dailySegments) fail(429, "Daily usage ceiling reached");
      await q.query("UPDATE sms_messages SET status='sending',attempts=attempts+1,lease_until=now()+interval '60 seconds',updated_at=now() WHERE id=$1", [m.id]);
      await audit(q, config, actor.id, "dispatch_claimed", m.id, {});
      return m;
    } catch (error: any) {
      if (![403, 404, 409, 429].includes(error.status)) throw error;
      await q.query("UPDATE sms_messages SET status='cancelled',updated_at=now() WHERE id=$1", [m.id]);
      await audit(q, config, m.actor_id, "dispatch_blocked", m.id, { reason: error.message });
      return null;
    }
  }, targetPool);
  if (!message) return;
  try {
    const accepted = await transport(config, message);
    await smsTransaction(async q => {
      const r = await q.query("SELECT status,provider_sid FROM sms_messages WHERE id=$1 FOR UPDATE", [message.id]);
      if (r.rows[0].provider_sid && r.rows[0].provider_sid !== accepted.sid) throw new Error("Provider SID conflict");
      await q.query("UPDATE sms_messages SET provider_sid=$2,status=$3,lease_until=NULL,updated_at=now() WHERE id=$1", [message.id, accepted.sid, mergeSmsStatus(r.rows[0].status, "accepted")]);
      await audit(q, config, message.actor_id, "provider_accepted", message.id, { sid: accepted.sid });
    }, targetPool);
  } catch (error: any) {
    const safeRetry = error.definitelyNotAccepted && error.retryable && message.attempts < 2;
    await smsTransaction(async q => {
      const r = await q.query("SELECT status FROM sms_messages WHERE id=$1 FOR UPDATE", [message.id]);
      // A provider opt-out can predate our webhook, or its callback may have
      // been missed. Synchronize even if a status callback already won the race.
      const providerOptOut = error.definitelyNotAccepted && error.providerCode === 21610;
      if (providerOptOut) {
        await phoneLock(q, config, message.phone);
        await suppressProviderOptOut(q, config, message.phone);
        await audit(q, config, message.actor_id, "provider_opt_out_synced", message.id, { providerCode: 21610 });
      }
      if (r.rows[0].status !== "sending") return; // A signed callback already established acceptance.
      const status = safeRetry && !providerOptOut ? "queued" : error.definitelyNotAccepted ? "failed" : "acceptance_unknown";
      await q.query("UPDATE sms_messages SET status=$2,lease_until=NULL,next_attempt_at=now()+interval '60 seconds',updated_at=now() WHERE id=$1", [message.id, status]);
      await audit(q, config, message.actor_id, "dispatch_result", message.id, { status });
    }, targetPool);
  }
}
let timer: ReturnType<typeof setInterval> | undefined;
export function startSmsWorker() {
  if (timer || !smsConfig().liveEnabled) return;
  let busy = false;
  let consecutiveFailures = 0;
  let nextAllowedAt = 0;
  timer = setInterval(async () => {
    if (busy || Date.now() < nextAllowedAt) return;
    busy = true;
    try {
      await dispatchSms(smsConfig(), twilioCreate, workerPool);
      consecutiveFailures = 0;
    } catch {
      consecutiveFailures += 1;
      const backoffMs = Math.min(300_000, 3_000 * (2 ** Math.min(7, consecutiveFailures - 1)));
      nextAllowedAt = Date.now() + backoffMs;
      console.warn("[sms] Worker attempt failed; durable state retained");
    } finally { busy = false; }
  }, 3000);
  timer.unref();
  import("./runtimeObservability")
    .then(m => m.registerBackgroundStopper("smsWorker", () => {
      if (timer) { clearInterval(timer); timer = undefined; }
    }))
    .catch(() => {});
}
