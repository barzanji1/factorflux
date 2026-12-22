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
  consent: "granted",
  suppressed: false,
  ...overrides,
});

test("maps suppression and live delivery into clear staff statuses", () => {
  const active = contact({ key: "portal:5", consentOrigin: "portal", consentSource: "invitation_activation" });
  assert.equal(resolveConsentStatus(active), "consent_verified");
  assert.equal(smsStatusLabel(resolveConsentStatus(active)), "SMS Ready");
  assert.equal(resolveStaffSmsStatus(active, true), "consent_verified");
  assert.equal(resolveStaffSmsStatus(active, false), "delivery_unavailable");
  assert.equal(smsStatusLabel(resolveStaffSmsStatus(active, false)), "Delivery Unavailable");
  assert.equal(consentSourceLabel(active.consentSource, active.consentOrigin), "Portal activation opt-in");

  const optedOut = contact({ key: "portal:5", suppressed: true });
  assert.equal(resolveConsentStatus(optedOut), "opted_out");
  assert.equal(smsStatusLabel(resolveStaffSmsStatus(optedOut, true)), "Opted Out");
});

test("prefers non-suppressed primary contact by default", () => {
  const primary = contact({ key: "primary", primary: true });
  const portalRep = contact({ key: "portal:9", name: "Portal Rep" });
  assert.equal(pickDefaultSmsContact([primary, portalRep])?.key, "primary");
  assert.equal(pickDefaultSmsContact([{ ...primary, suppressed: true }, portalRep])?.key, "portal:9");
});

test("never shows manual Record Consent entry; keeps Record opt-out for active contacts only", () => {
  const active = contact({ key: "primary" });
  const optedOut = contact({ key: "primary", suppressed: true });

  assert.equal(shouldShowManualConsentEntry(active, true), false);
  assert.equal(shouldShowManualConsentEntry(optedOut, true), false);
  assert.equal(shouldShowManualRevokeAction(active, true), true);
  assert.equal(shouldShowManualRevokeAction(active, false), false);
  assert.equal(shouldShowManualRevokeAction(optedOut, true), false);
});
