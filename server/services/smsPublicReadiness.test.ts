import test from "node:test";
import assert from "node:assert/strict";
import { isSmsPhoneAllowlisted, smsConfig, smsPublicReadiness, twilioCreate } from "./smsPolicy";

test("SMS availability metadata distinguishes configuration from verified provider status without secrets", () => {
  const env = {
    NODE_ENV: "production", SMS_PRODUCTION_ACCOUNT_SID: `AC${"1".repeat(32)}`,
    SMS_PRODUCTION_AUTH_TOKEN: "fictional-secret-do-not-expose", SMS_PRODUCTION_FROM: "+13035550100",
    SMS_PRODUCTION_MESSAGING_SERVICE_SID: `MG${"2".repeat(32)}`, SMS_PRODUCTION_CALLBACK_BASE: "https://sms.fixture.invalid",
  };
  const result = smsPublicReadiness(smsConfig(env));
  assert.equal(result.connection.state, "configured_unverified");
  assert.equal(result.sender.state, "configured_unverified");
  assert.equal(result.approval.state, "not_confirmed");
  assert.match(result.connection.label, /unverified/);
  const text = JSON.stringify(result);
  for (const secret of [env.SMS_PRODUCTION_AUTH_TOKEN, env.SMS_PRODUCTION_ACCOUNT_SID, env.SMS_PRODUCTION_MESSAGING_SERVICE_SID]) assert(!text.includes(secret));
  assert(!text.includes("online"));
});

test("Development availability does not borrow production credentials or claim campaign approval from staff flags", () => {
  const env = {
    NODE_ENV: "development", SMS_PRODUCTION_ACCOUNT_SID: `AC${"1".repeat(32)}`,
    SMS_PRODUCTION_AUTH_TOKEN: "fictional", SMS_PRODUCTION_A2P_APPROVED: "true",
  };
  assert.equal(smsPublicReadiness(smsConfig(env)).connection.state, "not_configured");
  const config = smsConfig({ NODE_ENV: "production", SMS_PRODUCTION_A2P_APPROVED: "true",
    SMS_PRODUCTION_USE_CASE_APPROVED: "true", SMS_PRODUCTION_ADVANCED_OPTOUT_CONFIRMED: "true" });
  assert.equal(smsPublicReadiness(config).approval.state, "staff_recorded");
  assert.match(smsPublicReadiness(config).approval.label, /recorded by staff/);
  assert.equal(config.liveEnabled, false);
});

test("SMS readiness distinguishes intentionally disabled live delivery from missing configuration or compliance", () => {
  const baseProd = {
    NODE_ENV: "production",
    SMS_PRODUCTION_ACCOUNT_SID: `AC${"1".repeat(32)}`,
    SMS_PRODUCTION_AUTH_TOKEN: "fictional-secret-do-not-expose",
    SMS_PRODUCTION_FROM: "+13855503921",
    SMS_PRODUCTION_MESSAGING_SERVICE_SID: `MG${"2".repeat(32)}`,
    SMS_PRODUCTION_CALLBACK_BASE: "https://factorflux.co",
  };

  const missingCfg = smsConfig({ NODE_ENV: "production" });
  assert.equal(missingCfg.deliveryState, "missing_configuration");
  assert.equal(missingCfg.deliveryLabel, "Configuration Incomplete");
  assert.match(missingCfg.message, /server configuration is incomplete/i);

  const pendingCompliance = smsConfig(baseProd);
  assert.equal(pendingCompliance.deliveryState, "compliance_not_confirmed");
  assert.equal(pendingCompliance.deliveryLabel, "Compliance Pending");
  assert.match(pendingCompliance.message, /A2P 10DLC approval/);

  const intentionallyOff = smsConfig({
    ...baseProd,
    SMS_PRODUCTION_A2P_APPROVED: "true",
    SMS_PRODUCTION_USE_CASE_APPROVED: "true",
    SMS_PRODUCTION_ADVANCED_OPTOUT_CONFIRMED: "true",
    SMS_PRODUCTION_LIVE_ENABLED: "false",
    SMS_PRODUCTION_WEBHOOKS_ENABLED: "false",
  });
  assert.equal(intentionallyOff.deliveryState, "intentionally_disabled");
  assert.equal(intentionallyOff.deliveryLabel, "Live Delivery Off");
  assert.match(intentionallyOff.message, /intentionally disabled/i);
  assert.equal(intentionallyOff.blockers.length, 2);
  assert(!JSON.stringify(smsPublicReadiness(intentionallyOff)).includes(baseProd.SMS_PRODUCTION_AUTH_TOKEN));

  const devEnv = smsConfig({ ...baseProd, NODE_ENV: "development" });
  assert.equal(devEnv.deliveryState, "non_production_environment");
  assert.equal(devEnv.deliveryLabel, "Disabled in Development");

  const enabled = smsConfig({
    ...baseProd,
    SMS_PRODUCTION_A2P_APPROVED: "true",
    SMS_PRODUCTION_USE_CASE_APPROVED: "true",
    SMS_PRODUCTION_ADVANCED_OPTOUT_CONFIRMED: "true",
    SMS_PRODUCTION_LIVE_ENABLED: "true",
    SMS_PRODUCTION_WEBHOOKS_ENABLED: "true",
  });
  assert.equal(enabled.deliveryState, "live_enabled");
  assert.equal(enabled.liveEnabled, true);
  assert.equal(enabled.blockers.length, 0);
});

test("SMS_TEST_ALLOWLIST restricts outbound sends to listed E.164 numbers and allows all when empty", async () => {
  const base = {
    NODE_ENV: "production",
    SMS_PRODUCTION_ACCOUNT_SID: `AC${"1".repeat(32)}`,
    SMS_PRODUCTION_AUTH_TOKEN: "fictional-secret-do-not-expose",
    SMS_PRODUCTION_FROM: "+13855503921",
    SMS_PRODUCTION_MESSAGING_SERVICE_SID: `MG${"2".repeat(32)}`,
    SMS_PRODUCTION_CALLBACK_BASE: "https://factorflux.co",
    SMS_PRODUCTION_A2P_APPROVED: "true",
    SMS_PRODUCTION_USE_CASE_APPROVED: "true",
    SMS_PRODUCTION_ADVANCED_OPTOUT_CONFIRMED: "true",
    SMS_PRODUCTION_LIVE_ENABLED: "true",
  };
  const openCfg = smsConfig(base);
  assert.deepEqual(openCfg.testAllowlist, []);
  assert.equal(isSmsPhoneAllowlisted(openCfg, "+18015551234"), true);

  const restrictedCfg = smsConfig({ ...base, SMS_TEST_ALLOWLIST: " +18015551234 , +13855503921, invalid " });
  assert.deepEqual(restrictedCfg.testAllowlist, ["+18015551234", "+13855503921"]);
  assert.equal(isSmsPhoneAllowlisted(restrictedCfg, "+18015551234"), true);
  assert.equal(isSmsPhoneAllowlisted(restrictedCfg, "+18015559999"), false);

  await assert.rejects(
    twilioCreate(restrictedCfg, { id: "msg-1", phone: "+18015559999", body: "TPF: Test. Reply STOP to opt out." }),
    (err: any) => err?.message === "TEST_ALLOWLIST_BLOCKED" && err?.definitelyNotAccepted === true && err?.retryable === false,
  );
});
