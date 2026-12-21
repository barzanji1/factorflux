import test from "node:test";
import assert from "node:assert/strict";
import {
  consentSourceLabel,
  pickDefaultSmsContact,
  resolveConsentStatus,
  resolveStaffSmsStatus,
  shouldShowManualConsentEntry,
  shouldShowManualRevokeAction,
  smsStatusLabel,
  type SmsContactView,
} from "./sms-consent-status";

const contact = (overrides: Partial<SmsContactView> = {}): SmsContactView => ({
  key: "primary",
  name: "Company Contact",
  phone: "+13035550100",
  consent: "none",
  suppressed: false,
  ...overrides,
});

test("maps consent and live delivery into exact staff statuses without conflating them", () => {
  const verified = contact({ key: "portal:5", consent: "granted", consentStatus: "consent_verified", consentOrigin: "portal", consentSource: "invitation_activation" });
  assert.equal(resolveConsentStatus(verified), "consent_verified");
  assert.equal(smsStatusLabel(resolveConsentStatus(verified)), "Consent Verified");
  assert.equal(resolveStaffSmsStatus(verified, true), "consent_verified");
  assert.equal(resolveStaffSmsStatus(verified, false), "delivery_unavailable");
  assert.equal(smsStatusLabel(resolveStaffSmsStatus(verified, false)), "Delivery Unavailable");
  assert.equal(consentSourceLabel(verified.consentSource, verified.consentOrigin), "Portal activation opt-in");

  const required = contact({ key: "primary", consent: "none" });
  assert.equal(smsStatusLabel(resolveStaffSmsStatus(required, false)), "Consent Required");

  const optedOut = contact({ key: "portal:5", consent: "granted", suppressed: true });
  assert.equal(resolveConsentStatus(optedOut), "opted_out");
  assert.equal(smsStatusLabel(resolveStaffSmsStatus(optedOut, true)), "Opted Out");
});

test("prefers verified portal representative as default contact over unconsented directory primary", () => {
  const primary = contact({ key: "primary", primary: true, consent: "none" });
  const portalRep = contact({ key: "portal:9", name: "Portal Rep", consent: "granted", consentOrigin: "portal" });
  assert.equal(pickDefaultSmsContact([primary, portalRep])?.key, "portal:9");
  assert.equal(pickDefaultSmsContact([primary])?.key, "primary");
});

test("eliminates redundant manual Record Consent when qualifying consent already exists or contact is opted out", () => {
  const verifiedPortal = contact({ key: "portal:9", consent: "granted" });
  const unconsentedPortal = contact({ key: "portal:10", consent: "none" });
  const unconsentedDirectory = contact({ key: "primary", consent: "none" });
  const verifiedDirectory = contact({ key: "primary", consent: "granted" });
  const optedOutDirectory = contact({ key: "primary", consent: "revoked", suppressed: true });

  assert.equal(shouldShowManualConsentEntry(verifiedPortal, true), false);
  assert.equal(shouldShowManualConsentEntry(unconsentedPortal, true), false);
  assert.equal(shouldShowManualConsentEntry(verifiedDirectory, true), false);
  assert.equal(shouldShowManualConsentEntry(optedOutDirectory, true), false);
  assert.equal(shouldShowManualConsentEntry(unconsentedDirectory, true), true);
  assert.equal(shouldShowManualConsentEntry(unconsentedDirectory, false), false);

  assert.equal(shouldShowManualRevokeAction(verifiedPortal, true), true);
  assert.equal(shouldShowManualRevokeAction(verifiedDirectory, true), true);
  assert.equal(shouldShowManualRevokeAction(unconsentedDirectory, true), false);
  assert.equal(shouldShowManualRevokeAction(optedOutDirectory, true), false);
});
