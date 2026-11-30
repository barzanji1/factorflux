// Normal HTTP login against the running app, with one isolated, removed fixture.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { pool } from "../server/db";

const id = `session-check-${randomUUID()}`;
const email = `${id}@example.invalid`;
const password = randomUUID();
// Exercise the local handler directly; proxy availability is a separate check.
const origin = process.env.TEST_BASE_URL || `http://127.0.0.1:${process.env.PORT || 5000}`;

try {
  await pool.query(`INSERT INTO users
    (id,email,password,first_name,last_name,role,status,auth_type,verified,is_test_account)
    VALUES($1,$2,$3,'Session','Fixture','employee','active','local',true,true)`,
    [id, email, await bcrypt.hash(password, 10)]);
  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: ` ${email.toUpperCase()} `, password }),
  });
  assert.equal(login.status, 200, "Fixture must authenticate through the real login route");
  assert.equal((await login.json()).user.id, id);
  const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  assert(cookie.includes("connect.sid="), "Login must set a session cookie");
  const verify = await fetch(`${origin}/api/auth/verify`, { headers: { Cookie: cookie } });
  assert.equal(verify.status, 200);
  assert.equal((await verify.json()).user.id, id);
  const saved = await pool.query(
    "SELECT count(*)::int AS count FROM sessions WHERE sess->'user'->>'id'=$1", [id],
  );
  assert.equal(saved.rows[0].count, 1, "Account and session must persist in the same database");
  const logout = await fetch(`${origin}/api/auth/logout`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(logout.status, 200);
  const after = await fetch(`${origin}/api/auth/verify`, { headers: { Cookie: cookie } });
  assert.equal(after.status, 401, "Logout must invalidate the saved session");
  console.log("Passed: real staff login, normalized email, cookie persistence, shared account/session database, verification and logout.");
} finally {
  await pool.query("DELETE FROM sessions WHERE sess->'user'->>'id'=$1", [id]);
  await pool.query("DELETE FROM users WHERE id=$1", [id]);
  await pool.end();
}
