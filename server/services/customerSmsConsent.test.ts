import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import session from "express-session";
import { pool } from "../db";
import { createExternalAccess, credentialRealms } from "./externalAccess";
import { getCustomerSmsConsent, updateCustomerSmsConsent, type SmsCustomer } from "./customerSmsConsent";
import { customerSmsInput, SMS_DISCLOSURE, SMS_DISCLOSURE_VERSION } from "../../shared/sms-consent";
import { dispatchSms, inboundSms, listSms, prepareSms, queueSms } from "./sms";
import { smsConfig } from "./smsPolicy";
import { registerUnifiedAuth } from "../routes/unifiedAuth";
import { registerClientApiRoutes } from "../routes/clientApi";
import { registerBrokerPortalRoutes } from "../routes/brokerPortal";
import { registerLegacyCustomerSmsPreferences } from "../routes/customerSmsConsent";

const isolated = process.env.NODE_ENV === "test" && /^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL || "");
const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !isolated }, fn);
const suffix = randomUUID();
const password = "Fictional-customer-consent-299!";
const phone = "+13035550121";
const input = { phone, consent: true, disclosureVersion: SMS_DISCLOSURE_VERSION };
const admin = { id: `consent-admin-${suffix}`, role: "admin", privileged: true };
const mail: Array<any> = [];
const access = createExternalAccess(async data => { mail.push(data); return true; });
const cfg = { ...smsConfig(), environment: "test", liveEnabled: true, from: "+13035550120", dailySegments: 1000 };
let carrierId: number, brokerId: number, carrier: SmsCustomer, second: SmsCustomer, broker: SmsCustomer;
let origin = "", server: any;
let counter = 101;
const messageSid = () => `SM${String(counter++).padStart(32, "0")}`;
async function invitation(role: "carrier" | "broker", companyId: number, label: string) {
  const email = `${label}-${suffix}@example.invalid`;
  await access.issue(role, companyId, email, admin.id);
  return { email, token: mail.at(-1)!.token };
}
async function activate(role: "carrier" | "broker", companyId: number, label: string, sms?: unknown) {
  const inv = await invitation(role, companyId, label);
  const result = await access.activate({ token: inv.token, displayName: "Fictional Representative", password, ...(sms ? { sms } : {}) });
  const account = (await credentialRealms(inv.email))[0];
  return { identity: { id: Number(account.id), role, companyId }, email: inv.email, result };
}
before(async () => {
  if (!isolated) return;
  await pool.query(await readFile("migrations/0087_customer_sms_consent.sql", "utf8"));
  await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,'admin','active')", [admin.id, `${admin.id}@example.invalid`]);
  carrierId = (await pool.query("INSERT INTO clients(name,status,reserves) VALUES('Fictional Consent Carrier','active',123.45) RETURNING id")).rows[0].id;
  brokerId = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status) VALUES('Fictional Consent Broker','Fictional Contact','consent@example.invalid','+13035550129','active') RETURNING id")).rows[0].id;
  carrier = (await activate("carrier", carrierId, "carrier-without-optin")).identity;
  second = (await activate("carrier", carrierId, "second-representative", { phone: "+13035550122", consent: false })).identity;
  broker = (await activate("broker", brokerId, "broker-without-optin")).identity;
  const app = express(); app.use(express.json()); app.use(session({ secret: "fictional-consent-session", resave: false, saveUninitialized: false }));
  const deny: any = (_req: any, res: any) => res.sendStatus(401);
  registerUnifiedAuth(app, deny);
  registerClientApiRoutes(app, { requireAuth: deny, requireSubmissionAccess: deny, requireInvoiceRead: deny, canAccessInvoice: async () => false,
    preflight: async () => ({}), nearAlerts: async () => [], decide: () => ({}) } as any);
  registerBrokerPortalRoutes(app, { requireAuth: deny, requireInvoiceRead: deny, canAccessInvoice: async () => false });
  registerLegacyCustomerSmsPreferences(app, (req: any, res, next) => {
    // Router guard fixture; the real unified middleware above still performs
    // active-account/auth-version validation before legacy routes.
    if (!req.session.portalUser) return void res.sendStatus(401);
    req.portalUser = req.session.portalUser; next();
  });
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise<void>(resolve => server.close(resolve)); if (isolated) await pool.end(); });
test("Customer SMS disclosure is exact and checkbox omission never implies consent", () => {
  assert.equal(SMS_DISCLOSURE, "I agree to receive account-related text messages from Trucking Pros Financial, including funding updates, invoice status notifications, documentation requests, and customer support communications. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for assistance. Consent is not required to receive services.");
  assert.equal(customerSmsInput.parse({}).consent, false);
  assert.throws(() => customerSmsInput.parse({ consent: "true" }));
  assert.throws(() => customerSmsInput.parse({ consent: true, phone: "" }));
  assert.throws(() => customerSmsInput.parse({ ...input, disclosureVersion: "stale-version" }));
  assert.equal(customerSmsInput.parse({ phone, consent: false, disclosureVersion: "stale-version" }).consent, false);
  assert.throws(() => customerSmsInput.parse({ ...input, userId: "another-user", source: "forged", timestamp: "1999-01-01" }));
});
dbTest("Carrier and broker invitation activation remains available without SMS or a phone", async () => {
  for (const identity of [carrier, broker]) {
    const prefs = await getCustomerSmsConsent(identity);
    assert.equal(prefs.consent, false); assert.equal(prefs.phone, "");
    const row = (await pool.query("SELECT * FROM sms_consents WHERE entity_type=$1 AND entity_id=$2 AND contact_key=$3", [identity.role, identity.companyId, `portal:${identity.id}`])).rows[0];
    assert.equal(row.state, "not_granted"); assert.equal(row.user_id, String(identity.id));
    assert.equal(row.source, "invitation_activation"); assert.equal(row.disclosure_version, SMS_DISCLOSURE_VERSION);
    assert.equal(row.consented_at, null); assert.equal(row.withdrawn_at, null); assert(row.updated_at);
  }
  for (const path of ["/api/client/register", "/api/broker/register", "/api/portal/register"]) {
    const response = await fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "uninvited@example.invalid", password }) });
    assert.equal(response.status, 403); assert.match((await response.json()).message, /invitation/i);
  }
});
dbTest("Opt-in activation persists server-owned identity and exact disclosure atomically", async () => {
  const activated = await activate("broker", brokerId, "broker-optin", { ...input, phone: "+13035550123" });
  assert.equal(activated.result.sms.consent, true);
  const row = (await pool.query("SELECT * FROM sms_consents WHERE entity_type='broker' AND contact_key=$1", [`portal:${activated.identity.id}`])).rows[0];
  assert.equal(row.phone, "+13035550123"); assert.equal(row.user_id, String(activated.identity.id)); assert.equal(row.user_role, "broker");
  assert(row.consented_at); assert.equal(row.evidence.disclosure, SMS_DISCLOSURE);
  assert.equal(row.evidence.phoneProvenance, "customer_entered_not_independently_verified");
  const inv = await invitation("carrier", carrierId, "invalid-consent");
  await assert.rejects(access.activate({ token: inv.token, displayName: "Fictional", password, sms: { phone: "", consent: true } }));
  assert.equal((await credentialRealms(inv.email)).length, 0);
  assert.equal((await access.inspect(inv.token)).email, inv.email);
});
dbTest("Existing representatives can save personal consent without changing company directory numbers", async () => {
  await updateCustomerSmsConsent(carrier, input);
  const preferences = await getCustomerSmsConsent(carrier);
  assert.equal(preferences.consent, true); assert(preferences.consentedAt); assert.equal(preferences.source, "customer_preferences");
  assert.equal((await getCustomerSmsConsent(second)).consent, false);
  const listed = await listSms("carrier", carrierId, admin, 1, cfg);
  const contact = listed.contacts.find(c => c.key === `portal:${carrier.id}`)!;
  assert.equal(contact.phone, phone); assert.equal(contact.consent, "granted");
  assert.equal((await pool.query("SELECT phone FROM clients WHERE id=$1", [carrierId])).rows[0].phone, null);
  await assert.rejects(updateCustomerSmsConsent({ ...carrier, companyId: brokerId + 100000 }, input), /Active customer/);
});
dbTest("Consent withdrawal blocks queued dispatch and preserves account/financial services", async () => {
  const prepared = await prepareSms("carrier", carrierId, admin, { contactKey: `portal:${carrier.id}`, template: "general", body: "TPF: Fictional account update. Reply STOP to opt out." }, cfg);
  await queueSms("carrier", carrierId, admin, prepared.confirmationToken, randomUUID(), cfg);
  await updateCustomerSmsConsent(carrier, { ...input, consent: false });
  let sends = 0;
  await dispatchSms(cfg, async () => { sends++; return { sid: messageSid(), status: "accepted" }; });
  assert.equal(sends, 0);
  assert.equal((await getCustomerSmsConsent(carrier)).consent, false);
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [prepared.confirmationToken])).rows[0].status, "cancelled");
  assert.equal((await pool.query("SELECT reserves FROM clients WHERE id=$1", [carrierId])).rows[0].reserves, "123.45");
  assert.equal((await pool.query("SELECT status FROM carrier_portal_users WHERE id=$1", [carrier.id])).rows[0].status, "active");
  await updateCustomerSmsConsent(carrier, input); // Explicit web re-opt-in can release only a prior web withdrawal.
  assert.equal((await getCustomerSmsConsent(carrier)).consent, true);
});
dbTest("STOP wins across carrier/broker links; HELP never opts in and web preferences cannot override provider STOP", async () => {
  await updateCustomerSmsConsent(broker, input);
  await inboundSms({ MessageSid: messageSid(), From: phone, To: cfg.from, Body: "STOP" }, cfg);
  assert.equal((await getCustomerSmsConsent(carrier)).consent, false);
  assert.equal((await getCustomerSmsConsent(broker)).consent, false);
  await assert.rejects(updateCustomerSmsConsent(carrier, input), /cannot override STOP/);
  await updateCustomerSmsConsent(carrier, { ...input, consent: false });
  await assert.rejects(updateCustomerSmsConsent(carrier, input), /cannot override STOP/);
  await inboundSms({ MessageSid: messageSid(), From: phone, To: cfg.from, Body: "HELP" }, cfg);
  const help = (await pool.query("SELECT data FROM sms_events WHERE environment='test' AND action='recipient_help_requested' AND data->>'phone'=$1", [phone])).rows;
  assert(help.some(r => r.data.support === "support@truckingprosfinancial.com"));
  await assert.rejects(updateCustomerSmsConsent(broker, input), /cannot override STOP/);
  await inboundSms({ MessageSid: messageSid(), From: phone, To: cfg.from, Body: "START" }, cfg);
  assert.equal((await getCustomerSmsConsent(carrier)).consent, false);
  await updateCustomerSmsConsent(carrier, input);
  assert.equal((await getCustomerSmsConsent(carrier)).consent, true);
  assert.equal((await getCustomerSmsConsent(broker)).consent, false);
});
dbTest("Number changes do not inherit old consent and do not authorize outbound to old numbers", async () => {
  await updateCustomerSmsConsent(carrier, { phone: "+13035550124", consent: false, disclosureVersion: SMS_DISCLOSURE_VERSION });
  assert.equal((await getCustomerSmsConsent(carrier)).consent, false);
  await assert.rejects(prepareSms("carrier", carrierId, admin, { contactKey: `portal:${carrier.id}`, template: "general", body: "TPF: Fictional update. Reply STOP to opt out." }, cfg), /consent/);
  const old = (await pool.query("SELECT state,withdrawn_at FROM sms_consents WHERE entity_type='carrier' AND contact_key=$1 AND phone=$2", [`portal:${carrier.id}`, phone])).rows[0];
  assert.equal(old.state, "revoked"); assert(old.withdrawn_at);
});
dbTest("Real carrier and broker preference routes preserve sessions, CSRF and role/company isolation", async () => {
  for (const [identity, prefix] of [[carrier, "/api/client"], [broker, "/api/broker"]] as const) {
    const table = identity.role === "carrier" ? "carrier_portal_users" : "broker_portal_users";
    const email = (await pool.query(`SELECT email FROM ${table} WHERE id=$1`, [identity.id])).rows[0].email;
    const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: email, password }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
    let csrf = "";
    if (identity.role === "broker") csrf = (await (await fetch(origin + "/api/broker/me", { headers: { Cookie: cookie } })).json()).csrfToken;
    const headers = { Cookie: cookie, "Content-Type": "application/json", ...(csrf ? { "X-Broker-CSRF": csrf } : {}) };
    assert.equal((await fetch(origin + prefix + "/sms-preferences", { headers })).status, 200);
    const saved = await fetch(origin + prefix + "/sms-preferences", { method: "POST", headers, body: JSON.stringify({ phone: identity.role === "carrier" ? "+13035550124" : "+13035550125", consent: true, disclosureVersion: SMS_DISCLOSURE_VERSION }) });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).consent, true);
    const forged = await fetch(origin + prefix + "/sms-preferences", { method: "POST", headers, body: JSON.stringify({ ...input, userId: second.id, companyId: carrierId + 1 }) });
    assert.equal(forged.status, 400);
    const wrongRealm = await fetch(origin + (identity.role === "carrier" ? "/api/broker" : "/api/client") + "/sms-preferences", { headers });
    assert.equal(wrongRealm.status, 401);
    const crossSite = await fetch(origin + prefix + "/sms-preferences", { method: "POST", headers: { ...headers, Origin: "https://attacker.invalid" }, body: JSON.stringify(input) });
    assert([401, 403].includes(crossSite.status));
    if (identity.role === "broker") {
      const missingCsrf = await fetch(origin + prefix + "/sms-preferences", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(input) });
      assert.equal(missingCsrf.status, 403);
    }
  }
  assert.equal((await fetch(origin + "/api/client/sms-preferences")).status, 401);
  assert.equal((await fetch(origin + "/api/broker/sms-preferences")).status, 401);
});
dbTest("Legacy carrier preferences do not require weakening modern carrier verification", async () => {
  await pool.query("UPDATE carrier_portal_users SET client_email_verified_at=NULL,access_invited_at=NULL WHERE id=$1", [second.id]);
  const email = (await pool.query("SELECT email FROM carrier_portal_users WHERE id=$1", [second.id])).rows[0].email;
  const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: email, password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
  const headers = { Cookie: cookie, "Content-Type": "application/json" };
  assert.equal((await fetch(origin + "/api/client/sms-preferences", { headers })).status, 401);
  const saved = await fetch(origin + "/api/portal/sms-preferences", { method: "POST", headers, body: JSON.stringify({ ...input, phone: "+13035550126" }) });
  assert.equal(saved.status, 200); assert.equal((await saved.json()).consent, true);
  assert.equal((await getCustomerSmsConsent(second)).phone, "+13035550126");
  const crossSite = await fetch(origin + "/api/portal/sms-preferences", { method: "POST", headers: { ...headers, Origin: "https://attacker.invalid" }, body: JSON.stringify(input) });
  assert.equal(crossSite.status, 403);
  await pool.query("UPDATE carrier_portal_users SET auth_version=auth_version+1 WHERE id=$1", [second.id]);
  assert.equal((await fetch(origin + "/api/portal/sms-preferences", { headers })).status, 401);
});

dbTest("Portal SMS opt-in syncs automatically to staff conversations, respects phone changes, STOP, and company isolation", async () => {
  const sharedPhone = "+13035550129";
  const otherBrokerId = (await pool.query(
    "INSERT INTO brokers(name,contact_person,email,phone,status) VALUES('Other Isolation Broker','Other Contact','other-iso@example.invalid',$1,'active') RETURNING id",
    [sharedPhone],
  )).rows[0].id;

  // Before portal opt-in, broker primary directory phone has no consent
  const beforeList = await listSms("broker", brokerId, admin, 1, cfg);
  const beforePrimary = beforeList.contacts.find(c => c.key === "primary")!;
  assert.equal(beforePrimary.consentStatus, "consent_required");
  assert.equal(beforePrimary.staffStatus, "consent_required");

  // Representative activates broker portal with explicit SMS opt-in on the company's phone
  const syncedRep = (await activate("broker", brokerId, "broker-sync-rep", { phone: sharedPhone, consent: true, disclosureVersion: SMS_DISCLOSURE_VERSION })).identity;

  // Staff SMS conversation immediately recognizes verified portal consent on both portal rep and matching company phone
  const afterList = await listSms("broker", brokerId, admin, 1, cfg);
  const portalContact = afterList.contacts.find(c => c.key === `portal:${syncedRep.id}`)!;
  const syncedPrimary = afterList.contacts.find(c => c.key === "primary")!;
  assert.equal(portalContact.consentStatus, "consent_verified");
  assert.equal(portalContact.staffStatus, "consent_verified");
  assert.equal(portalContact.consentOrigin, "portal");
  assert.equal(portalContact.consentSource, "invitation_activation");
  assert.equal(portalContact.disclosureVersion, SMS_DISCLOSURE_VERSION);
  assert.ok(portalContact.consentedAt);

  assert.equal(syncedPrimary.consentStatus, "consent_verified");
  assert.equal(syncedPrimary.consentOrigin, "portal");
  assert.equal(syncedPrimary.verifiedByRepresentative, "Fictional Representative");

  // Both contacts can prepare operational SMS without manual Record Consent
  await prepareSms("broker", brokerId, admin, { contactKey: `portal:${syncedRep.id}`, template: "general", body: "TPF: Portal synced update. Reply STOP to opt out." }, cfg);
  await prepareSms("broker", brokerId, admin, { contactKey: "primary", template: "general", body: "TPF: Primary synced update. Reply STOP to opt out." }, cfg);

  // Delivery availability remains independently enforced when live SMS is disabled
  const liveOffCfg = { ...cfg, liveEnabled: false, message: "Live SMS is disabled." };
  const liveOffList = await listSms("broker", brokerId, admin, 1, liveOffCfg);
  const liveOffPortal = liveOffList.contacts.find(c => c.key === `portal:${syncedRep.id}`)!;
  assert.equal(liveOffPortal.consentStatus, "consent_verified");
  assert.equal(liveOffPortal.staffStatus, "delivery_unavailable");
  await assert.rejects(
    prepareSms("broker", brokerId, admin, { contactKey: `portal:${syncedRep.id}`, template: "general", body: "TPF: Should block live off. Reply STOP to opt out." }, liveOffCfg),
    (err: any) => err?.status === 503,
  );

  // Cross-company isolation: another broker with the same phone never inherits consent
  const otherList = await listSms("broker", otherBrokerId, admin, 1, cfg);
  const otherPrimary = otherList.contacts.find(c => c.key === "primary")!;
  assert.equal(otherPrimary.consentStatus, "consent_required");
  await assert.rejects(
    prepareSms("broker", otherBrokerId, admin, { contactKey: "primary", template: "general", body: "TPF: Cross company must fail. Reply STOP to opt out." }, cfg),
    (err: any) => err?.status === 409,
  );

  // Phone-number change without new opt-in revokes old number and requires fresh consent for new number
  const newPhone = "+13035550131";
  await updateCustomerSmsConsent(syncedRep, { phone: newPhone, consent: false });
  const changedList = await listSms("broker", brokerId, admin, 1, cfg);
  assert.equal(changedList.contacts.find(c => c.key === `portal:${syncedRep.id}`)!.consentStatus, "consent_required");
  assert.equal(changedList.contacts.find(c => c.key === "primary")!.consentStatus, "opted_out");
  await assert.rejects(
    prepareSms("broker", brokerId, admin, { contactKey: `portal:${syncedRep.id}`, template: "general", body: "TPF: Unconsented new phone. Reply STOP to opt out." }, cfg),
    (err: any) => err?.status === 409,
  );

  // Fresh opt-in on new phone verifies new number; Twilio STOP immediately overrides it
  await updateCustomerSmsConsent(syncedRep, { phone: newPhone, consent: true, disclosureVersion: SMS_DISCLOSURE_VERSION });
  assert.equal((await listSms("broker", brokerId, admin, 1, cfg)).contacts.find(c => c.key === `portal:${syncedRep.id}`)!.consentStatus, "consent_verified");
  await inboundSms({ MessageSid: messageSid(), From: newPhone, To: cfg.from, Body: "STOP" }, cfg);
  const stoppedContact = (await listSms("broker", brokerId, admin, 1, cfg)).contacts.find(c => c.key === `portal:${syncedRep.id}`)!;
  assert.equal(stoppedContact.consentStatus, "opted_out");
  assert.equal(stoppedContact.staffStatus, "opted_out");
  await assert.rejects(
    prepareSms("broker", brokerId, admin, { contactKey: `portal:${syncedRep.id}`, template: "general", body: "TPF: Blocked after STOP. Reply STOP to opt out." }, cfg),
    (err: any) => err?.status === 409,
  );
});
