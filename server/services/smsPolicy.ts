import { createHmac, timingSafeEqual } from "node:crypto";

export function smsConfig(env: NodeJS.ProcessEnv = process.env) {
  const environment = env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "test" ? "test" : "development";
  const prefix = `SMS_${environment.toUpperCase()}_`;
  const get = (name: string) => env[prefix + name]?.trim() || "";
  const accountSid = get("ACCOUNT_SID");
  const authToken = get("AUTH_TOKEN");
  const from = get("FROM");
  const messagingServiceSid = get("MESSAGING_SERVICE_SID");
  const callbackBase = get("CALLBACK_BASE");
  const otherPrefix = environment === "production" ? "SMS_DEVELOPMENT_" : "SMS_PRODUCTION_";
  const overlapsOtherRealm = ["ACCOUNT_SID", "FROM", "MESSAGING_SERVICE_SID"].some(key => get(key) && get(key) === env[otherPrefix + key]?.trim());
  let validBase = false;
  try {
    const url = new URL(callbackBase);
    validBase = url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/" && !/localhost|replit\.dev$|example\.(invalid|com)$/.test(url.hostname);
  } catch { /* missing configuration fails closed */ }
  const configured = /^AC[a-fA-F0-9]{32}$/.test(accountSid) && !!authToken && /^\+[1-9]\d{7,14}$/.test(from) && /^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid) && validBase && !overlapsOtherRealm;
  const complianceApproved = get("USE_CASE_APPROVED") === "true"
    && get("A2P_APPROVED") === "true" && get("ADVANCED_OPTOUT_CONFIRMED") === "true";
  const liveEnabled = environment === "production" && configured && complianceApproved && get("LIVE_ENABLED") === "true";
  const missingConfiguration = [
    !/^AC[a-fA-F0-9]{32}$/.test(accountSid) && "ACCOUNT_SID",
    !authToken && "AUTH_TOKEN",
    !/^\+[1-9]\d{7,14}$/.test(from) && "FROM",
    !/^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid) && "MESSAGING_SERVICE_SID",
    !validBase && "CALLBACK_BASE",
  ].filter((name): name is string => !!name).map(name => prefix + name);
  const webhooksEnabled = configured && get("ADVANCED_OPTOUT_CONFIRMED") === "true" && get("WEBHOOKS_ENABLED") === "true";

  const missingCompliance = [
    get("A2P_APPROVED") !== "true" && "A2P 10DLC approval",
    get("USE_CASE_APPROVED") !== "true" && "financial use-case clearance",
    get("ADVANCED_OPTOUT_CONFIRMED") !== "true" && "Advanced Opt-Out confirmation",
  ].filter((item): item is string => !!item);

  const missingConfigLabels = [
    (!/^AC[a-fA-F0-9]{32}$/.test(accountSid) || !authToken) && "Twilio credentials",
    !/^\+[1-9]\d{7,14}$/.test(from) && "approved sender number",
    !/^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid) && "Messaging Service SID",
    !validBase && "HTTPS webhook callback base",
    overlapsOtherRealm && "non-overlapping environment sender configuration",
  ].filter((item): item is string => !!item);

  type SmsDeliveryState = "live_enabled" | "intentionally_disabled" | "compliance_not_confirmed" | "missing_configuration" | "non_production_environment";
  let deliveryState: SmsDeliveryState;
  let deliveryLabel: string;
  let blockers: string[];
  let message: string;

  if (liveEnabled) {
    deliveryState = "live_enabled";
    deliveryLabel = "Live SMS Enabled";
    blockers = [];
    message = "Live SMS enabled. Each message requires explicit confirmation.";
  } else if (environment !== "production") {
    deliveryState = "non_production_environment";
    deliveryLabel = "Disabled in Development";
    blockers = ["Live SMS delivery is restricted to production environments."];
    message = "Live SMS delivery is disabled outside production. Production credentials are never used in development or test environments. Nothing will be sent.";
  } else if (!configured) {
    deliveryState = "missing_configuration";
    deliveryLabel = "Configuration Incomplete";
    blockers = missingConfigLabels.map(item => `Missing or invalid ${item}.`);
    message = `Live SMS is unavailable because required server configuration is incomplete: ${missingConfigLabels.join(", ")}. Nothing will be sent.`;
  } else if (!complianceApproved) {
    deliveryState = "compliance_not_confirmed";
    deliveryLabel = "Compliance Pending";
    blockers = missingCompliance.map(item => `Pending ${item}.`);
    message = `Provider configuration is present, but live SMS is blocked pending compliance confirmation: ${missingCompliance.join(", ")}. Nothing will be sent.`;
  } else {
    deliveryState = "intentionally_disabled";
    deliveryLabel = "Live Delivery Off";
    blockers = [
      "Production live SMS activation flag is intentionally off (SMS_PRODUCTION_LIVE_ENABLED=false).",
      ...(!webhooksEnabled ? ["Signed Twilio webhook processing is also off (SMS_PRODUCTION_WEBHOOKS_ENABLED=false)."] : []),
    ];
    message = webhooksEnabled
      ? "Provider credentials, approved sender, and compliance clearances are configured. Live SMS delivery is intentionally disabled pending explicit activation. Nothing will be sent."
      : "Provider credentials, approved sender, and compliance clearances are configured. Live SMS delivery and signed webhooks are intentionally disabled pending controlled activation. Nothing will be sent.";
  }

  const testAllowlist = (env.SMS_TEST_ALLOWLIST || "")
    .split(",")
    .map(v => v.trim())
    .filter(v => /^\+[1-9]\d{7,14}$/.test(v));

  return {
    environment, accountSid, authToken, from, messagingServiceSid,
    missingConfiguration, overlapsOtherRealm, complianceApproved,
    callbackBase: callbackBase.replace(/\/$/, ""), configured, liveEnabled,
    webhooksEnabled,
    deliveryState, deliveryLabel, blockers,
    testAllowlist,
    dailySegments: Math.max(1, Math.min(10000, Number(get("DAILY_SEGMENT_LIMIT")) || 100)),
    message,
  };
}
export type SmsConfig = ReturnType<typeof smsConfig>;
export function isSmsPhoneAllowlisted(config: Pick<SmsConfig, "testAllowlist">, phone: string) {
  return !config.testAllowlist?.length || config.testAllowlist.includes(phone);
}
/** Presentation metadata only: never turn configuration into a provider-health claim. */
export function smsPublicReadiness(config: SmsConfig) {
  const credentialsPresent = /^AC[a-fA-F0-9]{32}$/.test(config.accountSid) && !!config.authToken;
  const senderPresent = /^\+[1-9]\d{7,14}$/.test(config.from)
    && /^MG[a-fA-F0-9]{32}$/.test(config.messagingServiceSid);
  return {
    connection: {
      state: credentialsPresent ? "configured_unverified" : "not_configured",
      label: credentialsPresent ? "Credentials configured · connection unverified" : "Server credentials not configured",
    },
    sender: {
      state: senderPresent ? "configured_unverified" : "not_configured",
      label: senderPresent ? "Sender configured · provider readiness unverified" : "Sender not configured",
    },
    approval: {
      state: config.complianceApproved ? "staff_recorded" : "not_confirmed",
      label: config.complianceApproved ? "Compliance clearance recorded by staff" : "Messaging approval not confirmed",
    },
    webhooksEnabled: config.webhooksEnabled,
    deliveryState: config.deliveryState,
    deliveryLabel: config.deliveryLabel,
    blockers: config.blockers,
  };
}
export function validTwilioSignature(token: string, url: string, fields: Record<string, unknown>, signature: string) {
  if (!token || !signature || Object.values(fields).some(v => typeof v !== "string")) return false;
  const input = url + Object.keys(fields).sort().map(key => key + fields[key]).join("");
  const expected = Buffer.from(createHmac("sha1", token).update(input).digest("base64"));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export async function twilioCreate(config: SmsConfig, message: { id: string; phone: string; body: string }) {
  if (!config.liveEnabled) throw Object.assign(new Error("Live SMS disabled"), { definitelyNotAccepted: true });
  if (!isSmsPhoneAllowlisted(config, message.phone)) {
    console.warn("[sms] TEST_ALLOWLIST_BLOCKED", { messageId: message.id });
    throw Object.assign(new Error("TEST_ALLOWLIST_BLOCKED"), { definitelyNotAccepted: true, retryable: false });
  }
  // A transport timeout has unknown acceptance. Never automatically retry it.
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
    method: "POST", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: message.phone, From: config.from, MessagingServiceSid: config.messagingServiceSid, Body: message.body,
      StatusCallback: `${config.callbackBase}/api/sms/webhooks/status/${message.id}` }),
  });
  if (!response.ok) {
    // Keep only the numeric code; provider error text can contain phone
    // numbers, credentials or message content and must never reach logs.
    const data = await response.json().catch(() => ({})) as { code?: unknown };
    const providerCode = Number.isInteger(data.code) ? Number(data.code) : undefined;
    // 5xx can be raised after acceptance. Only explicit 4xx rejection is known safe.
    throw Object.assign(new Error("Twilio rejected or could not confirm the request"), { providerCode, definitelyNotAccepted: response.status >= 400 && response.status < 500, retryable: response.status === 429 });
  }
  const data = await response.json() as { sid?: string; status?: string };
  if (!/^SM[a-fA-F0-9]{32}$/.test(data.sid || "")) throw new Error("Provider acceptance could not be established");
  return { sid: data.sid!, status: data.status || "accepted" };
}
