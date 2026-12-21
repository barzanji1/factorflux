import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveInvitationStatus,
  resolveAccountStatus,
  lifecycleLabel,
  deliveryStatusLabel,
  invitationContextualActions,
  accountContextualActions,
  matchEmailPreflight,
  type InvitationRecord,
  type AccountRecord,
} from "./invitationStatus";

const baseInvite = (overrides: Partial<InvitationRecord> = {}): InvitationRecord => ({
  id: 10,
  email: "rep@company.test",
  role: "carrier",
  companyId: 1,
  companyName: "Acme Carrier",
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  status: "pending",
  deliveryStatus: "sent",
  ...overrides,
});

const baseAccount = (overrides: Partial<AccountRecord> = {}): AccountRecord => ({
  id: 42,
  email: "rep@company.test",
  displayName: "Jordan Rep",
  enabled: true,
  canReactivate: false,
  companyName: "Acme Carrier",
  role: "carrier",
  ...overrides,
});

test("maps authoritative invitation states to business-friendly labels and actions", () => {
  assert.equal(lifecycleLabel(resolveInvitationStatus(baseInvite({ status: "pending" }))), "Invitation Pending");
  assert.equal(lifecycleLabel(resolveInvitationStatus(baseInvite({ status: "redeemed", accountEnabled: true }))), "Accepted / Active");
  assert.equal(lifecycleLabel(resolveInvitationStatus(baseInvite({ status: "redeemed", accountEnabled: false }))), "Access Disabled");
  assert.equal(lifecycleLabel(resolveInvitationStatus(baseInvite({ status: "expired" }))), "Expired");
  assert.equal(lifecycleLabel(resolveInvitationStatus(baseInvite({ status: "revoked" }))), "Revoked");

  assert.equal(deliveryStatusLabel("sent"), "Email sent");
  assert.equal(deliveryStatusLabel("failed"), "Delivery failed");
  assert.equal(deliveryStatusLabel("disabled"), "Delivery paused");

  assert.deepEqual(invitationContextualActions(baseInvite({ status: "pending" })), ["resend", "revoke"]);
  assert.deepEqual(invitationContextualActions(baseInvite({ status: "expired" })), ["resend", "revoke"]);
  assert.deepEqual(invitationContextualActions(baseInvite({ status: "redeemed", accountEnabled: true, accountId: 42 })), ["deactivate"]);
  assert.deepEqual(invitationContextualActions(baseInvite({ status: "redeemed", accountEnabled: false, accountId: 42 })), ["reactivate"]);
  assert.deepEqual(invitationContextualActions(baseInvite({ status: "revoked" })), []);
});

test("maps account access states and contextual actions accurately", () => {
  assert.equal(lifecycleLabel(resolveAccountStatus(baseAccount({ enabled: true }))), "Accepted / Active");
  assert.deepEqual(accountContextualActions(baseAccount({ enabled: true })), ["deactivate"]);

  assert.equal(lifecycleLabel(resolveAccountStatus(baseAccount({ enabled: false, canReactivate: true }))), "Access Disabled");
  assert.deepEqual(accountContextualActions(baseAccount({ enabled: false, canReactivate: true })), ["reactivate"]);

  assert.equal(lifecycleLabel(resolveAccountStatus(baseAccount({ enabled: false, canReactivate: false }))), "Invitation Pending");
  assert.deepEqual(accountContextualActions(baseAccount({ enabled: false, canReactivate: false })), []);
});

test("detects normalized duplicate emails before staff submit a new invitation", () => {
  const pending = baseInvite({ id: 5, email: "Pending@Company.test", status: "pending" });
  const expired = baseInvite({ id: 6, email: "old@company.test", status: "expired" });
  const active = baseAccount({ id: 11, email: "Active@Company.test", enabled: true });
  const disabled = baseAccount({ id: 12, email: "Disabled@Company.test", enabled: false, canReactivate: true });

  assert.equal(matchEmailPreflight("  PENDING@company.test ", [active, disabled], [pending, expired])?.kind, "pending_invitation");
  assert.equal(matchEmailPreflight("old@company.test", [active, disabled], [pending, expired])?.kind, "expired_invitation");
  assert.equal(matchEmailPreflight("active@company.test", [active, disabled], [pending, expired])?.kind, "active_account");
  assert.equal(matchEmailPreflight("disabled@company.test", [active, disabled], [pending, expired])?.kind, "disabled_account");
  assert.equal(matchEmailPreflight("fresh@company.test", [active, disabled], [pending, expired]), null);
});
