export type StaffConsentStatus = "consent_verified" | "consent_required" | "opted_out";
export type StaffSmsStatus = StaffConsentStatus | "delivery_unavailable";

export type SmsContactView = {
  key: string;
  name: string;
  phone: string;
  consent: "granted" | "revoked" | "none";
  suppressed: boolean;
  consentStatus?: StaffConsentStatus;
  staffStatus?: StaffSmsStatus;
  consentOrigin?: "portal" | "manual" | null;
  consentSource?: string | null;
  disclosureVersion?: string | null;
  consentedAt?: string | null;
  withdrawnAt?: string | null;
  consentScope?: string | null;
  verifiedByRepresentative?: string | null;
  primary?: boolean;
  isPrimary?: boolean;
  is_primary?: boolean;
};

export function resolveConsentStatus(contact?: SmsContactView | null): StaffConsentStatus {
  if (!contact) return "consent_required";
  if (contact.suppressed || contact.consent === "revoked" || contact.consentStatus === "opted_out") return "opted_out";
  if (contact.consent === "granted" || contact.consentStatus === "consent_verified") return "consent_verified";
  return "consent_required";
}

export function resolveStaffSmsStatus(contact: SmsContactView | null | undefined, liveEnabled: boolean): StaffSmsStatus {
  const consent = resolveConsentStatus(contact);
  if (consent === "opted_out") return "opted_out";
  if (consent === "consent_required") return "consent_required";
  return liveEnabled ? "consent_verified" : "delivery_unavailable";
}

export function smsStatusLabel(status: StaffSmsStatus): string {
  switch (status) {
    case "consent_verified": return "Consent Verified";
    case "consent_required": return "Consent Required";
    case "opted_out": return "Opted Out";
    case "delivery_unavailable": return "Delivery Unavailable";
  }
}

export function consentSourceLabel(source?: string | null, origin?: "portal" | "manual" | null): string {
  if (source === "invitation_activation") return "Portal activation opt-in";
  if (source === "customer_preferences") return "Portal SMS preferences";
  if (source && source.trim()) return source.trim();
  return origin === "portal" ? "Portal opt-in" : "Documented consent";
}

export function pickDefaultSmsContact(contacts: SmsContactView[]): SmsContactView | undefined {
  return (
    contacts.find((c) => c.key.startsWith("portal:") && resolveConsentStatus(c) === "consent_verified") ??
    contacts.find((c) => resolveConsentStatus(c) === "consent_verified") ??
    contacts.find((c) => c.primary || c.isPrimary || c.is_primary) ??
    contacts[0]
  );
}

export function shouldShowManualConsentEntry(contact: SmsContactView | undefined, canManageConsent: boolean): boolean {
  if (!canManageConsent || !contact) return false;
  if (contact.key.startsWith("portal:")) return false;
  return resolveConsentStatus(contact) === "consent_required";
}

export function shouldShowManualRevokeAction(contact: SmsContactView | undefined, canManageConsent: boolean): boolean {
  if (!canManageConsent || !contact) return false;
  return resolveConsentStatus(contact) === "consent_verified";
}
