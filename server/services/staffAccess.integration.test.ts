import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import bcrypt from "bcryptjs";
import { pool } from "../db";
import { accessExpiryDate, accessExpiryFromDate, isAccessExpired } from "../../shared/staff-accounts";
import { createStaffAccess, expireStaffAccounts, revokeStaffAccess } from "./staffAccess";

const psql = (file: string) => execFileSync("psql", [process.env.DATABASE_URL!, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", file], { stdio: "pipe" });
const prefix = `access-${Date.now()}`;
const addUser = (name: string, extra = "") => pool.query(
  `INSERT INTO users(id,email,first_name,role,status,auth_type) VALUES($1,$2,'Fictional','admin','active','local')`, [`${prefix}-${name}`, `${prefix}-${name}@example.invalid`])
  .then(() => `${prefix}-${name}`);
const user = async (id: string) => (await pool.query("SELECT * FROM users WHERE id=$1", [id])).rows[0];
const events = async (id: string) => (await pool.query("SELECT event_type FROM event_ledger WHERE payload_json->>'userId'=$1 ORDER BY id", [id])).rows.map(r => r.event_type);

test("staff access migration rolls back, reapplies and repeats with safe defaults", async () => {
  psql("migrations/rollback/0100_staff_account_access.down.sql");
  const id = await addUser("legacy");
  psql("migrations/0100_staff_account_access.sql");
  psql("migrations/0100_staff_account_access.sql");
  const row = await user(id);
  assert.equal(row.account_type, "staff");
  assert.equal(row.access_expires_at, null);
  await assert.rejects(pool.query("UPDATE users SET account_type='other' WHERE id=$1", [id]), { code: "23514" });
});

test("expiration dates run through the end of the Denver day", () => {
  assert.equal(accessExpiryFromDate("2027-01-15").toISOString(), "2027-01-16T06:59:59.999Z");
  assert.equal(accessExpiryFromDate("2027-07-15").toISOString(), "2027-07-16T05:59:59.999Z");
  assert.equal(accessExpiryDate(accessExpiryFromDate("2027-03-14")), "2027-03-14");
  assert.equal(isAccessExpired(null), false);
  for (const bad of ["2027-02-30", "tomorrow", ""]) assert.throws(() => accessExpiryFromDate(bad));
});

test("an invitation is single use, replaced on resend, and sets the password once", async () => {
  const id = await addUser("invited"), tokens: string[] = [];
  const service = createStaffAccess(async ({ token }) => { tokens.push(token); return true; });
  assert.deepEqual(await service.invite(id, "isolated-admin"), { invitationSent: true });
  await service.invite(id, "isolated-admin");
  await assert.rejects(service.inspect(tokens[0]), { status: 410 });
  assert.equal((await service.inspect(tokens[1])).email, `${id}@example.invalid`);
  assert.equal((await service.pending()).get(id), "pending");
  const stored = (await pool.query("SELECT token_hash FROM staff_invitations WHERE user_id=$1", [id])).rows;
  assert.ok(stored.every(r => !tokens.includes(r.token_hash)), "only hashes are stored");
  await assert.rejects(service.accept(tokens[1], "short"));
  const results = await Promise.allSettled([service.accept(tokens[1], "Fictional-pass-123"), service.accept(tokens[1], "Fictional-pass-456")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1, "two simultaneous redemptions");
  assert.ok((await user(id)).verified);
  assert.ok(await bcrypt.compare("Fictional-pass-123", (await user(id)).password) || await bcrypt.compare("Fictional-pass-456", (await user(id)).password));
  await assert.rejects(service.invite(id, "isolated-admin"), { status: 409 });
  assert.deepEqual(await events(id), ["staff_invitation_issued", "staff_invitation_issued", "staff_invitation_accepted"]);
});

test("revocation and expiry end sessions and links, and expiry is recorded once", async () => {
  const id = await addUser("expiring"), other = await addUser("unaffected"), tokens: string[] = [];
  const service = createStaffAccess(async ({ token }) => { tokens.push(token); return true; });
  const session = (sid: string, userId: string) => pool.query("INSERT INTO sessions(sid,sess,expire) VALUES($1,$2,now()+interval '1 day')",
    [sid, JSON.stringify({ user: { id: userId } })]);
  await session(`${id}-s`, id); await session(`${other}-s`, other);
  await service.invite(id, "isolated-admin");
  await pool.query("UPDATE users SET access_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
  await assert.rejects(service.inspect(tokens[0]), { status: 410 });
  const runs = await Promise.all([expireStaffAccounts(), expireStaffAccounts()]);
  assert.equal(runs.flat().filter(x => x === id).length, 1);
  assert.equal((await user(id)).status, "inactive");
  assert.equal((await user(other)).status, "active");
  const sids = (await pool.query("SELECT sid FROM sessions WHERE sid LIKE $1", [`${prefix}%`])).rows.map(r => r.sid);
  assert.deepEqual(sids, [`${other}-s`]);
  assert.equal((await events(id)).filter(e => e === "staff_access_expired").length, 1);
  await revokeStaffAccess(other);
  assert.equal((await pool.query("SELECT 1 FROM sessions WHERE sid=$1", [`${other}-s`])).rowCount, 0);
});
