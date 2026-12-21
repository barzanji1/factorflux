export type AccessRole = "carrier" | "broker";
export type LifecycleStatus = "pending" | "accepted_active" | "expired" | "revoked" | "access_disabled";

export type InvitationRecord = {
  id: number;
  email: string;
  role: AccessRole;
  companyId: number;
  companyName: string;
  createdAt?: string | null;
  expiresAt: string;
  redeemedAt?: string | null;
  revokedAt?: string | null;
  status: string;
  lifecycleStatus?: LifecycleStatus;
  deliveryStatus: string;
  accountId?: number | null;
  accountEnabled?: boolean | null;
  displayName?: string | null;
};

export type AccountRecord = {
  id: number;
  email: string;
  displayName?: string;
  enabled: boolean;
  canReactivate?: boolean;
  accessStatus?: LifecycleStatus;
  activatedAt?: string | null;
  invitedAt?: string | null;
  companyName: string;
  role: AccessRole;
};

export type ContextualAction = "resend" | "revoke" | "deactivate" | "reactivate";

export type EmailPreflightMatch =
  | { kind: "active_account"; account: AccountRecord }
  | { kind: "disabled_account"; account: AccountRecord }
  | { kind: "pending_account"; account: AccountRecord }
  | { kind: "pending_invitation"; invitation: InvitationRecord }
  | { kind: "expired_invitation"; invitation: InvitationRecord }
  | null;

export function normalizeAccessEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveInvitationStatus(item: Pick<InvitationRecord, "status" | "lifecycleStatus" | "accountEnabled">): LifecycleStatus {
  if (item.lifecycleStatus) return item.lifecycleStatus;
  switch (item.status) {
    case "revoked": return "revoked";
    case "expired": return "expired";
    case "redeemed": return item.accountEnabled === false ? "access_disabled" : "accepted_active";
    default: return "pending";
  }
}

export function resolveAccountStatus(item: Pick<AccountRecord, "enabled" | "canReactivate" | "accessStatus">): LifecycleStatus {
  if (item.accessStatus) return item.accessStatus;
  if (item.enabled) return "accepted_active";
  return item.canReactivate ? "access_disabled" : "pending";
}

export function lifecycleLabel(status: LifecycleStatus): string {
  switch (status) {
    case "pending": return "Invitation Pending";
    case "accepted_active": return "Accepted / Active";
    case "expired": return "Expired";
    case "revoked": return "Revoked";
    case "access_disabled": return "Access Disabled";
  }
}

export function lifecycleStatusClass(status: LifecycleStatus): string {
  switch (status) {
    case "pending": return "ff-access__status ff-access__status--pending";
    case "accepted_active": return "ff-access__status ff-access__status--active";
    case "expired": return "ff-access__status ff-access__status--expired";
    case "revoked": return "ff-access__status ff-access__status--revoked";
    case "access_disabled": return "ff-access__status ff-access__status--disabled";
  }
}

export function deliveryStatusLabel(deliveryStatus?: string): string {
  switch (deliveryStatus) {
    case "sent": return "Email sent";
    case "failed": return "Delivery failed";
    case "disabled": return "Delivery paused";
    case "pending": return "Queued";
    default: return "Not recorded";
  }
}

export function invitationContextualActions(item: InvitationRecord): ContextualAction[] {
  const status = resolveInvitationStatus(item);
  if (status === "pending" || status === "expired") return ["resend", "revoke"];
  if (status === "accepted_active") return item.accountId ? ["deactivate"] : [];
  if (status === "access_disabled") return item.accountId ? ["reactivate"] : [];
  return [];
}

export function accountContextualActions(item: AccountRecord): ContextualAction[] {
  if (item.enabled) return ["deactivate"];
  if (item.canReactivate) return ["reactivate"];
  return [];
}

export function matchEmailPreflight(rawEmail: string, accounts: AccountRecord[], invitations: InvitationRecord[]): EmailPreflightMatch {
  const normalized = normalizeAccessEmail(rawEmail);
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return null;

  const account = accounts.find((entry) => normalizeAccessEmail(entry.email) === normalized);
  if (account) {
    if (account.enabled) return { kind: "active_account", account };
    if (account.canReactivate) return { kind: "disabled_account", account };
    return { kind: "pending_account", account };
  }

  const pending = invitations.find(
    (entry) => normalizeAccessEmail(entry.email) === normalized && resolveInvitationStatus(entry) === "pending",
  );
  if (pending) return { kind: "pending_invitation", invitation: pending };

  const expired = invitations.find(
    (entry) => normalizeAccessEmail(entry.email) === normalized && resolveInvitationStatus(entry) === "expired",
  );
  if (expired) return { kind: "expired_invitation", invitation: expired };

  return null;
}
