import test from "node:test";
import assert from "node:assert/strict";
import { detectHostingPlatform, resolveRuntimeRoleConfig } from "./runtimeRole";
import { defaultResendProxy, resolveResendTransportMode } from "../resendTransport.js";

test("detectHostingPlatform identifies railway, replit, and self-hosted runtimes", () => {
  assert.equal(detectHostingPlatform({ RAILWAY_ENVIRONMENT: "production" }), "railway");
  assert.equal(detectHostingPlatform({ RAILWAY_SERVICE_ID: "svc-123" }), "railway");
  assert.equal(detectHostingPlatform({ REPL_ID: "repl-123" }), "replit");
  assert.equal(detectHostingPlatform({ REPLIT_DEPLOYMENT: "1" }), "replit");
  assert.equal(detectHostingPlatform({}), "self_hosted");
});

test("resolveRuntimeRoleConfig defaults to all and cleanly gates workers, schedulers, and session pruning", () => {
  const def = resolveRuntimeRoleConfig({ RAILWAY_ENVIRONMENT: "production" });
  assert.equal(def.role, "all");
  assert.equal(def.hostPlatform, "railway");
  assert.equal(def.workersEnabled, true);
  assert.equal(def.schedulersEnabled, true);
  assert.equal(def.sessionPruneEnabled, true);

  // Standby / web-only host (e.g. Replit during dual-host cutover)
  const webOnly = resolveRuntimeRoleConfig({
    REPLIT_DEPLOYMENT: "1",
    FACTORFLUX_RUNTIME_ROLE: "web",
  });
  assert.equal(webOnly.role, "web");
  assert.equal(webOnly.hostPlatform, "replit");
  assert.equal(webOnly.workersEnabled, false);
  assert.equal(webOnly.schedulersEnabled, false);
  assert.equal(webOnly.sessionPruneEnabled, false);

  // Explicit BACKGROUND_WORKERS_ENABLED=false overrides default role
  const disabled = resolveRuntimeRoleConfig({
    REPLIT_DEPLOYMENT: "1",
    BACKGROUND_WORKERS_ENABLED: "false",
  });
  assert.equal(disabled.workersEnabled, false);
  assert.equal(disabled.schedulersEnabled, false);
  assert.equal(disabled.sessionPruneEnabled, false);
  assert.equal(disabled.reason, "explicit_workers_disabled");

  // Independent SCHEDULERS_ENABLED=false keeps queue workers active while disabling crons
  const noCrons = resolveRuntimeRoleConfig({
    RAILWAY_ENVIRONMENT: "production",
    SCHEDULERS_ENABLED: "false",
  });
  assert.equal(noCrons.workersEnabled, true);
  assert.equal(noCrons.schedulersEnabled, false);
  assert.equal(noCrons.sessionPruneEnabled, true);
  assert.equal(noCrons.reason, "explicit_schedulers_disabled");
});

test("resendTransport uses direct Resend REST API when RESEND_API_KEY is set (Railway) and falls back to Replit Connectors otherwise", async () => {
  assert.equal(resolveResendTransportMode({ RESEND_API_KEY: "re_test_123" }), "direct_api_key");
  assert.equal(resolveResendTransportMode({}), "replit_connector");

  let capturedUrl = "";
  let capturedInit: any = null;
  const fakeFetch = (async (url: string, init: any) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
  }) as typeof fetch;

  const res = await defaultResendProxy(
    "resend",
    "/emails",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "idem-1" },
      body: { from: "a@b.com", to: ["c@d.com"], subject: "Hi" },
    },
    { RESEND_API_KEY: "re_direct_key" },
    fakeFetch,
  );

  assert.equal(res.status, 200);
  assert.equal(capturedUrl, "https://api.resend.com/emails");
  assert.equal(capturedInit.headers.Authorization, "Bearer re_direct_key");
  assert.equal(capturedInit.headers["Idempotency-Key"], "idem-1");
  assert.equal(JSON.parse(capturedInit.body).subject, "Hi");
});
