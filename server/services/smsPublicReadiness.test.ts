import test from "node:test";
import assert from "node:assert/strict";
import { smsConfig, smsPublicReadiness } from "./smsPolicy";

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
