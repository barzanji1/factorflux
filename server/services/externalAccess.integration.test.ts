import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import session from "express-session";
import { pool } from "../db";
import { createExternalAccess, deactivateExternal, reactivateExternal, tokenHash, credentialRealms, invitationSelect, safeInvitation } from "./externalAccess";
import { registerExternalAccessRoutes } from "../routes/externalAccess";
import { registerUnifiedAuth } from "../routes/unifiedAuth";
import { requireClientJwt, createClientAuth } from "./clientApiAuth";
import { brokerIdentity } from "./brokerPortalAuth";
import { currentExternal } from "./accessSession";
import type { RequestHandler } from "express";

after(() => pool.end());
const password = "Fictional-access-test-291!";
const name = `access-${randomUUID().slice(0, 10)}`;
const mail: Array<{ to: string; token: string; kind: string }> = [];
const access = createExternalAccess(async data => { mail.push(data); return true; });
let admin: string, carrier: number, otherCarrier: number, broker: number;
const accounts: number[] = [], invitations: number[] = [];
async function invite(role: "carrier" | "broker", companyId: number, address: string) {
  const result = await access.issue(role, companyId, `${address}-${name}@example.invalid`, admin);
  invitations.push(result.invitation.id);
  return { ...result, token: mail.at(-1)!.token };
}
async function activate(role: "carrier" | "broker", companyId: number, address: string) {
  const item = await invite(role, companyId, address);
  await access.activate({ token: item.token, displayName: "Fictional Representative", password });
  const realm = (await credentialRealms(item.invitation.email))[0];
  if (role === "carrier") accounts.push(Number(realm.id));
  return { ...item, id: Number(realm.id) };
}

test("invitation-only external access: real PostgreSQL isolation, lifecycle and authorization", { timeout: 120000 }, async t => {
  // This test must never operate on the application's configured real database.
  const where = (await pool.query("SELECT current_database() AS db,current_user AS actor")).rows[0];
  assert.equal(where.db, "postgres");
  assert.equal(where.actor, "incident_test");
  admin = `${name}-staff`;
  await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,'admin','active')", [admin, `${name}@example.invalid`]);
  carrier = (await pool.query("INSERT INTO clients(name,status) VALUES($1,'active') RETURNING id", [name])).rows[0].id;
  otherCarrier = (await pool.query("INSERT INTO clients(name,status) VALUES($1,'active') RETURNING id", [`other-${name}`])).rows[0].id;
  broker = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status) VALUES($1,'Fictional Contact',$2,'5550101111','active') RETURNING id", [name, `${name}-broker-company@example.invalid`])).rows[0].id;
  const staffSnapshot = (await credentialRealms(`${name}@example.invalid`, pool, true))[0];
  assert.equal(staffSnapshot.staff_user.id, admin);
  assert.equal(staffSnapshot.staff_user.role, "admin");
  assert.equal((await credentialRealms(`${name}@example.invalid`))[0].staff_user, null);
  let first: Awaited<ReturnType<typeof activate>>, second: Awaited<ReturnType<typeof activate>>, brokerAccount: Awaited<ReturnType<typeof activate>>;

  await t.test("48-hour hash-only invitation inspection does not consume a token", async () => {
    const item = await invite("carrier", carrier, "inspect");
    assert.equal(item.deliverySent, true);
    const row = (await pool.query("SELECT * FROM external_access_invitations WHERE id=$1", [item.invitation.id])).rows[0];
    assert.equal(row.token_hash, tokenHash(item.token));
    assert.notEqual(row.token_hash, item.token);
    assert.equal(+row.expires_at - +row.created_at, 48 * 3600000);
    assert.equal((await access.inspect(item.token)).email, item.invitation.email);
    await access.inspect(item.token);
    assert.equal((await pool.query("SELECT redeemed_at FROM external_access_invitations WHERE id=$1", [row.id])).rows[0].redeemed_at, null);
    await access.change(row.id, "revoke", admin, async () => {});
    await assert.rejects(access.inspect(item.token));
  });
  await t.test("multiple invited representatives share one existing company without duplicate companies", async () => {
    const before = (await pool.query("SELECT count(*) FROM clients")).rows[0].count;
    first = await activate("carrier", carrier, "carrier-one");
    second = await activate("carrier", carrier, "carrier-two");
    brokerAccount = await activate("broker", broker, "broker-one");
    const rows = (await pool.query("SELECT id,carrier_id FROM carrier_portal_users WHERE id=ANY($1::int[])", [[first.id, second.id]])).rows;
    assert.equal(rows.length, 2);
    assert(rows.every(row => row.carrier_id === carrier));
    assert.equal((await pool.query("SELECT count(*) FROM clients")).rows[0].count, before);
    await assert.rejects(access.activate({ token: first.token, displayName: "Replay", password }));
    await assert.rejects(invite("broker", broker, "carrier-one"), /already registered as a carrier portal account/i);
  });
  await t.test("resend rotates tokens; expiry, overrides and unauthorized management fail", async () => {
    const item = await invite("broker", broker, "rotate");
    await assert.rejects(access.change(item.invitation.id, "revoke", admin, async () => { throw new Error("denied"); }), /denied/);
    await access.inspect(item.token);
    await access.change(item.invitation.id, "resend", admin, async () => {});
    const fresh = mail.at(-1)!.token;
    assert.notEqual(fresh, item.token);
    await assert.rejects(access.inspect(item.token));
    await access.inspect(fresh);
    await assert.rejects(access.activate({ token: fresh, displayName: "Fake", password, role: "admin", carrierId: otherCarrier }));
    await pool.query("UPDATE external_access_invitations SET created_at=now()-interval '50 hours',expires_at=now()-interval '2 hours' WHERE id=$1", [item.invitation.id]);
    await assert.rejects(access.activate({ token: fresh, displayName: "Fake", password }));
    const renewed = await access.change(item.invitation.id, "resend", admin, async () => {});
    assert.equal(renewed.invitation.status, "pending");
    assert(+new Date(renewed.invitation.expiresAt) - Date.now() > 47.9 * 3600000);
    await assert.rejects(access.inspect(fresh));
    await access.inspect(mail.at(-1)!.token);
  });
  await t.test("concurrent redemption creates exactly one account and complete audit", async () => {
    const item = await invite("carrier", carrier, "concurrent");
    const result = await Promise.allSettled([1, 2, 3].map(() => access.activate({ token: item.token, displayName: "Concurrent Test", password })));
    assert.equal(result.filter(r => r.status === "fulfilled").length, 1);
    const rows = (await credentialRealms(item.invitation.email));
    assert.equal(rows.length, 1);
    accounts.push(Number(rows[0].id));
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM external_access_audit WHERE invitation_id=$1 AND event='invitation_redeemed'", [item.invitation.id])).rows[0].n, 1);
  });
  await t.test("transaction failure leaves no partially created account or redeemed invitation", async () => {
    const item = await invite("carrier", carrier, "rollback");
    // Force an audit failure using a transaction-local test constraint, then remove it.
    await pool.query(`ALTER TABLE external_access_audit ADD CONSTRAINT isolated_access_audit_failure
      CHECK (NOT (event='invitation_redeemed' AND invitation_id=${Number(item.invitation.id)})) NOT VALID`);
    try {
      await assert.rejects(access.activate({ token: item.token, displayName: "Rollback Test", password }));
      assert.equal((await credentialRealms(item.invitation.email)).length, 0);
      assert.equal((await pool.query("SELECT redeemed_at FROM external_access_invitations WHERE id=$1", [item.invitation.id])).rows[0].redeemed_at, null);
    } finally { await pool.query("ALTER TABLE external_access_audit DROP CONSTRAINT isolated_access_audit_failure"); }
  });
  await t.test("redemption rechecks the issuer's current assignment and explicit permission overrides", async () => {
    const item = await invite("carrier", carrier, "issuer-access");
    try {
      await pool.query("UPDATE users SET role='employee' WHERE id=$1", [admin]);
      await assert.rejects(access.activate({ token: item.token, displayName: "Fictional Representative", password }), /no longer available/);
      await pool.query("UPDATE clients SET assigned_processor=$1 WHERE id=$2", [admin, carrier]);
      await pool.query("INSERT INTO user_permissions(user_id,permission) VALUES($1,'dashboard')", [admin]);
      await assert.rejects(access.activate({ token: item.token, displayName: "Fictional Representative", password }), /no longer available/);
      await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [admin]);
      await access.activate({ token: item.token, displayName: "Fictional Representative", password });
      assert.equal((await credentialRealms(item.invitation.email)).length, 1);
    } finally {
      await pool.query("DELETE FROM user_permissions WHERE user_id=$1", [admin]);
      await pool.query("UPDATE users SET role='admin' WHERE id=$1", [admin]);
    }
  });

  await t.test("unified HTTP login routes roles, persists cookies, closes registration and denies realm escalation", async () => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(session({ secret: "fictional-test-session", resave: false, saveUninitialized: false }));
    const staff: RequestHandler = (req, res, next) => (req.session as any).user ? next() : void res.status(401).json({});
    registerUnifiedAuth(app, staff);
    app.get("/api/client/profile", requireClientJwt, (req: any, res) => res.json(req.clientUser));
    app.get("/api/staff/financial", staff, (_req, res) => res.json({ secret: true }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const request = (path: string, body?: unknown, cookie?: string, headers?: Record<string, string>) => fetch(`${base}${path}`, {
      method: body ? "POST" : "GET", headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    try {
      const response = await request("/api/auth/login", { username: first.invitation.email.toUpperCase(), password });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).landingPage, "/portal");
      const cookie = response.headers.getSetCookie().find(value => value.startsWith("connect.sid="))!.split(";")[0];
      assert.equal((await (await request("/api/auth/session", undefined, cookie)).json()).role, "carrier");
      assert.equal((await (await request("/api/client/profile", undefined, cookie)).json()).carrierId, carrier);
      const legacy = createClientAuth(async () => false);
      const oldBearer = await legacy.login({ email: second.invitation.email, password });
      const cookieWins = await request("/api/client/profile", undefined, cookie, { Authorization: `Bearer ${oldBearer.token}` });
      assert.equal(cookieWins.status, 200);
      assert.equal((await cookieWins.json()).id, first.id, "Fresh cookie identity cannot be replaced by another account's native bearer");
      const bearerOnly = await request("/api/client/profile", undefined, undefined, { Authorization: `Bearer ${oldBearer.token}` });
      assert.equal(bearerOnly.status, 200);
      assert.equal((await bearerOnly.json()).id, second.id, "Legitimate bearer-only upgrades remain supported");
      assert.equal((await request("/api/staff/financial", undefined, cookie)).status, 401);
      assert.equal((await request("/api/auth/login", { username: first.invitation.email, password, role: "admin" }, undefined, { Origin: "https://evil.invalid", "Sec-Fetch-Site": "cross-site" })).status, 403);
      for (const path of ["/api/client/register", "/api/broker/register", "/api/portal/register", "/api/carrier/register", "/api/carrier-registration"]) {
        assert.equal((await request(path, { email: `${name}@example.invalid` })).status, 403);
      }
      const brokerResponse = await request("/api/auth/login", { username: brokerAccount.invitation.email, password });
      assert.equal(brokerResponse.status, 200);
      assert.equal((await brokerResponse.json()).landingPage, "/broker/activity");
      const brokerCookie = brokerResponse.headers.get("set-cookie")!;
      const brokerToken = /tpf_broker_session=([^;]+)/.exec(brokerCookie)![1];
      assert.equal((await brokerIdentity(brokerToken)).brokerId, broker);
      // A same email in another realm must not choose either role.
      await pool.query("INSERT INTO users(id,email,role) VALUES($1,$2,'employee')", [`${name}-conflict`, first.invitation.email]);
      assert.equal((await request("/api/auth/login", { username: first.invitation.email, password })).status, 409);
      await pool.query("DELETE FROM users WHERE id=$1", [`${name}-conflict`]);
      await deactivateExternal("carrier", first.id, admin, async () => {});
      assert.equal((await request("/api/client/profile", undefined, cookie)).status, 401);
      assert.equal((await request("/api/auth/login", { username: first.invitation.email, password })).status, 403);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  });
  await t.test("password recovery is generic, reset single-use and all prior sessions are invalid", async () => {
    const generic = await access.recovery("nobody@example.invalid");
    const eligible = await access.recovery(second.invitation.email);
    assert.deepEqual(eligible, generic);
    const reset = mail.at(-1)!.token;
    await pool.query("INSERT INTO sessions(sid,sess,expire) VALUES($1,$2,now()+interval '1 hour')", [`${name}-cookie`,
      JSON.stringify({ externalUser: { role: "carrier", id: second.id, companyId: carrier, version: 0 }, portalUser: { id: second.id } })]);
    await access.reset({ token: reset, password: `${password}-new` });
    await assert.rejects(access.reset({ token: reset, password }));
    assert.equal((await pool.query("SELECT 1 FROM sessions WHERE sid=$1", [`${name}-cookie`])).rowCount, 0);
    await assert.rejects(currentExternal({ session: { externalUser: { role: "carrier", id: second.id, companyId: carrier, version: 0 } } } as any));
    assert.equal((await pool.query("SELECT auth_version FROM carrier_portal_users WHERE id=$1", [second.id])).rows[0].auth_version, 1);
  });

  await t.test("identity conflict diagnostics, email normalization, pending/expired handling, and abandoned legacy row recovery", async () => {
    // 1. Active staff email cannot be invited or overwritten
    await assert.rejects(
      () => access.issue("broker", broker, `  ${name.toUpperCase()}@EXAMPLE.INVALID `, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_STAFF_ACCOUNT" && err?.details?.conflictType === "staff_active",
    );

    // 2. Inactive staff email returns INACTIVE_STAFF_ACCOUNT
    const inactiveStaffId = `${name}-inactive-staff`;
    const inactiveStaffEmail = `inactive-staff-${name}@example.invalid`;
    await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,'employee','inactive')", [inactiveStaffId, inactiveStaffEmail]);
    try {
      await assert.rejects(
        () => access.issue("broker", broker, inactiveStaffEmail, admin),
        (err: any) => err?.status === 409 && err?.details?.code === "INACTIVE_STAFF_ACCOUNT" && err?.details?.conflictType === "staff_inactive",
      );
    } finally {
      await pool.query("DELETE FROM users WHERE id=$1", [inactiveStaffId]);
    }

    // 3. Same-company active broker account returns EXISTING_COMPANY_ACCOUNT
    await assert.rejects(
      () => access.issue("broker", broker, brokerAccount.invitation.email.toUpperCase(), admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_COMPANY_ACCOUNT",
    );

    // 4. Other-company carrier account returns EXISTING_OTHER_COMPANY_ACCOUNT without leaking company name
    await assert.rejects(
      () => access.issue("carrier", otherCarrier, second.invitation.email, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_OTHER_COMPANY_ACCOUNT" && !String(err.message).includes(name),
    );

    // 5. Different role (carrier email invited to broker) returns EXISTING_OTHER_ROLE_ACCOUNT
    await assert.rejects(
      () => access.issue("broker", broker, second.invitation.email, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_OTHER_ROLE_ACCOUNT",
    );

    // 6. Deactivated carrier account for same company returns INACTIVE_COMPANY_ACCOUNT
    await assert.rejects(
      () => access.issue("carrier", carrier, first.invitation.email, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "INACTIVE_COMPANY_ACCOUNT",
    );

    // 7. Pending invitation for same company returns PENDING_INVITATION_EXISTS with invitationId + canResend: true
    const pendingInv = await invite("broker", broker, "pending-dup");
    await assert.rejects(
      () => access.issue("broker", broker, `  ${pendingInv.invitation.email.toUpperCase()}  `, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "PENDING_INVITATION_EXISTS" && err?.details?.invitationId === pendingInv.invitation.id && err?.details?.canResend === true,
    );

    // 8. Pending invitation for another company returns PENDING_INVITATION_OTHER_COMPANY with canResend: false
    await assert.rejects(
      () => access.issue("carrier", carrier, pendingInv.invitation.email, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "PENDING_INVITATION_OTHER_COMPANY" && err?.details?.canResend === false,
    );

    // 9. Unverified abandoned legacy broker row does NOT falsely block inviting & activating for the same broker
    const legacyBrokerEmail = `legacy-unverified-${name}@example.invalid`;
    await pool.query(
      "INSERT INTO broker_portal_users(broker_id,company_name,contact_name,email,phone,password_hash,verified_at,disabled,access_invited_at) VALUES($1,$2,'Old Contact',$3,'','stale',NULL,false,NULL)",
      [broker, name, legacyBrokerEmail],
    );
    const legacyBrokerInv = await access.issue("broker", broker, ` ${legacyBrokerEmail.toUpperCase()} `, admin);
    invitations.push(legacyBrokerInv.invitation.id);
    assert.equal(legacyBrokerInv.invitation.email, legacyBrokerEmail);
    const legacyBrokerToken = mail.at(-1)!.token;
    const legacyBrokerActivated = await access.activate({ token: legacyBrokerToken, displayName: "Verified Broker Rep", password });
    assert.equal(legacyBrokerActivated.success, true);
    const refreshedBroker = (await pool.query("SELECT verified_at,disabled,access_invited_at,broker_id FROM broker_portal_users WHERE lower(btrim(email))=$1", [legacyBrokerEmail])).rows[0];
    assert.ok(refreshedBroker.verified_at);
    assert.equal(refreshedBroker.disabled, false);
    assert.ok(refreshedBroker.access_invited_at);
    assert.equal(refreshedBroker.broker_id, broker);

    // 10. Rejected unverified legacy carrier row does NOT falsely block inviting & activating for the same carrier
    const legacyCarrierEmail = `legacy-rejected-${name}@example.invalid`;
    await pool.query(
      "INSERT INTO carrier_portal_users(email,password_hash,carrier_id,company_name,client_contact_name,status,client_email_verified_at,access_invited_at) VALUES($1,'stale',$2,$3,'Old Carrier','rejected',NULL,NULL)",
      [legacyCarrierEmail, carrier, name],
    );
    const legacyCarrierInv = await access.issue("carrier", carrier, legacyCarrierEmail, admin);
    invitations.push(legacyCarrierInv.invitation.id);
    const legacyCarrierToken = mail.at(-1)!.token;
    const legacyCarrierActivated = await access.activate({ token: legacyCarrierToken, displayName: "Verified Carrier Rep", password });
    assert.equal(legacyCarrierActivated.success, true);
    const refreshedCarrier = (await pool.query("SELECT status,client_email_verified_at,access_invited_at,carrier_id FROM carrier_portal_users WHERE lower(btrim(email))=$1", [legacyCarrierEmail])).rows[0];
    assert.equal(refreshedCarrier.status, "active");
    assert.ok(refreshedCarrier.client_email_verified_at);
    assert.ok(refreshedCarrier.access_invited_at);
    assert.equal(refreshedCarrier.carrier_id, carrier);

    // 11. Conflicting identities across multiple tables returns CONFLICTING_IDENTITY without overwriting either
    const conflictStaffId = `${name}-multi-conflict`;
    await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,'employee','active')", [conflictStaffId, brokerAccount.invitation.email]);
    try {
      await assert.rejects(
        () => access.issue("broker", broker, brokerAccount.invitation.email, admin),
        (err: any) => err?.status === 409 && err?.details?.code === "CONFLICTING_IDENTITY" && err?.details?.conflictType === "conflicting_identities",
      );
    } finally {
      await pool.query("DELETE FROM users WHERE id=$1", [conflictStaffId]);
    }
  });

  await t.test("concurrent invitation requests cannot create duplicate invitations or conflicting company assignments", async () => {
    const raceEmail = `race-concurrent-${name}@example.invalid`;
    const otherBroker = (await pool.query(
      "INSERT INTO brokers(name,contact_person,email,phone,status) VALUES($1,'Other Contact',$2,'5550102222','active') RETURNING id",
      [`other-broker-${name}`, `other-broker-${name}@example.invalid`],
    )).rows[0].id;
    const attempts = await Promise.allSettled([
      access.issue("broker", broker, raceEmail, admin),
      access.issue("broker", broker, `  ${raceEmail.toUpperCase()}  `, admin),
      access.issue("broker", otherBroker, raceEmail, admin),
      access.issue("carrier", carrier, raceEmail, admin),
    ]);
    const fulfilled = attempts.filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled");
    const rejected = attempts.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.equal(fulfilled.length, 1, "Exactly one concurrent invitation request may succeed");
    assert.equal(rejected.length, 3, "All competing concurrent requests must be rejected");
    for (const r of rejected) {
      assert.equal(r.reason?.status, 409);
      assert.ok(["PENDING_INVITATION_EXISTS", "PENDING_INVITATION_OTHER_COMPANY"].includes(r.reason?.details?.code));
    }
    const openRows = (await pool.query(
      "SELECT id,role,carrier_id,broker_id FROM external_access_invitations WHERE lower(btrim(email))=$1 AND redeemed_at IS NULL AND revoked_at IS NULL",
      [raceEmail],
    )).rows;
    assert.equal(openRows.length, 1, "Only one open invitation row may exist for the email");
    invitations.push(openRows[0].id);
  });

  await t.test("legacy account recovery cannot bypass email ownership verification or enable cross-company takeover", async () => {
    const otherBroker = (await pool.query(
      "INSERT INTO brokers(name,contact_person,email,phone,status) VALUES($1,'Other Takeover Contact',$2,'5550103333','active') RETURNING id",
      [`takeover-broker-${name}`, `takeover-broker-${name}@example.invalid`],
    )).rows[0].id;
    const unverifiedEmail = `legacy-takeover-guard-${name}@example.invalid`;
    await pool.query(
      "INSERT INTO broker_portal_users(broker_id,company_name,contact_name,email,phone,password_hash,verified_at,disabled,access_invited_at) VALUES($1,$2,'Legacy Unverified',$3,'','stale-hash',NULL,false,NULL)",
      [broker, name, unverifiedEmail],
    );

    // 1. Password recovery must NOT issue a reset token for an unverified legacy account
    const mailCountBefore = mail.length;
    await access.recovery(unverifiedEmail);
    assert.equal(mail.length, mailCountBefore, "Unverified legacy accounts must not receive password reset links");

    // 2. Another broker company CANNOT claim or overwrite this unverified legacy row
    await assert.rejects(
      () => access.issue("broker", otherBroker, unverifiedEmail, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_OTHER_COMPANY_ACCOUNT",
    );

    // 3. A different role (carrier) CANNOT claim or overwrite this unverified legacy broker row
    await assert.rejects(
      () => access.issue("carrier", carrier, unverifiedEmail, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "EXISTING_OTHER_ROLE_ACCOUNT",
    );

    // 4. Issuing an invitation for the SAME broker still leaves the legacy account unverified until the emailed token is redeemed
    const inv = await access.issue("broker", broker, unverifiedEmail, admin);
    invitations.push(inv.invitation.id);
    const beforeRedeem = (await pool.query("SELECT verified_at,access_invited_at FROM broker_portal_users WHERE lower(btrim(email))=$1", [unverifiedEmail])).rows[0];
    assert.equal(beforeRedeem.verified_at, null, "Issuing an invitation must not verify or activate the legacy row before token redemption");
    assert.equal(beforeRedeem.access_invited_at, null);

    // 5. Wrong/forged token cannot activate the legacy row
    await assert.rejects(
      () => access.activate({ token: "A".repeat(43), displayName: "Attacker", password }),
      (err: any) => err?.status === 410,
    );
    const afterBadToken = (await pool.query("SELECT verified_at FROM broker_portal_users WHERE lower(btrim(email))=$1", [unverifiedEmail])).rows[0];
    assert.equal(afterBadToken.verified_at, null);
  });

  await t.test("authoritative invitation lifecycle visibility, reactivation, and staff route permissions", async () => {
    const carrierVis = await activate("carrier", carrier, "vis-carrier");
    const brokerVis = await activate("broker", broker, "vis-broker");

    const fetchInvite = async (id: number) =>
      safeInvitation((await pool.query(`${invitationSelect} WHERE i.id=$1`, [id])).rows[0]);

    // Immediately after activation, lifecycleStatus is accepted_active with linked accountId
    const activeCarrierInv = await fetchInvite(carrierVis.invitation.id);
    assert.equal(activeCarrierInv.status, "redeemed");
    assert.equal(activeCarrierInv.lifecycleStatus, "accepted_active");
    assert.equal(activeCarrierInv.accountEnabled, true);
    assert.equal(activeCarrierInv.accountId, carrierVis.id);

    const activeBrokerInv = await fetchInvite(brokerVis.invitation.id);
    assert.equal(activeBrokerInv.lifecycleStatus, "accepted_active");
    assert.equal(activeBrokerInv.accountEnabled, true);
    assert.equal(activeBrokerInv.accountId, brokerVis.id);

    // Deactivating transitions the authoritative invitation status to access_disabled
    await deactivateExternal("carrier", carrierVis.id, admin, async () => {});
    await deactivateExternal("broker", brokerVis.id, admin, async () => {});
    assert.equal((await fetchInvite(carrierVis.invitation.id)).lifecycleStatus, "access_disabled");
    assert.equal((await fetchInvite(brokerVis.invitation.id)).lifecycleStatus, "access_disabled");

    // Re-inviting a deactivated representative returns canReactivate metadata instead of creating a duplicate
    await assert.rejects(
      () => access.issue("carrier", carrier, `  ${carrierVis.invitation.email.toUpperCase()} `, admin),
      (err: any) => err?.status === 409 && err?.details?.code === "INACTIVE_COMPANY_ACCOUNT" && err?.details?.canReactivate === true && err?.details?.accountId === carrierVis.id,
    );

    // Unauthorized reactivation fails closed
    await assert.rejects(
      () => reactivateExternal("carrier", carrierVis.id, admin, async () => { throw new Error("denied"); }),
      /denied/,
    );

    // HTTP route tests: staff permissions, summaries, and carrier/broker isolation
    const processorId = `${name}-proc`;
    await pool.query("INSERT INTO users(id,email,role,status) VALUES($1,$2,'employee','active')", [processorId, `${processorId}@example.invalid`]);
    await pool.query("UPDATE clients SET assigned_processor=$1 WHERE id=$2", [processorId, carrier]);

    const app = express();
    app.use(express.json());
    let currentStaff: { id: string; role: string } = { id: admin, role: "admin" };
    const staffAuth: RequestHandler = (req: any, _res, next) => { req.user = currentStaff; next(); };
    registerExternalAccessRoutes(app, staffAuth);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const api = (path: string, method = "GET") => fetch(`${base}${path}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json", Origin: base } : {},
    });
    try {
      // Processor assigned to `carrier` cannot access `otherCarrier` (404) or reactivate `broker` without brokers permission (403)
      currentStaff = { id: processorId, role: "employee" };
      assert.equal((await api(`/api/access/invitations?role=carrier&companyId=${otherCarrier}`)).status, 404);
      assert.equal((await api(`/api/access/accounts/broker/${brokerVis.id}/reactivate`, "POST")).status, 403);

      // Admin can inspect summaries and reactivate both carrier and broker accounts
      currentStaff = { id: admin, role: "admin" };
      const invBefore = await (await api(`/api/access/invitations?role=carrier&companyId=${carrier}`)).json();
      assert.ok(invBefore.summary.disabled >= 1);
      const acctBefore = await (await api(`/api/access/accounts?role=carrier&companyId=${carrier}`)).json();
      const disabledRow = acctBefore.items.find((r: any) => r.id === carrierVis.id);
      assert.equal(disabledRow.accessStatus, "access_disabled");
      assert.equal(disabledRow.canReactivate, true);

      assert.equal((await api(`/api/access/accounts/carrier/${carrierVis.id}/reactivate`, "POST")).status, 200);
      assert.equal((await api(`/api/access/accounts/broker/${brokerVis.id}/reactivate`, "POST")).status, 200);

      assert.equal((await fetchInvite(carrierVis.invitation.id)).lifecycleStatus, "accepted_active");
      assert.equal((await fetchInvite(brokerVis.invitation.id)).lifecycleStatus, "accepted_active");

      const acctAfter = await (await api(`/api/access/accounts?role=broker&companyId=${broker}`)).json();
      const brokerRow = acctAfter.items.find((r: any) => r.id === brokerVis.id);
      assert.equal(brokerRow.enabled, true);
      assert.equal(brokerRow.accessStatus, "accepted_active");
      assert.equal(brokerRow.canReactivate, false);

      // Reactivating an already active account fails closed with 409
      assert.equal((await api(`/api/access/accounts/broker/${brokerVis.id}/reactivate`, "POST")).status, 409);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM external_access_audit WHERE account_id=$1 AND event='account_reactivated'", [carrierVis.id])).rows[0].n, 1);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await pool.query("UPDATE clients SET assigned_processor=NULL WHERE id=$1", [carrier]);
      await pool.query("DELETE FROM users WHERE id=$1", [processorId]);
    }
  });
});
