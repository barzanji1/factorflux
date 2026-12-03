// Normal staff authentication; GET-only business probes. Never log auth payloads,
// cookies, response records, or connection strings.
import { mkdir, writeFile } from "node:fs/promises";
const origin = new URL(process.env.PERF_ORIGIN || "https://factorflux.io").origin;
const output = process.env.PERF_OUTPUT || "generated-artifacts/backend-incident/phase2";
const start = performance.now();
const login = await fetch(`${origin}/api/auth/login`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
  body: JSON.stringify({ username: process.env.DEV_ADMIN_EMAIL, password: process.env.DEV_ADMIN_PASSWORD }),
  signal: AbortSignal.timeout(30000),
});
if (!login.ok) throw new Error(`Configured staff login returned HTTP ${login.status}`);
const cookies = login.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
if (!cookies) throw new Error("Authenticated session cookie missing");
const report = { capturedAt: new Date().toISOString(), origin, loginMs: Math.round(performance.now() - start), probes: [] };
const paths = process.env.PERF_API_PATHS?.split(",") || [
  "/api/service-tickets", "/api/service-tickets?status=queue&page=1", "/api/service-tickets/assignments",
  "/api/invoices?limit=50&page=1", "/api/documents?limit=50&page=1",
  "/api/authority-checks/latest", "/api/authority-alerts", "/api/authority-checks/integration-runs?limit=15&page=1",
  "/api/chat/channels",
];
for (const path of paths) {
  if (!path.startsWith("/api/") || path.startsWith("//")) throw new Error("Unexpected probe path");
  const begin = performance.now();
  const response = await fetch(origin + path, {
    headers: { Cookie: cookies }, signal: AbortSignal.timeout(30000),
  });
  const headerMs = Math.round(performance.now() - begin);
  const text = await response.text();
  const bodyMs = Math.round(performance.now() - begin);
  let data;
  try { data = JSON.parse(text); } catch { /* A non-JSON failure remains a failure. */ }
  const items = Array.isArray(data) ? data : data?.items ?? data?.data ?? data?.rows ?? data?.invoices ?? data?.documents ?? data?.tickets;
  const row = { path, status: response.status, headerMs, bodyMs,
    decodedBytes: Buffer.byteLength(text), items: Array.isArray(items) ? items.length : undefined,
    total: response.headers.get("X-Total-Count"), cacheControl: response.headers.get("Cache-Control"),
    serverTiming: response.headers.get("Server-Timing") };
  if (path.startsWith("/api/invoices") && Array.isArray(items) && Number.isInteger(items[0]?.id))
    report.firstInvoiceId = items[0].id;
  report.probes.push(row);
  console.log(JSON.stringify(row));
}
await mkdir(output, { recursive: true });
await writeFile(`${output}/api-probes.json`, JSON.stringify(report, null, 2));
