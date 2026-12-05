import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { pool } from "../db";
import { storage } from "../storage";
import { registerUserAccentThemeRoutes } from "./userAccentTheme";
import { accentThemeIds } from "../../shared/accent-theme";
const isolated = process.env.NODE_ENV === "test" && /^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL || "");
const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !isolated }, fn);
const a = `theme-A-${randomUUID()}`, b = `theme-B-${randomUUID()}`;
let server: any, origin = "";
before(async () => {
  if (!isolated) return;
  await pool.query("INSERT INTO users(id,email,role,status,password) VALUES($1,$2,'employee','active','fictional-hash'),($3,$4,'manager','active','fictional-hash')", [a, `${a}@example.invalid`, b, `${b}@example.invalid`]);
  const app = express(); app.use(express.json());
  // Isolated authenticated-principal fixture only; production uses requireAuth.
  registerUserAccentThemeRoutes(app, (req: any, res, next) => { const id = req.get("X-Test-User"); if (!id) return void res.sendStatus(401); req.user = { id }; next(); }, storage);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise<void>(resolve => server.close(resolve)); if (isolated) await pool.end(); });
function request(id = a, value?: unknown, extra: Record<string, string> = {}) {
  return fetch(origin + "/api/user/accent-theme", { method: value === undefined ? "GET" : "PATCH",
    headers: { "Content-Type": "application/json", "X-Test-User": id, "X-FactorFlux-Preference-User": id, ...extra },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
}
dbTest("Per-user accent defaults and all four selections persist in PostgreSQL without changing other users", async () => {
  assert.equal((await (await request()).json()).accentTheme, "arctic-teal");
  for (const accentTheme of accentThemeIds) {
    const response = await request(a, { accentTheme });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { userId: a, accentTheme });
    assert.equal((await (await request(a)).json()).accentTheme, accentTheme);
    assert.equal((await pool.query("SELECT accent_theme FROM users WHERE id=$1", [a])).rows[0].accent_theme, accentTheme);
    assert.equal((await (await request(b)).json()).accentTheme, "arctic-teal");
  }
});
dbTest("Theme endpoint never returns credentials or broad profile data", async () => {
  const response = await request();
  assert.deepEqual(Object.keys(await response.json()).sort(), ["accentTheme", "userId"]);
  assert.match(response.headers.get("cache-control")!, /no-store/);
});
dbTest("Invalid themes, CSS injection, forged ownership and unrelated updates fail closed", async () => {
  for (const accentTheme of ["rose", "", null, {}, "red; background: white", " rose-pink "]) assert.equal((await request(a, { accentTheme })).status, 400);
  assert.equal((await request(a, { accentTheme: "rose-pink", userId: b, role: "admin", password: "overwrite" })).status, 400);
  assert.equal((await request(a, { accentTheme: "rose-pink" }, { "X-FactorFlux-Preference-User": b })).status, 409);
  assert.equal((await request(a, { accentTheme: "rose-pink" }, { "X-FactorFlux-Preference-User": "" })).status, 409);
  const row = (await pool.query("SELECT role,password FROM users WHERE id=$1", [a])).rows[0];
  assert.deepEqual(row, { role: "employee", password: "fictional-hash" });
});
dbTest("Theme writes reject cross-site requests and anonymous/customer access", async () => {
  assert.equal((await request(a, { accentTheme: "rose-pink" }, { Origin: "https://evil.invalid" })).status, 403);
  assert.equal((await fetch(origin + "/api/user/accent-theme")).status, 401);
  assert.equal((await request("not-a-staff-user")).status, 403);
});
