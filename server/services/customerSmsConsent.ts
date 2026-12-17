import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import { clientTransaction } from "./clientApiCommon";
import { smsConfig } from "./smsPolicy";
import { normalizeSmsPhone, type SmsEntity } from "../../shared/sms";
import { customerSmsInput, SMS_DISCLOSURE, SMS_DISCLOSURE_VERSION } from "../../shared/sms-consent";

type Q = Pick<PoolClient, "query">;
export type SmsCustomer = { id: number; role: SmsEntity; companyId: number };
const failure = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
async function customer(q: Q, identity: SmsCustomer) {
  const carrier = identity.role === "carrier";
  const result = await q.query(`SELECT id,phone,${carrier ? "client_contact_name" : "contact_name"} AS name
    FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"} WHERE id=$1 AND ${carrier ? "carrier_id" : "broker_id"}=$2
    AND ${carrier ? "status='active'" : "NOT disabled AND verified_at IS NOT NULL"} FOR UPDATE`, [identity.id, identity.companyId]);
  return result.rows[0] || failure(403, "Active customer access is required.");
}
async function audit(q: Q, identity: SmsCustomer, action: string, data: unknown) {
  await q.query("INSERT INTO sms_events(id,environment,actor_id,action,data) VALUES($1,$2,$3,$4,$5)", [randomUUID(), smsConfig().environment, `${identity.role}:${identity.id}`, action, JSON.stringify(data)]);
}
export async function writeCustomerSmsConsent(q: Q, identity: SmsCustomer, raw: unknown, source: "invitation_activation" | "customer_preferences") {
  const input = customerSmsInput.parse(raw);
  const row = await customer(q, identity);
  const phone = input.phone ? normalizeSmsPhone(input.phone)! : "";
  const oldPhone = normalizeSmsPhone(row.phone || "");
  const environment = smsConfig().environment;
  const key = `portal:${identity.id}`;
  const prior = await q.query("SELECT phone,state FROM sms_consents WHERE environment=$1 AND entity_type=$2 AND entity_id=$3 AND contact_key=$4", [environment, identity.role, identity.companyId, key]);
  // Stable ordering prevents two representatives swapping phone numbers from
  // acquiring the same pair of brand suppression locks in opposite order.
  for (const number of [...new Set([oldPhone, phone, ...prior.rows.filter(r => r.state === "granted").map(r => String(r.phone))].filter(Boolean))].sort()) await q.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`tpf-sms:${environment}:${number}`]);
  const withdrawn = new Set(prior.rows.filter(r => r.state === "granted" && (!input.consent || r.phone !== phone)).map(r => r.phone).filter(Boolean));
  // Withdrawal applies across brand/company links for this number, but cannot
  // overwrite the stronger provenance of a Twilio STOP/manual suppression.
  if (!input.consent && phone) withdrawn.add(phone);
  for (const number of withdrawn) {
    await q.query(`INSERT INTO sms_suppressions(id,environment,phone,state,reason) VALUES($1,$2,$3,'suppressed','customer_withdrawal')
      ON CONFLICT(environment,phone) DO UPDATE SET state='suppressed',
      reason=CASE WHEN sms_suppressions.state='suppressed' AND sms_suppressions.reason<>'customer_withdrawal' THEN sms_suppressions.reason ELSE 'customer_withdrawal' END,updated_at=now()`, [randomUUID(), environment, number]);
    await q.query("UPDATE sms_consents SET state='revoked',withdrawn_at=now(),updated_at=now() WHERE environment=$1 AND phone=$2 AND state='granted'", [environment, number]);
  }
  if (input.consent) {
    const stopped = (await q.query("SELECT state,reason FROM sms_suppressions WHERE environment=$1 AND phone=$2", [environment, phone])).rows[0];
    if (stopped?.state === "suppressed" && stopped.reason !== "customer_withdrawal") {
      failure(409, "This number is opted out at the messaging provider or by an authorized reviewer. Web preferences cannot override STOP. Contact TPF or reply START to the approved sender, then review this consent again.");
    }
    if (stopped?.state === "suppressed") await q.query("UPDATE sms_suppressions SET state='released',updated_at=now() WHERE environment=$1 AND phone=$2 AND reason='customer_withdrawal'", [environment, phone]);
  }
  await q.query("UPDATE sms_consents SET state='revoked',withdrawn_at=coalesce(withdrawn_at,now()),updated_at=now() WHERE environment=$1 AND entity_type=$2 AND entity_id=$3 AND contact_key=$4 AND state='granted' AND phone<>$5", [environment, identity.role, identity.companyId, key, phone]);
  const previous = prior.rows.find(r => r.phone === phone);
  const state = input.consent ? "granted" : ["granted", "revoked"].includes(previous?.state) ? "revoked" : "not_granted";
  const saved = await q.query(`INSERT INTO sms_consents(id,environment,entity_type,entity_id,contact_key,phone,contact_name,state,evidence,user_id,user_role,consented_at,withdrawn_at,source,disclosure_version)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$3,CASE WHEN $11 THEN now() END,NULL,$12,$13)
    ON CONFLICT(environment,entity_type,entity_id,contact_key,phone) DO UPDATE SET
      contact_name=excluded.contact_name,state=excluded.state,evidence=excluded.evidence,user_id=excluded.user_id,user_role=excluded.user_role,
      consented_at=CASE WHEN $11 THEN now() ELSE sms_consents.consented_at END,
      withdrawn_at=CASE WHEN $11 THEN NULL ELSE sms_consents.withdrawn_at END,source=excluded.source,disclosure_version=excluded.disclosure_version,updated_at=now()
      RETURNING consented_at,withdrawn_at,updated_at`,
  [randomUUID(), environment, identity.role, identity.companyId, key, phone, row.name || "Customer representative", state,
    JSON.stringify({ source, disclosure: SMS_DISCLOSURE, disclosureVersion: SMS_DISCLOSURE_VERSION, affirmative: input.consent, phoneProvenance: "customer_entered_not_independently_verified" }), String(identity.id), input.consent, source, SMS_DISCLOSURE_VERSION]);
  await q.query(`UPDATE ${identity.role === "carrier" ? "carrier_portal_users" : "broker_portal_users"} SET phone=$2 WHERE id=$1`, [identity.id, phone || nullIfCarrier(identity.role)]);
  await audit(q, identity, input.consent ? "customer_consent_granted" : "customer_consent_not_granted", { companyId: identity.companyId, phone, source, disclosureVersion: SMS_DISCLOSURE_VERSION, disclosure: SMS_DISCLOSURE, affirmative: input.consent, withdrawnPhones: [...withdrawn] });
  return { saved: true, consent: input.consent, phone, status: state, source, consentedAt: saved.rows[0].consented_at, withdrawnAt: saved.rows[0].withdrawn_at, recordedAt: saved.rows[0].updated_at, disclosureVersion: SMS_DISCLOSURE_VERSION,
    message: input.consent ? "Your SMS consent has been saved. This does not send a text or change your account services." : "SMS is off. Your account services remain available." };
}
const nullIfCarrier = (role: SmsEntity) => role === "carrier" ? null : "";
export async function updateCustomerSmsConsent(identity: SmsCustomer, input: unknown) {
  return clientTransaction(q => writeCustomerSmsConsent(q, identity, input, "customer_preferences"));
}
export async function getCustomerSmsConsent(identity: SmsCustomer) {
  // Read without holding an account lock; dispatch always validates current state.
  const carrier = identity.role === "carrier";
  const account = (await pool.query(`SELECT phone FROM ${carrier ? "carrier_portal_users" : "broker_portal_users"}
    WHERE id=$1 AND ${carrier ? "carrier_id" : "broker_id"}=$2 AND ${carrier ? "status='active'" : "NOT disabled AND verified_at IS NOT NULL"}`, [identity.id, identity.companyId])).rows[0] || failure(403, "Active customer access is required.");
  const phone = normalizeSmsPhone(account.phone || "") || "";
  const result = await pool.query(`SELECT c.state,c.consented_at,c.withdrawn_at,c.source,c.disclosure_version,
    EXISTS(SELECT 1 FROM sms_suppressions s WHERE s.environment=c.environment AND s.phone=c.phone AND s.state='suppressed') suppressed
    FROM sms_consents c WHERE environment=$1 AND entity_type=$2 AND entity_id=$3 AND contact_key=$4 AND phone=$5`, [smsConfig().environment, identity.role, identity.companyId, `portal:${identity.id}`, phone]);
  const c = result.rows[0];
  return { phone, consent: c?.state === "granted" && !c.suppressed, status: c?.suppressed ? "suppressed" : c?.state || "not_granted",
    consentedAt: c?.consented_at || null, withdrawnAt: c?.withdrawn_at || null, source: c?.source || null,
    disclosureVersion: SMS_DISCLOSURE_VERSION, recordedDisclosureVersion: c?.disclosure_version || null, disclosure: SMS_DISCLOSURE };
}
