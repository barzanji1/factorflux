import { smsConfig } from "./smsPolicy";

type Check = { name: string; status: "passed" | "blocked" | "unverified"; detail: string };
type ReadinessOptions = { productionOrigin: string; expectedPhone: string; expectedService: string };

/** Explicit operator check only. GET requests, no database, no send/test messages. */
export async function inspectSmsReadiness(
  env: NodeJS.ProcessEnv,
  options: ReadinessOptions,
  request: typeof fetch = fetch,
) {
  const config = smsConfig(env);
  const checks: Check[] = [];
  const add = (name: string, passed: boolean, detail: string) =>
    checks.push({ name, status: passed ? "passed" : "blocked", detail });
  add("server_configuration", config.configured,
    config.missingConfiguration.length ? `Missing or invalid: ${config.missingConfiguration.join(", ")}` :
      config.overlapsOtherRealm ? "Development and production sender configuration overlaps." : "Environment-specific configuration is structurally valid.");
  add("dedicated_sender", config.from === options.expectedPhone, "Sender must match the dedicated business number.");
  add("canonical_callbacks", config.callbackBase === options.productionOrigin.replace(/\/$/, ""), "Callback origin must exactly match the independently verified production origin.");
  add("explicit_activation", config.liveEnabled, config.liveEnabled ? "Live delivery is enabled." : "Live delivery remains disabled; this check never enables it.");
  // These are human attestations, never inferred from a registered campaign.
  add("financial_use_case_clearance", env[`SMS_${config.environment.toUpperCase()}_USE_CASE_APPROVED`] === "true",
    "Factoring and financial messaging require documented provider clearance; campaign approval alone is insufficient.");
  add("advanced_opt_out_confirmation", env[`SMS_${config.environment.toUpperCase()}_ADVANCED_OPTOUT_CONFIRMED`] === "true",
    "Verify Advanced Opt-Out and its exact STOP/START/HELP responses in Twilio Console; service metadata alone does not prove it.");
  add("webhook_activation", config.webhooksEnabled, "Signed callbacks must be explicitly enabled independently of outbound delivery.");

  async function get(url: string) {
    // All endpoints below are fixed trusted Twilio hosts. Do not follow
    // redirects, or reuse provider pagination URLs with an Authorization header.
    try {
      const response = await request(url, { method: "GET", redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}` } });
      if (!response.ok) return { ok: false as const, status: response.status };
      return { ok: true as const, data: await response.json() };
    } catch { return { ok: false as const, status: 0 }; }
  }
  if (!/^AC[a-fA-F0-9]{32}$/.test(config.accountSid) || !config.authToken) {
    checks.push({ name: "provider_authentication", status: "blocked", detail: "Account SID and account Auth Token are unavailable. No provider requests made." });
    return { environment: config.environment, readyForLiveTest: false, checks };
  }
  const account = await get(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}.json`);
  const authenticated = account.ok && account.data.sid === config.accountSid && account.data.status === "active";
  add("provider_authentication", authenticated, account.ok ? `Account status: ${String(account.data.status)}` : `Account GET failed (HTTP ${account.status || "network failure"}).`);
  if (!authenticated) return { environment: config.environment, readyForLiveTest: false, checks };

  const numbers = await get(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(options.expectedPhone)}&PageSize=10`);
  const number = numbers.ok ? numbers.data.incoming_phone_numbers?.find((n: any) => n.phone_number === options.expectedPhone && n.account_sid === config.accountSid) : undefined;
  add("number_ownership", !!number, "Dedicated number must be owned by the authenticated account.");
  add("sms_capability", number?.capabilities?.sms === true, "Number must have SMS capability.");
  checks.push({ name: "mms_capability", status: number ? "passed" : "unverified",
    detail: number ? `MMS capable: ${number.capabilities?.mms === true}. FactorFlux currently accepts text SMS only, not MMS attachments.` : "Number capabilities unavailable." });
  if (/^MG[a-fA-F0-9]{32}$/.test(config.messagingServiceSid)) {
    const base = `https://messaging.twilio.com/v1/Services/${config.messagingServiceSid}`;
    const service = await get(base);
    const serviceOwned = service.ok && service.data.account_sid === config.accountSid;
    add("messaging_service", serviceOwned && service.data.friendly_name === options.expectedService, "Configured service must belong to this account and match the requested service name.");
    // Fetch a specific sender instead of scanning a paginated pool.
    const member = number?.sid && /^PN[a-fA-F0-9]{32}$/.test(number.sid) ? await get(`${base}/PhoneNumbers/${number.sid}`) : undefined;
    add("sender_association", !!(member?.ok && member.data.phone_number === options.expectedPhone), "Dedicated number must be in this Messaging Service sender pool.");
    const source = serviceOwned ? service.data.use_inbound_webhook_on_number ? number : service.data : undefined;
    const inboundUrl = serviceOwned && service.data.use_inbound_webhook_on_number ? source?.sms_url : source?.inbound_request_url;
    const method = serviceOwned && service.data.use_inbound_webhook_on_number ? source?.sms_method : source?.inbound_method;
    add("inbound_route", inboundUrl === `${config.callbackBase}/api/sms/webhooks/inbound` && method === "POST",
      "Effective number/service inbound webhook must use the canonical inbound URL and POST.");
    checks.push({ name: "delivery_callbacks", status: "unverified", detail: "The sender supplies a per-message /api/sms/webhooks/status/{messageId} callback. Actual provider delivery requires a separately authorized live test." });
    const campaigns = await get(`${base}/Compliance/Usa2p?PageSize=50`);
    // Twilio's list resource uses "compliance", not the singular resource name.
    const entries: any[] = campaigns.ok && Array.isArray(campaigns.data.compliance) ? campaigns.data.compliance : [];
    const approved = entries.filter(c => c.campaign_status === "VERIFIED");
    add("a2p_campaign", approved.length > 0, entries.length ? `Campaign statuses: ${entries.map(c => String(c.campaign_status)).join(", ")}. A VERIFIED campaign is required.` : "Campaign records unavailable or absent.");
    // A brand can be approved while its campaign is still being reviewed.
    // Inspect both independently instead of hiding brand status behind approval.
    const brands = [...new Set(entries.map(c => c.brand_registration_sid).filter(s => /^BN[a-fA-F0-9]{32}$/.test(s)))];
    let verifiedBrand = false;
    const brandStatuses: string[] = [];
    for (const sid of brands) {
      const brand = await get(`https://messaging.twilio.com/v1/a2p/BrandRegistrations/${sid}`);
      brandStatuses.push(brand.ok ? String(brand.data.status) : `HTTP ${brand.status || "network failure"}`);
      if (brand.ok && brand.data.status === "APPROVED") verifiedBrand = true;
    }
    add("a2p_brand", verifiedBrand, `Associated brand statuses: ${brandStatuses.join(", ") || "unavailable"}. An APPROVED brand is required independently of campaign approval.`);
    checks.push({ name: "campaign_scope", status: "unverified",
      detail: `Approved campaign categories: ${approved.map(c => String(c.us_app_to_person_usecase)).join(", ") || "unavailable"}. Category and direct-lending flags do not establish approval for factoring, collections or all financial content; review the exact registered samples with Twilio.` });
  } else {
    checks.push({ name: "messaging_service", status: "blocked", detail: "Valid Messaging Service SID required before service, A2P and inbound routing can be inspected." });
  }
  return { environment: config.environment, readyForLiveTest: false, checks };
}
