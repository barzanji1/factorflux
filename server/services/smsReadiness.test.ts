import test from "node:test";
import assert from "node:assert/strict";
import { inspectSmsReadiness } from "./smsReadiness";
import { smsConfig } from "./smsPolicy";

const account = `AC${"1".repeat(32)}`, service = `MG${"2".repeat(32)}`, number = `PN${"3".repeat(32)}`, brand = `BN${"4".repeat(32)}`;
const options = { productionOrigin: "https://sms.fixture.invalid", expectedPhone: "+13855503921", expectedService: "FactorFlux SMS" };
const env = {
  NODE_ENV: "production", SMS_PRODUCTION_ACCOUNT_SID: account, SMS_PRODUCTION_AUTH_TOKEN: "fictional-secret-never-output",
  SMS_PRODUCTION_FROM: options.expectedPhone, SMS_PRODUCTION_MESSAGING_SERVICE_SID: service,
  SMS_PRODUCTION_CALLBACK_BASE: options.productionOrigin, SMS_PRODUCTION_A2P_APPROVED: "true",
};
function provider(overrides: Record<string, any> = {}) {
  const calls: string[] = [];
  const request = (async (input, init) => {
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    const url = new URL(String(input));
    assert(["api.twilio.com", "messaging.twilio.com"].includes(url.hostname));
    calls.push(url.pathname);
    const data = url.pathname.endsWith(`/Accounts/${account}.json`) ? { sid: account, status: "active" } :
      url.pathname.endsWith("/IncomingPhoneNumbers.json") ? { incoming_phone_numbers: [{ sid: number, account_sid: account, phone_number: options.expectedPhone, capabilities: { sms: true, mms: true } }] } :
      url.pathname.endsWith(`/Services/${service}`) ? { account_sid: account, friendly_name: options.expectedService, use_inbound_webhook_on_number: false, inbound_request_url: `${options.productionOrigin}/api/sms/webhooks/inbound`, inbound_method: "POST" } :
      url.pathname.endsWith(`/PhoneNumbers/${number}`) ? { phone_number: options.expectedPhone } :
      url.pathname.endsWith("/Compliance/Usa2p") ? { compliance: [{ campaign_status: "VERIFIED", brand_registration_sid: brand, us_app_to_person_usecase: "CUSTOMER_CARE" }] } :
      url.pathname.endsWith(`/BrandRegistrations/${brand}`) ? { status: "APPROVED" } : {};
    return Response.json({ ...data, ...overrides[url.pathname] });
  }) as typeof fetch;
  return { calls, request };
}
test("Readiness fails closed without credentials and never attempts a provider call", async () => {
  const result = await inspectSmsReadiness({ NODE_ENV: "production" }, options, (() => { throw Error("Must not request"); }) as typeof fetch);
  assert.equal(result.readyForLiveTest, false);
  assert.equal(result.checks.find(c => c.name === "provider_authentication")?.status, "blocked");
  assert(smsConfig({ NODE_ENV: "production" }).missingConfiguration.includes("SMS_PRODUCTION_AUTH_TOKEN"));
});
test("Read-only readiness verifies sender, service, campaign and brand but never infers financial or opt-out clearance", async () => {
  const mock = provider();
  const result = await inspectSmsReadiness(env, options, mock.request);
  for (const name of ["provider_authentication", "number_ownership", "sms_capability", "sender_association", "inbound_route", "a2p_campaign", "a2p_brand"]) {
    assert.equal(result.checks.find(c => c.name === name)?.status, "passed", name);
  }
  assert.equal(result.checks.find(c => c.name === "financial_use_case_clearance")?.status, "blocked");
  assert.equal(result.checks.find(c => c.name === "advanced_opt_out_confirmation")?.status, "blocked");
  assert.equal(result.readyForLiveTest, false);
  assert.equal(mock.calls.length, 6);
  assert(!JSON.stringify(result).includes(env.SMS_PRODUCTION_AUTH_TOKEN));
});
test("Readiness rejects inactive accounts, wrong service routing, unapproved campaigns and absent memberships", async () => {
  const inactive = provider({ [`/2010-04-01/Accounts/${account}.json`]: { status: "suspended" } });
  const result = await inspectSmsReadiness(env, options, inactive.request);
  assert.equal(inactive.calls.length, 1);
  assert.equal(result.checks.find(c => c.name === "provider_authentication")?.status, "blocked");
  const mock = provider({
    [`/v1/Services/${service}`]: { inbound_request_url: "https://wrong.fixture.invalid", friendly_name: "Other service" },
    [`/v1/Services/${service}/PhoneNumbers/${number}`]: { phone_number: "+13035550100" },
    [`/v1/Services/${service}/Compliance/Usa2p`]: { compliance: [{ campaign_status: "PENDING" }] },
  });
  const failed = await inspectSmsReadiness(env, options, mock.request);
  for (const name of ["messaging_service", "sender_association", "inbound_route", "a2p_campaign", "a2p_brand"]) {
    assert.equal(failed.checks.find(c => c.name === name)?.status, "blocked", name);
  }
});
test("Readiness network/authentication errors are sanitized and never become approval", async () => {
  const result = await inspectSmsReadiness(env, options, (async () => {
    throw Error(`network error ${env.SMS_PRODUCTION_AUTH_TOKEN}`);
  }) as typeof fetch);
  assert(!JSON.stringify(result).includes(env.SMS_PRODUCTION_AUTH_TOKEN));
  assert.equal(result.readyForLiveTest, false);
});
test("Real Twilio compliance envelope distinguishes pending campaign from approved brand", async () => {
  const mock = provider({
    [`/v1/Services/${service}/Compliance/Usa2p`]: { compliance: [{
      campaign_status: "IN_PROGRESS", brand_registration_sid: brand, us_app_to_person_usecase: "CUSTOMER_CARE",
    }], meta: { next_page_url: null } },
  });
  const result = await inspectSmsReadiness(env, options, mock.request);
  assert.equal(result.checks.find(c => c.name === "a2p_campaign")?.status, "blocked");
  assert.match(result.checks.find(c => c.name === "a2p_campaign")!.detail, /IN_PROGRESS/);
  assert.equal(result.checks.find(c => c.name === "a2p_brand")?.status, "passed");
  assert.equal(result.readyForLiveTest, false);
});
