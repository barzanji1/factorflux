// Explicit fictional Preview fixtures only. Never runs during startup or deployment.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { pool } from "../server/db";
import { createExternalAccess } from "../server/services/externalAccess";
const path = "generated-artifacts/access-browser-fixtures.json";
const target = (await pool.query("SELECT current_database() AS name")).rows[0].name;
if (process.env.NODE_ENV === "production" || target !== "heliumdb") throw new Error("Preview development database required.");
try {
  if (process.argv.includes("--cleanup")) {
    const data = JSON.parse(await readFile(path, "utf8"));
    const tx = await pool.connect();
    const query = tx.query.bind(tx);
    await query("BEGIN");
    try {
      if (!/^access-test-[a-f0-9]{12}$/.test(data.staffId)) throw new Error("Fictional fixture identifier required.");
      const owned = (await query(`SELECT
        EXISTS(SELECT 1 FROM clients WHERE id=$1 AND name LIKE 'Fictional Access Carrier %' AND assigned_processor=$3) AS carrier,
        EXISTS(SELECT 1 FROM brokers WHERE id=$2 AND name LIKE 'Fictional Access Broker %' AND assigned_processor=$3) AS broker,
        EXISTS(SELECT 1 FROM users WHERE id=$3 AND is_test_account=true AND email LIKE '%@example.invalid') AS staff`,
        [data.carrierId, data.brokerId, data.staffId])).rows[0];
      if (!owned.carrier || !owned.broker || !owned.staff) throw new Error("Only owned fictional fixtures may be removed.");
      await query("DELETE FROM external_password_resets WHERE (role,account_id) IN (SELECT 'carrier',id FROM carrier_portal_users WHERE carrier_id=$1 UNION ALL SELECT 'broker',id FROM broker_portal_users WHERE broker_id=$2)", [data.carrierId, data.brokerId]);
      await query("DELETE FROM broker_portal_sessions WHERE portal_user_id IN (SELECT id FROM broker_portal_users WHERE broker_id=$1)", [data.brokerId]);
      await query("DELETE FROM sessions WHERE sess->'user'->>'id'=ANY($1::text[]) OR (sess->'externalUser'->>'role'='carrier' AND sess->'externalUser'->>'companyId'=$2) OR (sess->'externalUser'->>'role'='broker' AND sess->'externalUser'->>'companyId'=$3)", [data.staffAccounts?.map((staff: any) => staff.id) ?? [data.staffId], String(data.carrierId), String(data.brokerId)]);
      await query("DELETE FROM external_access_audit WHERE staff_id=$1 OR invitation_id IN (SELECT id FROM external_access_invitations WHERE created_by=$1) OR (role='carrier' AND company_id=$2) OR (role='broker' AND company_id=$3)", [data.staffId, data.carrierId, data.brokerId]);
      await query("DELETE FROM external_access_invitations WHERE created_by=$1", [data.staffId]);
      await query("DELETE FROM carrier_portal_users WHERE carrier_id=$1", [data.carrierId]);
      await query("DELETE FROM broker_portal_users WHERE broker_id=$1", [data.brokerId]);
      await query("DELETE FROM clients WHERE id=$1", [data.carrierId]);
      await query("DELETE FROM brokers WHERE id=$1", [data.brokerId]);
      const staffIds = data.staffAccounts?.map((staff: any) => staff.id) ?? [data.staffId];
      await query("DELETE FROM user_permissions WHERE user_id=ANY($1::text[])", [staffIds]);
      await query("DELETE FROM activities WHERE user_id=ANY($1::text[])", [staffIds]);
      await query("DELETE FROM notifications WHERE user_id=ANY($1::text[])", [staffIds]);
      await query("DELETE FROM users WHERE id=ANY($1::text[])", [staffIds]);
      await query("COMMIT");
    } catch (error) { await query("ROLLBACK"); throw error; }
    finally { tx.release(); }
    await writeFile(path, JSON.stringify({ cleaned: true }));
    console.log("Fictional access fixtures removed.");
  } else if (process.argv.includes("--reset")) {
    const data = JSON.parse(await readFile(path, "utf8"));
    let resetToken = "";
    await createExternalAccess(async message => { resetToken = message.token; return true; }).recovery(data.carrierEmail);
    if (!resetToken) throw new Error("Activated fictional carrier required.");
    await writeFile(path, JSON.stringify({ ...data, resetToken, newPassword: randomBytes(18).toString("base64url") }), { mode: 0o600 });
    console.log("Fictional recovery captured without sending email.");
  } else {
    const suffix = randomBytes(6).toString("hex"), staffId = `access-test-${suffix}`, password = randomBytes(18).toString("base64url");
    const email = `access-staff-${suffix}@example.invalid`;
    const hash = await bcrypt.hash(password, 12);
    const staffAccounts = ["admin", "manager", "employee"].map(role => ({
      id: role === "admin" ? staffId : `${staffId}-${role}`,
      email: role === "admin" ? email : `access-${role}-${suffix}@example.invalid`, role,
    }));
    for (const staff of staffAccounts) {
      await pool.query("INSERT INTO users(id,email,password,role,status,is_test_account,first_name) VALUES($1,$2,$3,$4,'active',true,'Access Test')", [staff.id, staff.email, hash, staff.role]);
    }
    const carrierId = (await pool.query("INSERT INTO clients(name,status,assigned_processor) VALUES($1,'active',$2) RETURNING id", [`Fictional Access Carrier ${suffix}`, staffId])).rows[0].id;
    const brokerId = (await pool.query("INSERT INTO brokers(name,contact_person,email,phone,status,assigned_processor) VALUES($1,'Fictional Contact',$2,'5550101111','active',$3) RETURNING id", [`Fictional Access Broker ${suffix}`, `company-${suffix}@example.invalid`, staffId])).rows[0].id;
    const captured: Record<string, string> = {};
    const service = createExternalAccess(async data => { captured[data.to] = data.token; return true; });
    const carrierEmail = `access-carrier-${suffix}@example.invalid`, brokerEmail = `access-broker-${suffix}@example.invalid`;
    await service.issue("carrier", carrierId, carrierEmail, staffId);
    await service.issue("broker", brokerId, brokerEmail, staffId);
    await mkdir("generated-artifacts", { recursive: true });
    await writeFile(path, JSON.stringify({ staffId, email, password, staffAccounts, carrierId, brokerId, carrierEmail, brokerEmail,
      carrierToken: captured[carrierEmail], brokerToken: captured[brokerEmail] }), { mode: 0o600 });
    console.log("Fictional access fixtures prepared; captured emails only. Values are in the ignored test artifact.");
  }
} finally { await pool.end(); }
