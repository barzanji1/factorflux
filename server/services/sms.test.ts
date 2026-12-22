import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { pool } from "../db";
import { normalizeSmsPhone, smsSegments, smsKeyword, mergeSmsStatus, smsTemplates } from "../../shared/sms";
import { smsConfig, twilioCreate, validTwilioSignature, type SmsConfig } from "./smsPolicy";
import { associateSms, dispatchSms, inboundSms, listSms, prepareSms, queueSms, reviewSms, saveSmsConsent, smsActor, statusSms, type SmsActor } from "./sms";
import { registerSmsRoutes, isSmsWebhookPath } from "../routes/sms";

test("SMS phone normalization rejects extensions, arbitrary text and invalid lengths", () => {
  assert.equal(normalizeSmsPhone("(303) 555-0100"), "+13035550100");
  assert.equal(normalizeSmsPhone("+44 7700 900123"), "+447700900123");
  for (const value of ["555", "3035550100 ext 2", "3035550100;2", "garbage"]) assert.equal(normalizeSmsPhone(value), null);
});
test("SMS segments count GSM extensions and UTF-16 correctly", () => {
  assert.equal(smsSegments("a".repeat(160)).segments, 1);
  assert.equal(smsSegments("a".repeat(161)).segments, 2);
  assert.equal(smsSegments("^".repeat(80)).segments, 1);
  assert.equal(smsSegments("^".repeat(81)).segments, 2);
  assert.equal(smsSegments("😀".repeat(35)).units, 70);
  assert.equal(smsSegments("😀".repeat(36)).segments, 2);
  assert.equal(smsSegments("hello").encoding, "GSM-7");
});
test("SMS opt-out variants, HELP and START are distinct; late statuses never downgrade delivered", () => {
  for (const word of ["STOP", "stopall", "UNSUBSCRIBE", "cancel", "quit", "REVOKE", "OPTOUT"]) assert.equal(smsKeyword(word), "stop");
  assert.equal(smsKeyword(" HELP "), "help");
  assert.equal(smsKeyword("START"), "start");
  assert.equal(smsKeyword("please stop by"), "message");
  for (const status of ["queued", "sent", "failed", "undelivered"]) assert.equal(mergeSmsStatus("delivered", status), "delivered");
  assert.equal(smsTemplates.length, 8);
});
test("Twilio signatures bind exact URL and parameters, not the Host header", () => {
  const token = "fictional-signature-fixture";
  const url = "https://sms.example.invalid/api/sms/webhooks/inbound";
  const fields = { Body: "hello", From: "+13035550100" };
  const sig = createHmac("sha1", token).update(url + "BodyhelloFrom+13035550100").digest("base64");
  assert(validTwilioSignature(token, url, fields, sig));
  assert(!validTwilioSignature(token, url + "?x=1", fields, sig));
  assert(!validTwilioSignature(token, url, { ...fields, Body: "changed" }, sig));
  assert(!validTwilioSignature(token, url, { Body: ["hello"] }, sig));
  assert(!isSmsWebhookPath("/api/sms/webhooks/anything"));
  assert(isSmsWebhookPath("/api/sms/webhooks/inbound"));
  assert(!isSmsWebhookPath("/api/sms/webhooks/inbound/evil"));
});
test("Live transport is off by default and cannot activate in development with production credentials", () => {
  assert.equal(smsConfig({ NODE_ENV: "development", SMS_PRODUCTION_LIVE_ENABLED: "true" }).liveEnabled, false);
  assert.equal(smsConfig({ NODE_ENV: "production" }).liveEnabled, false);
});
const isolated = process.env.NODE_ENV === "test" && /^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL || "");
const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !isolated }, fn);
const suffix = randomUUID();
const admin: SmsActor = { id: `sms-admin-${suffix}`, role: "admin", privileged: true };
const staff: SmsActor = { id: `sms-staff-${suffix}`, role: "employee", privileged: false };
const other: SmsActor = { id: `sms-other-${suffix}`, role: "employee", privileged: false };
const phone = "+13035550101";
const cfg: SmsConfig = { ...smsConfig({ NODE_ENV: "test" }), liveEnabled: true, environment: "test", from: "+13035550100", accountSid: `AC${"1".repeat(32)}`, authToken: "fictional-test-token", messagingServiceSid: `MG${"2".repeat(32)}`, callbackBase: "https://sms.fixture.invalid", configured: true, webhooksEnabled: true, dailySegments: 1000 };
test("Twilio adapter uses form encoding, configured sender and callback without leaking error content", async () => {
  const original = globalThis.fetch;
  let called = false;
  try {
    globalThis.fetch = (async (url, init) => {
      called = true;
      assert.equal(String(url), `https://api.twilio.com/2010-04-01/Accounts/${cfg.accountSid}/Messages.json`);
      assert.equal(init?.method, "POST");
      assert.equal((init?.headers as Record<string, string>)["Content-Type"], "application/x-www-form-urlencoded");
      const body = init?.body as URLSearchParams;
      assert.equal(body.get("From"), cfg.from);
      assert.equal(body.get("MessagingServiceSid"), cfg.messagingServiceSid);
      assert.equal(body.get("StatusCallback"), `${cfg.callbackBase}/api/sms/webhooks/status/fixture-id`);
      return Response.json({ code: 21610, message: "Fictional sensitive provider text" }, { status: 400 });
    }) as typeof fetch;
    await assert.rejects(twilioCreate(cfg, { id: "fixture-id", phone, body: "Fictional" }), (error: any) => {
      assert.equal(error.providerCode, 21610);
      assert.equal(error.definitelyNotAccepted, true);
      assert(!JSON.stringify(error).includes("sensitive"));
      assert(!error.message.includes("sensitive"));
      return true;
    });
    called = false;
    await assert.rejects(twilioCreate({ ...cfg, liveEnabled: false }, { id: "fixture-id", phone, body: "Fictional" }), /disabled/);
    assert.equal(called, false);
  } finally { globalThis.fetch = original; }
});
const consent = { contactKey: "primary", state: "granted", source: "Signed operational consent form", evidence: "Fictional contact explicitly consented to operational TPF SMS", disclosureVersion: "test-v1", affirmed: true };
const draft = { contactKey: "primary", template: "general", body: "TPF: Fictional operational update. Reply STOP to opt out." };
let carrier: number, second: number, broker: number, origin: string, server: any;
let sidCounter = 10;
const sid = () => `SM${String(sidCounter++).padStart(32, "0")}`;
async function ready(type: "carrier" | "broker" = "carrier", id = carrier) {
  await saveSmsConsent(type, id, admin, consent, cfg);
  const p = await prepareSms(type, id, staff, draft, cfg);
  await queueSms(type, id, staff, p.confirmationToken, randomUUID(), cfg);
  return p.confirmationToken;
}
before(async () => {
  if (!isolated) return;
  Object.assign(process.env, {
    SMS_TEST_ACCOUNT_SID: cfg.accountSid, SMS_TEST_AUTH_TOKEN: cfg.authToken,
    SMS_TEST_FROM: cfg.from, SMS_TEST_MESSAGING_SERVICE_SID: cfg.messagingServiceSid,
    SMS_TEST_CALLBACK_BASE: cfg.callbackBase, SMS_TEST_WEBHOOKS_ENABLED: "true", SMS_TEST_ADVANCED_OPTOUT_CONFIRMED: "true",
  });
  await pool.query(await readFile("migrations/0086_two_way_sms.sql", "utf8"));
  for (const a of [admin, staff, other]) await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,$3,'active')", [a.id, `${a.id}@example.invalid`, a.role]);
  carrier = (await pool.query("INSERT INTO clients(name,contact_person,phone,status,assigned_processor,reserves) VALUES('Fictional SMS Carrier','Fictional Contact',$1,'active',$2,432.10) RETURNING id", [phone, staff.id])).rows[0].id;
  second = (await pool.query("INSERT INTO clients(name,contact_person,phone,status,assigned_processor) VALUES('Other Fictional SMS Carrier','Other Contact',$1,'active',$2) RETURNING id", ["+13035550102", other.id])).rows[0].id;
  broker = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status,assigned_processor) VALUES('Fictional SMS Broker','Fictional Broker Contact','sms@example.invalid','+13035550103','active',$1) RETURNING id", [staff.id])).rows[0].id;
  const app = express(); app.use(express.json()); app.use(express.urlencoded({ extended: false }));
  registerSmsRoutes(app, (req: any, res, next) => { const a = [admin, staff, other].find(a => a.id === req.get("x-fixture-staff")); if (!a) { res.sendStatus(401); return; } req.user = a; next(); });
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise<void>(resolve => server.close(resolve)); if (isolated) await pool.end(); });
dbTest("SMS rejects missing authentication, foreign assignments, explicit module denies and nonstaff", async () => {
  assert.equal((await fetch(`${origin}/api/sms/carrier/${carrier}`)).status, 401);
  await assert.rejects(listSms("carrier", carrier, other, 1, cfg), /not assigned/);
  await assert.rejects(saveSmsConsent("carrier", carrier, staff, consent, cfg), /manager/);
  const actor = await smsActor(staff.id, "carrier"); assert.equal(actor.id, staff.id);
  await pool.query("INSERT INTO user_permissions(user_id,permission,granted) VALUES($1,'__none__',false)", [staff.id]);
  await assert.rejects(smsActor(staff.id, "carrier"), /not authorized/);
  await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [staff.id]);
  await pool.query("UPDATE users SET status='inactive' WHERE id=$1", [other.id]);
  await assert.rejects(smsActor(other.id, "carrier"), /Active staff/);
  await pool.query("UPDATE users SET status='active' WHERE id=$1", [other.id]);
});
dbTest("Composer requires registered contacts and safe templates; disabled live mode is explicit", async () => {
  await saveSmsConsent("carrier", carrier, admin, consent, cfg);
  await assert.rejects(prepareSms("carrier", carrier, staff, { ...draft, contactKey: "arbitrary:+13035550199" }, cfg), /registered/);
  await assert.rejects(prepareSms("carrier", carrier, staff, { ...draft, template: "payment_reminder" }, cfg), /Twilio approval/);
  await assert.rejects(prepareSms("carrier", carrier, staff, { ...draft, template: "funding_completed" }, cfg), /completed carrier payout/);
  await assert.rejects(prepareSms("carrier", carrier, staff, draft, { ...cfg, liveEnabled: false }), /disabled/);
});
dbTest("Confirmation binds actor/company/content; duplicate confirmation queues only one attempt", async () => {
  const prepared = await prepareSms("carrier", carrier, staff, draft, cfg);
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 10 }, () => queueSms("carrier", carrier, staff, prepared.confirmationToken, key, cfg)));
  assert.equal(new Set(results.map(r => r.message.id)).size, 1);
  await assert.rejects(queueSms("carrier", carrier, other, prepared.confirmationToken, key, cfg), /not found/);
  const changed = await prepareSms("carrier", carrier, staff, { ...draft, body: "TPF: A different update. Reply STOP to opt out." }, cfg);
  await assert.rejects(queueSms("carrier", carrier, staff, changed.confirmationToken, key, cfg), /different content/);
  let calls = 0;
  await Promise.all([dispatchSms(cfg, async () => { calls++; return { sid: sid(), status: "sent" }; }), dispatchSms(cfg, async () => { calls++; return { sid: sid(), status: "sent" }; })]);
  assert.equal(calls, 1);
});
dbTest("Signed-status processing handles callback-before-create response and late status ordering", async () => {
  const id = await ready();
  const providerSid = sid();
  await dispatchSms(cfg, async () => {
    await statusSms(id, { MessageSid: providerSid, MessageStatus: "delivered", From: cfg.from, To: phone }, cfg);
    return { sid: providerSid, status: "accepted" };
  });
  for (const status of ["queued", "sent", "undelivered"]) await statusSms(id, { MessageSid: providerSid, MessageStatus: status, From: cfg.from, To: phone }, cfg);
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "delivered");
  await assert.rejects(statusSms(id, { MessageSid: sid(), MessageStatus: "delivered", From: cfg.from, To: phone }, cfg), /mismatch/);
});
dbTest("Ambiguous provider acceptance and stale dispatch leases never auto-resend", async () => {
  const id = await ready();
  let attempts = 0;
  await dispatchSms(cfg, async () => { attempts++; throw new Error("Simulated timeout AFTER potential acceptance"); });
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "sent" }; });
  assert.equal(attempts, 1);
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "acceptance_unknown");
  await pool.query("UPDATE sms_messages SET status='sending',lease_until=now()-interval '1 minute' WHERE id=$1", [id]);
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "sent" }; });
  assert.equal(attempts, 1);
});
dbTest("50 inbound callback replays create one message and one desktop alert per authorized staff", async () => {
  const providerSid = sid();
  const input = { MessageSid: providerSid, From: phone, To: cfg.from, Body: "Fictional reply" };
  await Promise.all(Array.from({ length: 50 }, () => inboundSms(input, cfg)));
  const m = await pool.query("SELECT * FROM sms_messages WHERE provider_sid=$1", [providerSid]);
  assert.equal(m.rowCount, 1); assert.equal(m.rows[0].entity_id, carrier);
  const alerts = await pool.query("SELECT actor_id,count(*)::int n FROM sms_events WHERE message_id=$1 AND action='desktop_alert' GROUP BY actor_id", [m.rows[0].id]);
  assert(alerts.rows.length >= 2); assert(alerts.rows.every(r => r.n === 1));
  assert(!alerts.rows.some(r => r.actor_id === other.id));
});
dbTest("STOP cancels queued messages across linked companies; HELP does not opt in; START requires fresh evidence", async () => {
  const id = await ready();
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "STOP" }, cfg);
  let attempts = 0;
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "sent" }; });
  assert.equal(attempts, 0);
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "cancelled");
  await assert.rejects(saveSmsConsent("carrier", carrier, admin, consent, cfg), /cannot override STOP/);
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "HELP" }, cfg);
  assert((await listSms("carrier", carrier, admin, 1, cfg)).contacts[0].suppressed);
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "START" }, cfg);
  assert(!(await listSms("carrier", carrier, admin, 1, cfg)).contacts[0].suppressed);
  await prepareSms("carrier", carrier, staff, draft, cfg);
});
dbTest("Changed recipient binding and revoked staff permissions block dispatch", async () => {
  const id = await ready();
  await pool.query("UPDATE clients SET phone='+13035550109' WHERE id=$1", [carrier]);
  let attempts = 0;
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "sent" }; });
  assert.equal(attempts, 0);
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "cancelled");
  await pool.query("UPDATE clients SET phone=$2 WHERE id=$1", [carrier, phone]);
  await ready();
  await pool.query("INSERT INTO user_permissions(user_id,permission,granted) VALUES($1,'__none__',false)", [staff.id]);
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "sent" }; });
  assert.equal(attempts, 0);
  await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [staff.id]);
});
dbTest("Shared numbers route to most recent outbound company; shared numbers with no outbound history are quarantined for review", async () => {
  await pool.query("UPDATE brokers SET phone=$2 WHERE id=$1", [broker, phone]);
  await saveSmsConsent("broker", broker, admin, consent, cfg);
  // Carrier previously sent outbound SMS to `phone`, so a reply routes to carrier.
  const routedSid = sid();
  await inboundSms({ MessageSid: routedSid, From: phone, To: cfg.from, Body: "Reply to carrier thread" }, cfg);
  const routed = (await pool.query("SELECT * FROM sms_messages WHERE provider_sid=$1", [routedSid])).rows[0];
  assert.equal(routed.entity_type, "carrier");
  assert.equal(routed.entity_id, carrier);
  // Unknown / shared number with no prior outbound SMS is quarantined for privileged review.
  const sharedNoOutbound = "+13035550166";
  await pool.query("INSERT INTO clients(name,contact_person,phone,status,assigned_processor) VALUES('Shared Carrier A','Contact A',$1,'active',$2)", [sharedNoOutbound, staff.id]);
  await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status,assigned_processor) VALUES('Shared Broker B','Contact B','sharedb@example.invalid',$1,'active',$2)", [sharedNoOutbound, staff.id]);
  const providerSid = sid();
  await inboundSms({ MessageSid: providerSid, From: sharedNoOutbound, To: cfg.from, Body: "Fictional ambiguous reply" }, cfg);
  const m = (await pool.query("SELECT * FROM sms_messages WHERE provider_sid=$1", [providerSid])).rows[0];
  assert.equal(m.entity_id, null);
  assert((await reviewSms(admin, 1, cfg)).items.some(r => r.id === m.id));
  await assert.rejects(reviewSms(staff, 1, cfg), /Manager/);
  await assert.rejects(associateSms(staff, m.id, { entityType: "broker", entityId: broker, contactKey: "primary", note: "Fictional reviewer note" }, cfg), /Manager/);
  await pool.query("UPDATE brokers SET phone=$2 WHERE id=$1", [broker, sharedNoOutbound]);
  await associateSms(admin, m.id, { entityType: "broker", entityId: broker, contactKey: "primary", note: "Verified company with fictional contact" }, cfg);
  assert.equal((await pool.query("SELECT entity_id FROM sms_messages WHERE id=$1", [m.id])).rows[0].entity_id, broker);
  const ev = (await pool.query("SELECT data FROM sms_events WHERE message_id=$1 AND action='manual_association'", [m.id])).rows[0];
  assert.equal(ev.data.grantsConsent, false);
  await pool.query("UPDATE brokers SET phone=$2 WHERE id=$1", [broker, phone]);
});
dbTest("Broker contacts, pagination and environment boundaries work without financial writes", async () => {
  const r = await listSms("broker", broker, staff, 1, cfg);
  assert.equal(r.contacts[0].phone, phone);
  assert((await listSms("carrier", carrier, admin, 1, cfg)).items.length <= 15);
  assert.equal((await listSms("carrier", carrier, admin, 1, { ...cfg, environment: "production" })).total, 0);
  assert.equal((await pool.query("SELECT reserves FROM clients WHERE id=$1", [carrier])).rows[0].reserves, "432.10");
});
dbTest("Unsigned callbacks fail closed and staff mutation rejects cross-site origins", async () => {
  assert.equal((await fetch(`${origin}/api/sms/webhooks/inbound`, { method: "POST", body: new URLSearchParams({ Body: "hello" }) })).status, 403);
  assert.equal((await fetch(`${origin}/api/sms/carrier/${carrier}/prepare`, { method: "POST", headers: { "x-fixture-staff": admin.id, "Content-Type": "application/json", Origin: "https://untrusted.invalid" }, body: JSON.stringify(draft) })).status, 403);
});
function signedRequest(path: string, fields: Record<string, string>, signatureOverride?: string) {
  const signed = createHmac("sha1", cfg.authToken).update(cfg.callbackBase + path + Object.keys(fields).sort().map(k => k + fields[k]).join("")).digest("base64");
  return fetch(origin + path, { method: "POST", headers: { "x-twilio-signature": signatureOverride || signed }, body: new URLSearchParams(fields) });
}
dbTest("Configured signed HTTP callbacks validate account, recipient, signature and idempotent acknowledgement", async () => {
  const path = "/api/sms/webhooks/inbound";
  const fields = { AccountSid: cfg.accountSid, MessageSid: sid(), MessagingServiceSid: cfg.messagingServiceSid, From: "+13035550177", To: cfg.from, Body: "Fictional unknown sender", NumMedia: "0" };
  assert.equal((await signedRequest(path, fields, "invalid")).status, 403);
  assert.equal((await signedRequest(path, { ...fields, AccountSid: `AC${"9".repeat(32)}` })).status, 403);
  assert.equal((await signedRequest(path, { ...fields, To: "+13035550199" })).status, 400);
  assert.equal((await signedRequest(path, { ...fields, NumMedia: "1" })).status, 400);
  const durations = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const response = await signedRequest(path, fields);
    assert.equal(response.status, 200); assert.match(await response.text(), /<Response\/>/);
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({ smsCallbackMedianMs: durations[10], smsCallbackP95Ms: durations[18] }));
  assert(durations[18] < 500, "Isolated healthy callback acknowledgement P95 must remain below 500ms");
  assert.equal((await pool.query("SELECT count(*)::int n FROM sms_messages WHERE provider_sid=$1", [fields.MessageSid])).rows[0].n, 1);
});
dbTest("Manual revocation suppresses all company links and blocks outbound sending", async () => {
  await saveSmsConsent("carrier", carrier, admin, { ...consent, state: "revoked" }, cfg);
  assert((await listSms("broker", broker, admin, 1, cfg)).contacts[0].suppressed);
  await assert.rejects(prepareSms("broker", broker, staff, draft, cfg), /opted out|suppressed/i);
});
dbTest("Known provider rate-limit rejection retries with bounds; daily segment budget prevents provider calls", async () => {
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "START" }, cfg);
  const id = await ready();
  let attempts = 0;
  await dispatchSms(cfg, async () => { attempts++; throw Object.assign(new Error("Fictional 429"), { definitelyNotAccepted: true, retryable: true }); });
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "queued");
  await pool.query("UPDATE sms_messages SET next_attempt_at=now() WHERE id=$1", [id]);
  await dispatchSms(cfg, async () => { attempts++; return { sid: sid(), status: "accepted" }; });
  assert.equal(attempts, 2);
  await ready();
  await dispatchSms({ ...cfg, dailySegments: 1 }, async () => { attempts++; return { sid: sid(), status: "accepted" }; });
  assert.equal(attempts, 2, "No provider request after usage ceiling is reached");
});
dbTest("Provider opt-out rejections and delivery callbacks revoke consent and block later dispatch", async () => {
  const id = await ready();
  await dispatchSms(cfg, async () => {
    throw Object.assign(new Error("Provider opt-out"), { definitelyNotAccepted: true, providerCode: 21610 });
  });
  assert.equal((await pool.query("SELECT status FROM sms_messages WHERE id=$1", [id])).rows[0].status, "failed");
  assert((await listSms("carrier", carrier, admin, 1, cfg)).contacts[0].suppressed);
  await assert.rejects(saveSmsConsent("carrier", carrier, admin, consent, cfg), /cannot override STOP/);
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "START" }, cfg);
  const next = await ready();
  await statusSms(next, { MessageSid: sid(), MessageStatus: "undelivered", ErrorCode: "21610", From: cfg.from, To: phone }, cfg);
  await assert.rejects(prepareSms("carrier", carrier, staff, draft, cfg), /opted out|suppressed/i);
  assert((await listSms("carrier", carrier, admin, 1, cfg)).contacts[0].suppressed);
  await inboundSms({ MessageSid: sid(), From: phone, To: cfg.from, Body: "START" }, cfg);
  await saveSmsConsent("carrier", carrier, admin, consent, cfg);
});
dbTest("Funding template uses a real completed payout, not funded status alone; owner and branch contacts are listed", async () => {
  const invoice = (await pool.query("INSERT INTO invoices(invoice_number,client_id,load_id,amount,status) VALUES($1,$2,NULL,100,'funded') RETURNING id", [`SMS-${suffix}`, carrier])).rows[0].id;
  const payout = (await pool.query(`INSERT INTO payouts(invoice_id,client_id,invoice_amount,advance_rate,fee_rate,advance_amount,fee_amount,reserve_amount,net_payout,payment_status)
    VALUES($1,$2,100,80,3,80,3,20,77,'complete') RETURNING id`, [invoice, carrier])).rows[0].id;
  const template = smsTemplates.find(t => t.id === "funding_completed")!;
  await assert.rejects(prepareSms("carrier", carrier, staff, { ...draft, template: template.id, body: template.body, payoutId: payout }, cfg), /verified completed payment/);
  await pool.query("UPDATE payouts SET advance_paid_at=now() WHERE id=$1", [payout]);
  const prepared = await prepareSms("carrier", carrier, staff, { ...draft, template: template.id, body: template.body, payoutId: payout }, cfg);
  assert(prepared.body.includes(`SMS-${suffix}`)); assert(!prepared.body.includes("{{"));
  await pool.query("UPDATE clients SET owners=$2 WHERE id=$1", [carrier, JSON.stringify([{ firstName: "Fictional", lastName: "Owner", phone: "+13035550108" }])]);
  const owner = (await listSms("carrier", carrier, admin, 1, cfg)).contacts.find(c => c.key.startsWith("owner:"))!;
  assert(owner); assert.equal(owner.suppressed, false);
  await pool.query("INSERT INTO broker_branches(broker_id,branch_name,contact_name,phone,status) VALUES($1,'Fictional Branch','Fictional Branch Contact','+13035550107','active')", [broker]);
  const branch = (await listSms("broker", broker, admin, 1, cfg)).contacts.find(c => c.key.startsWith("branch:"))!;
  assert(branch); assert.equal(branch.suppressed, false);
});
dbTest("Inbound SMS matches active registered contacts by normalized E.164 phone without prior sms_consents and deduplicates MessageSid", async () => {
  await pool.query("UPDATE clients SET phone='(303) 555-0102' WHERE id=$1", [second]);
  const providerSid = sid();
  await inboundSms({ MessageSid: providerSid, From: "+13035550102", To: cfg.from, Body: "gotit" }, cfg);
  await inboundSms({ MessageSid: providerSid, From: "+13035550102", To: cfg.from, Body: "gotit" }, cfg);
  const rows = await pool.query("SELECT * FROM sms_messages WHERE provider_sid=$1", [providerSid]);
  assert.equal(rows.rowCount, 1);
  assert.equal(rows.rows[0].entity_type, "carrier");
  assert.equal(rows.rows[0].entity_id, second);
  assert.equal(rows.rows[0].direction, "inbound");
  assert.equal(rows.rows[0].status, "received");
  assert.equal(rows.rows[0].contact_name, "Other Contact");
  const history = await listSms("carrier", second, admin, 1, cfg);
  assert(history.items.some((item: any) => item.body === "gotit" && item.direction === "inbound" && item.contact_name === "Other Contact"));
});
dbTest("Outbound SMS accepts plain free-form message bodies without mandatory TPF or STOP compliance text", async () => {
  const prepared = await prepareSms("carrier", carrier, staff, { contactKey: "primary", template: "general", body: "Hey, please send over the BOL when you have a moment." }, cfg);
  assert.equal(prepared.body, "Hey, please send over the BOL when you have a moment.");
  const queued = await queueSms("carrier", carrier, staff, prepared.confirmationToken, randomUUID(), cfg);
  assert.equal(queued.message.status, "queued");
});
