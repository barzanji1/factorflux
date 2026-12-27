import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { pool } from "../db";
import { notificationCenterRouter, registerNotificationCenter } from "../routes/notificationCenter";
import {
  unifiedDeviceStatus, webPushConfig, registerUnifiedDevice, unregisterUnifiedDevice, revokeSessionDevices, sessionBinding,
  projectExistingInboxes, deliverUnifiedPush, notificationPreference, unifiedInbox,
  updateUnifiedRead, safeNotificationDestination, type NotificationPrincipal,
} from "./unifiedNotifications";
import { projectBusinessNotifications, businessNotificationSources } from "./notificationProjection";
import { storage } from "../storage";
import { saveFuelAdvanceHistory, saveSubmissionStatusHistory } from "./operationalStatusHistory";

test("Unified notifications: all principals, persistent history, leases, retries, logout fencing and financial privacy", { timeout: 120000 }, async () => {
  const db = await pool.connect(); await db.query("BEGIN");
  const original = { ...process.env };
  process.env.PUSH_ENVIRONMENT = "development"; process.env.PUSH_FIREBASE_PROJECT_ID = "fictional-project";
  process.env.UNIFIED_NOTIFICATIONS_ENABLED = "true"; process.env.UNIFIED_PUSH_LIVE_ENABLED = "false";
  let depth = 0;
  const query = (sql: any, values?: any[]) => {
    const text = (typeof sql === "string" ? sql : sql?.text || "").trim().toLowerCase();
    if (text === "begin") return db.query(`SAVEPOINT unified_${++depth}`);
    if (text === "commit") return db.query(`RELEASE SAVEPOINT unified_${depth--}`);
    if (text === "rollback") return db.query(`ROLLBACK TO SAVEPOINT unified_${depth--}`);
    return db.query(sql, values);
  };
  const qm = mock.method(pool, "query", query);
  const cm = mock.method(pool, "connect", async () => ({ query, release() {} }));
  const suffix = randomUUID().slice(0, 8), staffId = `push-staff-${suffix}`;
  let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
  try {
    await query("INSERT INTO users(id,email,role,status,is_test_account) VALUES($1,$2,'admin','active',true)", [staffId, `${suffix}@example.invalid`]);
    const carrier = (await query("INSERT INTO clients(name,email) VALUES('Fictional Push Carrier',$1) RETURNING id", [`carrier-${suffix}@example.invalid`])).rows[0].id;
    const broker = (await query("INSERT INTO brokers(name,email,contact_person,phone) VALUES('Fictional Push Broker',$1,'Fictional Contact','5550101000') RETURNING id", [`broker-${suffix}@example.invalid`])).rows[0].id;
    const carrierUser = async (label: string) => (await query(`INSERT INTO carrier_portal_users(email,password_hash,company_name,status,carrier_id,
      client_email_verified_at,reviewed_by,access_invited_at) VALUES($1,'fictional-hash','Fictional Push Carrier','active',$2,now(),$3,now()) RETURNING id`,
    [`${label}-${suffix}@example.invalid`, carrier, staffId])).rows[0].id;
    const ca = await carrierUser("a"), cb = await carrierUser("b");
    const bu = (await query(`INSERT INTO broker_portal_users(email,password_hash,company_name,contact_name,phone,broker_id,verified_at,access_invited_at)
      VALUES($1,'fictional-hash','Fictional Push Broker','Fictional Contact','5550101000',$2,now(),now()) RETURNING id`, [`broker-user-${suffix}@example.invalid`, broker])).rows[0].id;
    const principals: NotificationPrincipal[] = [
      { role: "staff", id: staffId, version: 0, binding: sessionBinding(`staff-${suffix}`) },
      { role: "carrier", id: String(ca), companyId: carrier, version: 0, binding: sessionBinding(`carrier-${suffix}`) },
      { role: "broker", id: String(bu), companyId: broker, version: 0, binding: sessionBinding(`broker-${suffix}`) },
    ];
    const installations = { staff: randomUUID(), carrier: randomUUID(), broker: randomUUID() };
    for (const p of principals) {
      const sid = `${p.role}-${suffix}`;
      await query("INSERT INTO sessions(sid,sess,expire) VALUES($1,$2,now()+interval '1 hour')", [sid, JSON.stringify(p.role === "staff" ? { user: { id: p.id } } : { externalUser: { id: Number(p.id), role: p.role } })]);
      const token = `fictional-token-${p.role}-${suffix}`;
      const result = await registerUnifiedDevice(p, { token, platform: "web", principal: `${p.role}:${p.id}`, installationId: installations[p.role], registrationKey: p.binding });
      assert.equal(result.registered, true); assert.equal(result.deliveryEnabled, false);
    }
    await assert.rejects(registerUnifiedDevice(principals[1], { token: `fictional-token-staff-${suffix}`, platform: "web", principal: `carrier:${ca}`, installationId: installations.carrier, registrationKey: principals[1].binding }), /another account/);
    await assert.rejects(registerUnifiedDevice(principals[1], { token: `fictional-new-token-${suffix}`, platform: "web", principal: `carrier:${cb}`, installationId: installations.carrier, registrationKey: principals[1].binding }), /Account changed/);
    const staffNotice = (await query(`INSERT INTO notifications(user_id,title,message,type,entity_type,entity_id,action_url)
      VALUES($1,'SMS reply received','Sensitive $987,654.32 internal content','info','carrier',$2,$3) RETURNING id`,
    [staffId, carrier, `/clients/${carrier}?sms=1`])).rows[0].id;
    for (const p of principals.slice(1)) {
      await query(`INSERT INTO client_notifications(event_key,portal_user_id,carrier_id,broker_user_id,broker_id,title,body,destination)
        VALUES($1,$2,$3,$4,$5,'Fictional update','Sensitive $987,654.32', $6)`,
      [`fixture/${p.role}/${suffix}`, p.role === "carrier" ? Number(p.id) : null, p.role === "carrier" ? carrier : null,
        p.role === "broker" ? Number(p.id) : null, p.role === "broker" ? broker : null, p.role === "carrier" ? "/portal/notifications" : "/broker"]);
    }
    // Each pass projects a bounded batch, so drain rows left by earlier suites, then replay.
    const receipts = async () => Number((await query("SELECT count(*) AS n FROM notification_projection_receipts")).rows[0].n);
    for (let before = -1, pass = 0; pass < 100 && before !== await receipts(); pass++) { before = await receipts(); await projectExistingInboxes(); }
    await projectExistingInboxes();
    const jobs = (await query("SELECT * FROM client_push_deliveries WHERE unified AND token_id IN(SELECT id FROM client_push_tokens WHERE token LIKE $1)", [`%${suffix}`])).rows;
    assert.equal(jobs.length, 3, "Exactly one delivery per source/device after replay");
    assert.ok(jobs.every(j => !j.body.includes("$")));
    assert.equal(await deliverUnifiedPush(), false, "No provider request without explicit live enable");
    const sent: any[] = [];
    while (await deliverUnifiedPush(async m => { sent.push(m); return "fictional-accepted"; })) { /* injected transport only */ }
    assert.equal(sent.length, 3);
    assert.ok(sent.every(m => !JSON.stringify(m).includes("987,654")));
    assert.equal((await unifiedInbox(principals[0])).unread, 1, "Provider acceptance does not read the inbox");
    await updateUnifiedRead(principals[0], staffNotice, true); await updateUnifiedRead(principals[0], staffNotice, true);
    const read = await unifiedInbox(principals[0]);
    assert.equal(read.unread, 0); assert.ok(read.items[0].acknowledgedAt);
    await assert.rejects(updateUnifiedRead(principals[1], 2147483647), /not found/);
    await notificationPreference(principals[1], false);
    await query("INSERT INTO client_notifications(event_key,portal_user_id,carrier_id,title,body) VALUES($1,$2,$3,'Fictional','Still persistent')", [`preference/${suffix}`, ca, carrier]);
    await projectExistingInboxes();
    assert.equal((await unifiedInbox(principals[1])).total, 2);
    assert.equal((await query("SELECT count(*)::int n FROM client_push_deliveries WHERE source_key=$1", [`customer/${(await unifiedInbox(principals[1])).items[0].id}`])).rows[0].n, 0);
    await notificationPreference(principals[1], true);
    // Full SQL source inventory must compile against the actual schema.
    await query(`SELECT * FROM (${businessNotificationSources}) s LIMIT 1`);
    const sub = (await query(`INSERT INTO carrier_submissions(portal_user_id,carrier_id,broker_id,amount,status)
      VALUES($1,$2,$3,100,'submitted') RETURNING id`, [ca, carrier, broker])).rows[0].id;
    await projectBusinessNotifications(); await projectBusinessNotifications();
    assert.equal((await query("SELECT count(*)::int n FROM notifications WHERE metadata::jsonb->>'sourceEvent'=$1", [`submission/${sub}`])).rows[0].n >= 1, true);
    await query(`INSERT INTO client_funding_events(submission_id,from_status,to_status,actor_id,actor_name)
      VALUES($1,'received','under_review',$2,'Fictional Staff')`, [sub, staffId]);
    await projectBusinessNotifications();
    assert.equal((await query("SELECT count(DISTINCT portal_user_id)::int n FROM client_notifications WHERE submission_id=$1", [sub])).rows[0].n, 2, "All authorized carrier representatives receive persistent history");
    await saveSubmissionStatusHistory(sub, { status: "rejected" }, staffId);
    const invoice = (await query(`INSERT INTO invoices(invoice_number,client_id,broker_id,load_id,amount,status)
      VALUES($1,$2,$3,NULL,1000,'funded') RETURNING id`, [`PUSH-${suffix}`, carrier, broker])).rows[0].id;
    const payout = (await query(`INSERT INTO payouts(invoice_id,client_id,invoice_amount,advance_rate,fee_rate,advance_amount,fee_amount,reserve_amount,net_payout)
      VALUES($1,$2,1000,95,2,950,20,50,930) RETURNING id`, [invoice, carrier])).rows[0].id;
    await storage.updatePayout(payout, { paymentStatus: "advance_paid", advancePaidAt: new Date(), advancePaidBy: staffId });
    assert.equal((await query("SELECT count(*)::int n FROM event_ledger WHERE entity_type='payout' AND entity_id=$1 AND event_type='payout_status_changed'", [payout])).rows[0].n, 1);
    const fuel = await saveFuelAdvanceHistory(null, { carrierName: "Fictional Push Carrier", carrierId: carrier,
      advanceAmount: "50", advanceDate: new Date(), pickupState: "UT", deliveryState: "CO", processedBy: staffId }, staffId);
    await saveFuelAdvanceHistory(fuel.id, { status: "paid", paid: true }, staffId);
    await projectBusinessNotifications();
    const financialSnapshot = (await query("SELECT row_to_json(p) value FROM payouts p WHERE id=$1", [payout])).rows[0].value;
    await projectExistingInboxes();
    let claimed: any;
    await deliverUnifiedPush(async () => { throw Object.assign(new Error("Fictional unavailable"), { code: "messaging/unavailable" }); });
    claimed = (await query("SELECT * FROM client_push_deliveries WHERE unified AND state='queued' AND attempts=1 ORDER BY id LIMIT 1")).rows[0];
    assert.ok(claimed, "Transient failures are retried, not lost");
    assert.equal((await query("SELECT count(*)::int n FROM notification_delivery_attempts WHERE delivery_id=$1", [claimed.id])).rows[0].n, 1);
    await query("UPDATE client_push_deliveries SET next_attempt_at=now() WHERE id=$1", [claimed.id]);
    await deliverUnifiedPush(async () => { throw Object.assign(new Error("Fictional expired token"), { code: "messaging/registration-token-not-registered" }); });
    assert.equal((await query("SELECT active FROM client_push_tokens WHERE id=$1", [claimed.token_id])).rows[0].active, false);
    assert.equal((await query("SELECT state FROM client_push_deliveries WHERE id=$1", [claimed.id])).rows[0].state, "skipped");
    await query(`UPDATE client_push_deliveries SET state='sending',attempts=5,claimed_at=now()-interval '3 minutes' WHERE id=$1`, [claimed.id]);
    await deliverUnifiedPush(async () => "fictional-accepted");
    assert.equal((await query("SELECT state FROM client_push_deliveries WHERE id=$1", [claimed.id])).rows[0].state, "failed");
    assert.deepEqual((await query("SELECT row_to_json(p) value FROM payouts p WHERE id=$1", [payout])).rows[0].value, financialSnapshot,
      "Push outages and retries never mutate committed financial records");
    // Rotation reuses the same installation and revokes its previous token.
    await registerUnifiedDevice(principals[2], { token: `fictional-rotated-token-${suffix}`, platform: "web", principal: `broker:${bu}`, installationId: installations.broker, registrationKey: principals[2].binding });
    assert.equal((await query("SELECT count(*)::int n FROM client_push_tokens WHERE broker_user_id=$1 AND active", [bu])).rows[0].n, 1);
    // Account/company reassignment cannot expose history from its previous binding.
    const moved = { ...principals[1], companyId: carrier + 100000 };
    assert.equal((await unifiedInbox(moved)).total, 0);
    await assert.rejects(updateUnifiedRead(moved, (await unifiedInbox(principals[1])).items[0].id), /not found/);
    // Origin and ownership apply to the shared endpoints independently of UI.
    const app = express(); app.use(express.json());
    registerNotificationCenter(app);
    app.use(notificationCenterRouter(async () => principals[0]));
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server!.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    const preflight = await fetch(url + "/api/notification-center/device", { method: "OPTIONS", headers: {
      Origin: "capacitor://localhost", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type",
    } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "capacitor://localhost");
    assert.equal((await fetch(url + "/read-all", { method: "POST", headers: { Origin: "https://evil.invalid", "Sec-Fetch-Site": "cross-site" } })).status, 403);
    assert.equal((await fetch(url + "/read-all", { method: "POST", headers: { Origin: "https://preview.invalid", "Sec-Fetch-Site": "same-origin" } })).status, 200);
    assert.equal(safeNotificationDestination("broker", "/clients/1"), "/broker/preferences");
    assert.equal(safeNotificationDestination("staff", "//evil.invalid"), "/profile?notifications=1");
    await revokeSessionDevices(principals[0].binding);
    await assert.rejects(registerUnifiedDevice(principals[0], { token: `new-after-logout-${suffix}`, platform: "web", principal: `staff:${staffId}`, installationId: installations.staff, registrationKey: principals[0].binding }), /signed out/);
    assert.equal((await query("SELECT active FROM client_push_tokens WHERE staff_user_id=$1", [staffId])).rows[0].active, false);
    await unregisterUnifiedDevice(principals[1], { token: `fictional-token-broker-${suffix}`, principal: `carrier:${ca}`, registrationKey: principals[1].binding });
    assert.equal((await query("SELECT count(*)::int n FROM client_push_tokens WHERE broker_user_id=$1 AND active", [bu])).rows[0].n, 1, "Cannot unregister another principal's token");
    for (const p of principals.slice(1)) {
      const principal = `${p.role}:${p.id}`;
      const registrationKey = p.binding;
      // The invalid-token case above may have retired this first installation.
      await registerUnifiedDevice(p, { token: `fictional-primary-${p.role}-${suffix}`, platform: "web", principal,
        installationId: installations[p.role], registrationKey });
      const installationId = randomUUID();
      const token = `fictional-other-${p.role}-${suffix}`;
      await registerUnifiedDevice(p, { token, platform: "web", principal, installationId, registrationKey });
      assert.deepEqual(await unifiedDeviceStatus(p, installationId), { registered: true });
      assert.deepEqual(await unifiedDeviceStatus({ ...p, binding: sessionBinding('other') }, installationId), { registered: false });
      const other = p.role === 'carrier' ? principals[2] : principals[1];
      assert.deepEqual(await unifiedDeviceStatus(other, installationId), { registered: false });
      await assert.rejects(registerUnifiedDevice(other, {token: `fictional-conflict-${p.role}-${suffix}`, platform:'web',
        principal: `${other.role}:${other.id}`, installationId, registrationKey: other.binding}), /another account/);
      await notificationPreference(p, false);
      assert.equal((await notificationPreference(p)).pushEnabled, false);
      assert.equal((await notificationPreference(other)).pushEnabled, true);
      await notificationPreference(p, true);
      await unregisterUnifiedDevice(p, {token, principal, registrationKey});
      assert.equal((await unifiedDeviceStatus(p, installationId)).registered, false);
      assert.equal((await unifiedDeviceStatus(p, installations[p.role])).registered, true);
    }
    // Both sessions must remain valid for both directions of the ownership check.
    for (const p of principals.slice(1)) {
      await revokeSessionDevices(p.binding);
      assert.equal((await unifiedDeviceStatus(p, installations[p.role])).registered, false);
    }
    Object.assign(process.env, { PUSH_WEB_API_KEY: 'AIza' + 'x'.repeat(35), PUSH_WEB_APP_ID: '1:123:web:abcdef', PUSH_WEB_SENDER_ID: '123', PUSH_WEB_VAPID_KEY: 'invalid' });
    assert.equal(webPushConfig('example'), null);
    process.env.PUSH_WEB_VAPID_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url');
    assert.equal(webPushConfig('example'), null, 'Reject invalid public keys before prompting');
    process.env.PUSH_WEB_VAPID_KEY = (await import('node:crypto')).createECDH('prime256v1').generateKeys().toString('base64url');
    assert.equal(webPushConfig('example')?.projectId, 'example');
    process.env.PUSH_WEB_SENDER_ID = '246';
    assert.equal(webPushConfig('example'), null);
    process.env.PUSH_ENVIRONMENT = "production";
    assert.equal(await deliverUnifiedPush(async () => { throw new Error("Must not send"); }), false);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())); }
    qm.mock.restore(); cm.mock.restore(); await db.query("ROLLBACK"); db.release(); await pool.end();
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  }
});
