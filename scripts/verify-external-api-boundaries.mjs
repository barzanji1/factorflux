// Every staff API prefix declared by the application's existing permission map.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./test-support/presence-browser.mjs";
const fixture = JSON.parse(await readFile("generated-artifacts/access-browser-fixtures.json", "utf8"));
const source = await readFile("server/routes.ts", "utf8");
const map = source.split("const permissionGroups:")[1].split("];")[0];
const prefixes = [...new Set([...map.matchAll(/\["(\/api\/[^"]+)"/g)].map(match => match[1]))];
assert(prefixes.length > 30);
const paths = [...prefixes, "/api/documents/2147483647/download", "/api/documents/2147483647/extraction-summary",
  "/api/search?q=fictional", "/api/reports/chargebacks", "/api/access/invitations?role=carrier&companyId=" + fixture.carrierId];
const base = `http://${process.env.REPLIT_DEV_DOMAIN}:3000`;
const browser = await presenceBrowser({ origin: base });
const results = [];
try {
  await browser.navigate(`${base}/login`);
  await browser.waitFor("!!document.querySelector('#ff-login-email')");
  for (const role of ["carrier", "broker"]) {
    const status = await browser.evaluate(`fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:${JSON.stringify(fixture[`${role}Email`])},password:${JSON.stringify(role === "carrier" ? fixture.newPassword : fixture.password)}})}).then(r=>r.status)`);
    assert.equal(status, 200);
    for (const path of paths) {
      const result = await browser.evaluate(`fetch(${JSON.stringify(path)},{credentials:'include',cache:'no-store'}).then(r=>r.status)`);
      results.push({ role, path, status: result });
      assert([401, 403].includes(result), `${role} must not reach staff path ${path}: ${result}`);
    }
    await browser.evaluate("fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(r=>r.status)");
  }
  await writeFile("generated-artifacts/unified-access/api-boundaries.json", JSON.stringify({ prefixes: prefixes.length, checks: results.length, results }, null, 2));
  console.log(JSON.stringify({ staffPrefixes: prefixes.length, deniedChecks: results.length }));
} finally { await browser.close(); }
