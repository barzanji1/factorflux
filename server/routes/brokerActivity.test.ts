import { test, mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { request } from "node:http";
import { pool } from "../db";
import { registerBrokerActivityRoutes } from "./brokerActivity";

test("notification acknowledgements preserve origin, role and ownership checks behind a proxy", async t => {
  const writes: unknown[][] = [];
  let role = "admin", status = "active";
  const query = mock.method(pool, "query", async (text: string, values: unknown[]) => {
    if (text.startsWith("SELECT role,status")) return { rows: [{ role, status, is_test_account: true }] };
    if (text.startsWith("UPDATE notifications")) {
      assert.match(text, /user_id=\$2/);
      writes.push(values);
      return { rowCount: values[0] === 81 && values[1] === "test-reader" ? 1 : 0 };
    }
    throw new Error("Unexpected query in isolated route test");
  });
  const app = express();
  registerBrokerActivityRoutes(app, (req: any, res, next) => {
    if (req.get("x-test-auth") === "missing") { res.sendStatus(401); return; }
    req.user = { id: "test-reader" }; next();
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = `http://127.0.0.1:${address.port}/api/internal/notifications`;
  async function post(headers: Record<string, string>, id = 81) {
    // Native HTTP preserves the intentional proxy Host/Origin mismatch;
    // Node fetch rewrites Host and cannot represent this test accurately.
    return new Promise<Response>((resolve, reject) => {
      const req = request(`${endpoint}/${id}/read`, {
        method: "POST", headers: { Host: "internal-proxy:5000", ...headers },
      }, res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { body += chunk; });
        res.on("end", () => resolve(new Response(body, { status: res.statusCode || 500 })));
        res.on("error", reject);
      });
      req.on("error", reject); req.end();
    });
  }
  try {
    await t.test("same-origin browser requests survive public/internal host and port differences", async () => {
      const response = await post({ Origin: "https://staff.example.test:5000", "Sec-Fetch-Site": "same-origin" });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
      assert.deepEqual(writes.at(-1), [81, "test-reader"]);
    });
    await t.test("manager requests and repeat acknowledgements succeed", async () => {
      role = "manager";
      for (let i = 0; i < 2; i++) assert.equal((await post({ Origin: "https://staff.example.test", "Sec-Fetch-Site": "same-origin" })).status, 200);
      role = "admin";
    });
    await t.test("non-browser exact-host and originless authenticated requests remain supported", async () => {
      assert.equal((await post({ Origin: "http://internal-proxy:5000" })).status, 200);
      assert.equal((await post({})).status, 200);
    });
    await t.test("cross-site, same-site mismatches and untrusted forwarding headers cannot authorize writes", async () => {
      const before = writes.length;
      for (const headers of [
        { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
        { Origin: "http://internal-proxy:5000", "Sec-Fetch-Site": "cross-site" },
        { Origin: "https://staff.example.test", "Sec-Fetch-Site": "same-site" },
        { Origin: "https://evil.example", "X-Forwarded-Host": "evil.example" },
        { Origin: "https://evil.example" },
      ]) assert.equal((await post(headers)).status, 403);
      assert.equal(writes.length, before);
    });
    await t.test("opaque and malformed origins are rejected even with same-origin metadata", async () => {
      const before = writes.length;
      for (const Origin of ["null", "not-a-url", "data:text/plain,example"])
        assert.equal((await post({ Origin, "Sec-Fetch-Site": "same-origin" })).status, 403);
      assert.equal(writes.length, before);
    });
    await t.test("unknown or unowned notifications remain inaccessible", async () => {
      assert.equal((await post({ "Sec-Fetch-Site": "same-origin", Origin: "https://staff.example.test" }, 82)).status, 404);
      assert.deepEqual(writes.at(-1), [82, "test-reader"]);
    });
    await t.test("active staff can acknowledge their own notifications without report permissions", async () => {
      role = "employee"; assert.equal((await post({})).status, 200);
      role = "admin";
    });
    await t.test("missing sessions and inactive staff cannot write", async () => {
      const before = writes.length;
      assert.equal((await post({ "x-test-auth": "missing" })).status, 401);
      role = "admin"; status = "suspended"; assert.equal((await post({})).status, 403);
      assert.equal(writes.length, before);
    });
  } finally {
    query.mock.restore();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
