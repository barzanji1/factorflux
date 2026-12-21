import { FormEvent, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  MailPlus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Truck,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import {
  accountContextualActions,
  deliveryStatusLabel,
  invitationContextualActions,
  lifecycleLabel,
  lifecycleStatusClass,
  matchEmailPreflight,
  resolveAccountStatus,
  resolveInvitationStatus,
  type AccessRole,
  type AccountRecord,
  type InvitationRecord,
} from "./invitationStatus";
import "./AccessManager.css";

type Company = { id: number; name: string };
type InvitationSummary = { pending: number; active: number; disabled: number; expired: number; revoked: number };
type AccountSummary = { active: number; disabled: number };
type AccessActionError = {
  message: string;
  code?: string;
  conflictType?: string;
  invitationId?: number;
  canResend?: boolean;
  accountId?: number;
  canReactivate?: boolean;
};
type Props = { role?: AccessRole; companyId?: number; companyName?: string; appearance?: "default" | "carrier-profile" };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      response.status === 403
        ? "You don't have permission to manage company access."
        : payload?.message || "The access request could not be completed.",
    );
    Object.assign(error, {
      status: response.status,
      code: payload?.code,
      conflictType: payload?.conflictType,
      invitationId: payload?.invitationId,
      canResend: payload?.canResend,
      accountId: payload?.accountId,
      canReactivate: payload?.canReactivate,
    });
    throw error;
  }
  return payload as T;
}

function formatShortDate(value?: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString();
}

function invitationAcceptanceCopy(item: InvitationRecord) {
  const status = resolveInvitationStatus(item);
  if (item.redeemedAt) {
    return status === "access_disabled"
      ? `Accepted ${formatShortDate(item.redeemedAt)} · Access disabled`
      : `Accepted ${formatShortDate(item.redeemedAt)}`;
  }
  if (item.revokedAt) return `Revoked ${formatShortDate(item.revokedAt)}`;
  if (status === "expired") return `Not accepted · Expired ${formatShortDate(item.expiresAt)}`;
  return `Not accepted · Expires ${formatShortDate(item.expiresAt)}`;
}

function RoleBadge({ role }: { role: AccessRole }) {
  return (
    <span className={`ff-access__role-badge ff-access__role-badge--${role}`}>
      {role === "carrier" ? <Truck size={11} aria-hidden="true" /> : <Building2 size={11} aria-hidden="true" />}
      {role === "carrier" ? "Carrier" : "Broker"}
    </span>
  );
}

export default function AccessManager(props: Props) {
  const auth = useAuth();
  const fixedRole = props.role;
  const fixedCompany = Number(props.companyId);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AccessRole>(fixedRole || "carrier");
  const [company, setCompany] = useState<Company | null>(
    fixedRole && Number.isFinite(fixedCompany) ? { id: fixedCompany, name: props.companyName || `Company ${fixedCompany}` } : null,
  );
  const [email, setEmail] = useState("");
  const [invitations, setInvitations] = useState<InvitationRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [invitationSummary, setInvitationSummary] = useState<InvitationSummary>({ pending: 0, active: 0, disabled: 0, expired: 0, revoked: 0 });
  const [accountSummary, setAccountSummary] = useState<AccountSummary>({ active: 0, disabled: 0 });
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companySearch, setCompanySearch] = useState("");
  const [companyLoading, setCompanyLoading] = useState(false);
  const [invitationPage, setInvitationPage] = useState(1);
  const [accountPage, setAccountPage] = useState(1);
  const [invitationTotal, setInvitationTotal] = useState(0);
  const [accountTotal, setAccountTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState<AccessActionError | null>(null);
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);

  const permission = fixedRole === "carrier" ? "carriers" : fixedRole === "broker" ? "brokers" : "admin";
  const allowed = auth.permissionsLoaded && auth.hasPermission(permission);
  const hasFixedCompany = !!fixedRole && Number.isFinite(fixedCompany) && fixedCompany > 0;
  const activeRole: AccessRole = fixedRole || role;

  const companyQuery = useMemo(() => companySearch.trim(), [companySearch]);
  const emailPreflight = useMemo(() => matchEmailPreflight(email, accounts, invitations), [email, accounts, invitations]);
  const blocksDirectInvite =
    emailPreflight?.kind === "pending_invitation" ||
    emailPreflight?.kind === "active_account" ||
    emailPreflight?.kind === "disabled_account" ||
    emailPreflight?.kind === "pending_account";

  const loadRows = async (nextInvitationPage = invitationPage, nextAccountPage = accountPage) => {
    if (!open || !allowed) return;
    if (fixedRole && !hasFixedCompany) {
      setLoadError("The company record is unavailable. Access cannot be changed.");
      return;
    }
    if (!fixedRole && !company) return;
    setLoading(true);
    setLoadError("");
    const companyParam = fixedRole ? `&companyId=${fixedCompany}` : `&companyId=${company!.id}`;
    try {
      const [inviteData, accountData] = await Promise.all([
        requestJson<{ items: InvitationRecord[]; total: number; summary?: InvitationSummary }>(
          `/api/access/invitations?role=${activeRole}${companyParam}&page=${nextInvitationPage}`,
        ),
        requestJson<{ items: AccountRecord[]; total: number; summary?: AccountSummary }>(
          `/api/access/accounts?role=${activeRole}${companyParam}&page=${nextAccountPage}`,
        ),
      ]);
      const nextInvites = inviteData.items || [];
      const nextAccounts = accountData.items || [];
      setInvitations(nextInvites);
      setInvitationTotal(inviteData.total || 0);
      setInvitationSummary(
        inviteData.summary || {
          pending: nextInvites.filter((i) => resolveInvitationStatus(i) === "pending").length,
          active: nextInvites.filter((i) => resolveInvitationStatus(i) === "accepted_active").length,
          disabled: nextInvites.filter((i) => resolveInvitationStatus(i) === "access_disabled").length,
          expired: nextInvites.filter((i) => resolveInvitationStatus(i) === "expired").length,
          revoked: nextInvites.filter((i) => resolveInvitationStatus(i) === "revoked").length,
        },
      );
      setAccounts(nextAccounts);
      setAccountTotal(accountData.total || 0);
      setAccountSummary(
        accountData.summary || {
          active: nextAccounts.filter((a) => a.enabled).length,
          disabled: nextAccounts.filter((a) => !a.enabled && a.canReactivate).length,
        },
      );
      setInvitationPage(nextInvitationPage);
      setAccountPage(nextAccountPage);
      setLoaded(true);
    } catch (cause) {
      const status = (cause as Error & { status?: number }).status;
      setLoadError(status === 403 ? "You don't have permission to manage company access." : (cause as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || fixedRole || !allowed) return;
    let active = true;
    setCompanyLoading(true);
    const timer = window.setTimeout(() => {
      requestJson<{ items: Company[] }>(`/api/access/companies?role=${role}&search=${encodeURIComponent(companyQuery)}&page=1`)
        .then((result) => {
          if (active) setCompanies(result.items || []);
        })
        .catch((cause: Error & { status?: number }) => {
          if (active) setLoadError(cause.status === 403 ? "You don't have permission to manage company access." : cause.message);
        })
        .finally(() => {
          if (active) setCompanyLoading(false);
        });
    }, companyQuery ? 250 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, fixedRole, allowed, role, companyQuery]);

  useEffect(() => {
    if (open && allowed && (fixedRole ? hasFixedCompany : !!company)) void loadRows(1, 1);
    // Explicitly load on open and company/role selection; mutations call loadRows directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, allowed, role, company?.id, fixedRole, fixedCompany]);

  const begin = () => {
    setLoadError("");
    setActionError(null);
    setNotice("");
    setOpen((value) => !value);
    if (!open) setLoaded(false);
  };

  const sendInvitation = async (event: FormEvent) => {
    event.preventDefault();
    if (blocksDirectInvite) return;
    if (!company && !fixedRole) {
      setActionError({ message: "Choose a company before sending an invitation." });
      return;
    }
    setBusy(true);
    setActionError(null);
    setNotice("");
    const selectedCompany = fixedRole ? fixedCompany : company!.id;
    try {
      const result = await requestJson<{ invitation: InvitationRecord; deliverySent: boolean; deliveryNotice?: string }>("/api/access/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: activeRole, companyId: selectedCompany, email: email.trim() }),
      });
      setEmail("");
      if (result.deliverySent) {
        setNotice("Invitation created and sent. Status is Invitation Pending until the representative accepts and activates their account.");
      } else {
        setActionError({
          message: result.deliveryNotice || "Invitation saved, but email delivery failed. Check email configuration and click Resend.",
          invitationId: result.invitation?.id,
          canResend: Boolean(result.invitation?.id),
        });
      }
      await loadRows(1, 1);
    } catch (cause) {
      const err = cause as Error & {
        status?: number;
        code?: string;
        conflictType?: string;
        invitationId?: number;
        canResend?: boolean;
        accountId?: number;
        canReactivate?: boolean;
      };
      setActionError({
        message: err.status === 403 ? "You don't have permission to invite users to this company." : err.message,
        code: err.code,
        conflictType: err.conflictType,
        invitationId: err.invitationId,
        canResend: err.canResend,
        accountId: err.accountId,
        canReactivate: err.canReactivate,
      });
    } finally {
      setBusy(false);
    }
  };

  const invitationAction = async (id: number, action: "resend" | "revoke", targetEmail?: string) => {
    if (action === "revoke" && !window.confirm(`Revoke the invitation for ${targetEmail || "this representative"}? The existing link will stop working immediately.`)) {
      return;
    }
    setBusy(true);
    setActionError(null);
    setNotice("");
    try {
      const result = await requestJson<{ deliverySent?: boolean; deliveryNotice?: string }>(`/api/access/invitations/${id}/${action}`, { method: "POST" });
      if (action === "revoke") {
        setNotice("Invitation revoked.");
      } else if (result.deliverySent) {
        setEmail("");
        setNotice("Invitation email sent again with a fresh 48-hour link.");
      } else {
        setActionError({
          message: result.deliveryNotice || "Invitation is still active, but email delivery failed. Check email configuration and retry.",
          invitationId: id,
          canResend: true,
        });
      }
      await loadRows(invitationPage, accountPage);
    } catch (cause) {
      const err = cause as Error & { status?: number; code?: string; conflictType?: string };
      setActionError({
        message: err.status === 403 ? "You don't have permission to manage this invitation." : err.message,
        code: err.code,
        conflictType: err.conflictType,
      });
    } finally {
      setBusy(false);
    }
  };

  const changeAccountAccess = async (target: { role: AccessRole; id: number; email: string }, action: "deactivate" | "reactivate") => {
    const prompt =
      action === "deactivate"
        ? `Deactivate access for ${target.email}? Their active sessions will end immediately. Company financial settings will not change.`
        : `Reactivate portal access for ${target.email}? They will be able to sign in again using their existing credentials.`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setActionError(null);
    setNotice("");
    try {
      await requestJson<{ success: true }>(`/api/access/accounts/${target.role}/${target.id}/${action}`, { method: "POST" });
      setEmail("");
      setNotice(action === "deactivate" ? `Access disabled for ${target.email}.` : `Access reactivated for ${target.email}.`);
      await loadRows(invitationPage, accountPage);
    } catch (cause) {
      const err = cause as Error & { status?: number };
      setActionError({
        message:
          err.status === 403
            ? `You don't have permission to ${action} this account.`
            : err.message,
      });
    } finally {
      setBusy(false);
    }
  };

  if (!auth.permissionsLoaded || !allowed) return null;
  return (
    <section className={`ff-access${props.appearance === "carrier-profile" ? " ff-access--carrier-profile" : ""}`}>
      <div className="ff-access__heading">
        <div className="ff-access__heading-icon">
          <Users size={17} />
        </div>
        <div className="ff-access__heading-copy">
          <p className="ff-access__kicker">COMPANY ACCESS</p>
          <h2>Customer invitations</h2>
          <p>Review active representatives, send invitations, and manage portal access without changing financial controls.</p>
        </div>
        <button type="button" className="ff-access__toggle" aria-expanded={open} onClick={begin}>
          <MailPlus size={15} />
          {open ? "Close access" : "Manage access"}
        </button>
      </div>
      {open && (
        <div className="ff-access__body">
          {!fixedRole && (
            <div className="ff-access__picker-row">
              <label className="ff-access__select-field">
                <span>Account type</span>
                <select
                  value={role}
                  onChange={(event) => {
                    setRole(event.target.value as AccessRole);
                    setCompany(null);
                    setCompanies([]);
                    setLoaded(false);
                    setActionError(null);
                    setInvitationPage(1);
                    setAccountPage(1);
                  }}
                >
                  <option value="carrier">Carrier</option>
                  <option value="broker">Broker</option>
                </select>
              </label>
              <div className="ff-access__company-picker">
                <label className="ff-access__select-field">
                  <span>Search company</span>
                  <input
                    value={companySearch}
                    onChange={(event) => {
                      setCompanySearch(event.target.value);
                      setCompany(null);
                      setLoaded(false);
                      setActionError(null);
                    }}
                    placeholder="Type a company name"
                  />
                </label>
                {companyLoading && <span className="ff-access__picker-hint">Finding companies…</span>}
                {!companyLoading && companySearch && companies.length > 0 && !company && (
                  <div className="ff-access__company-results">
                    {companies.slice(0, 15).map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        onClick={() => {
                          setCompany(item);
                          setCompanySearch(item.name);
                          setLoaded(false);
                          setActionError(null);
                        }}
                      >
                        {item.name}
                      </button>
                    ))}
                  </div>
                )}
                {!companyLoading && companySearch && !companies.length && <span className="ff-access__picker-hint">No matching companies found.</span>}
                {company && (
                  <span className="ff-access__selected-company">
                    <Building2 size={13} />
                    <strong>{company.name}</strong>
                    <RoleBadge role={role} />
                  </span>
                )}
              </div>
            </div>
          )}

          {fixedRole && (
            <div className="ff-access__bound">
              <Building2 size={14} />
              <strong>{props.companyName || `Company ${fixedCompany}`}</strong>
              <RoleBadge role={fixedRole} />
              <small>Company-bound portal access</small>
            </div>
          )}

          {!fixedRole && !company ? (
            <div className="ff-access__empty">Choose a company to view customer access and invitations.</div>
          ) : (
            <>
              {loaded && (
                <div className="ff-access__summary" aria-label="Representative access summary">
                  <div className="ff-access__summary-pills">
                    <span className="ff-access__summary-chip ff-access__summary-chip--active">
                      {accountSummary.active} Accepted / Active
                    </span>
                    <span className="ff-access__summary-chip ff-access__summary-chip--pending">
                      {invitationSummary.pending} Invitation Pending
                    </span>
                    {accountSummary.disabled > 0 && (
                      <span className="ff-access__summary-chip ff-access__summary-chip--disabled">
                        {accountSummary.disabled} Access Disabled
                      </span>
                    )}
                  </div>
                  <button type="button" className="ff-access__refresh-btn" onClick={() => void loadRows()} disabled={loading} aria-label="Refresh access status">
                    <RefreshCw size={13} className={loading ? "ff-access__refreshing" : ""} />
                    Refresh
                  </button>
                </div>
              )}

              {loadError && (
                <div className="ff-access__feedback ff-access__feedback--error" role="alert">
                  <span>{loadError}</span>
                  <span className="ff-access__feedback-actions">
                    <button type="button" onClick={() => void loadRows(1, 1)}>
                      Reload list
                    </button>
                  </span>
                </div>
              )}

              {loading && !loaded ? (
                <div className="ff-access__skeleton" aria-label="Loading access records">
                  <i />
                  <i />
                  <i />
                </div>
              ) : (
                <>
                  <div className="ff-access__section-head">
                    <div>
                      <h3>Existing representatives</h3>
                      <span>{accountTotal} linked {accountTotal === 1 ? "account" : "accounts"}</span>
                    </div>
                  </div>
                  {accounts.length ? (
                    <div className="ff-access__table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Representative</th>
                            <th>Email</th>
                            <th>Portal</th>
                            <th>Access status</th>
                            <th>Activated</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {accounts.map((item) => {
                            const status = resolveAccountStatus(item);
                            const actions = accountContextualActions(item);
                            return (
                              <tr key={`${item.role}-${item.id}`}>
                                <td>{item.displayName || "Representative"}</td>
                                <td>{item.email}</td>
                                <td>
                                  <RoleBadge role={item.role} />
                                </td>
                                <td>
                                  <span className={lifecycleStatusClass(status)}>{lifecycleLabel(status)}</span>
                                </td>
                                <td>{formatShortDate(item.activatedAt)}</td>
                                <td className="ff-access__actions">
                                  {actions.includes("deactivate") && (
                                    <button
                                      className="ff-access__deactivate"
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void changeAccountAccess(item, "deactivate")}
                                    >
                                      <UserMinus size={13} />
                                      Deactivate
                                    </button>
                                  )}
                                  {actions.includes("reactivate") && (
                                    <button
                                      className="ff-access__reactivate"
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void changeAccountAccess(item, "reactivate")}
                                    >
                                      <UserCheck size={13} />
                                      Reactivate
                                    </button>
                                  )}
                                  {!actions.length && "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="ff-access__empty ff-access__empty--compact">
                      No activated representatives are linked to this company yet.
                    </div>
                  )}
                  <Pager page={accountPage} total={accountTotal} onPage={(page) => void loadRows(invitationPage, page)} />

                  <form className="ff-access__invite-form" onSubmit={sendInvitation}>
                    <label>
                      <span>Invite new representative (work email)</span>
                      <input
                        type="email"
                        autoComplete="off"
                        required
                        maxLength={254}
                        value={email}
                        onChange={(event) => {
                          setEmail(event.target.value);
                          if (actionError) setActionError(null);
                        }}
                        placeholder="representative@company.com"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy || blocksDirectInvite || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
                    >
                      <MailPlus size={14} />
                      Send invitation
                    </button>
                  </form>

                  {emailPreflight && (
                    <div className="ff-access__feedback ff-access__feedback--info" role="status">
                      <span>
                        {emailPreflight.kind === "pending_invitation" &&
                          `An invitation is already pending for ${emailPreflight.invitation.email}. Use Resend to send a fresh 48-hour link instead of creating a duplicate.`}
                        {emailPreflight.kind === "expired_invitation" &&
                          `An expired invitation already exists for ${emailPreflight.invitation.email}. Click Resend to renew it with a fresh 48-hour link.`}
                        {emailPreflight.kind === "active_account" &&
                          `${emailPreflight.account.email} already has Accepted / Active access for this company.`}
                        {emailPreflight.kind === "disabled_account" &&
                          `${emailPreflight.account.email} currently has Access Disabled for this company. Reactivate their account instead of sending a new invitation.`}
                        {emailPreflight.kind === "pending_account" &&
                          `A pending registration already exists for ${emailPreflight.account.email}.`}
                      </span>
                      <span className="ff-access__feedback-actions">
                        {(emailPreflight.kind === "pending_invitation" || emailPreflight.kind === "expired_invitation") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void invitationAction(emailPreflight.invitation.id, "resend", emailPreflight.invitation.email)}
                          >
                            Resend invitation
                          </button>
                        )}
                        {emailPreflight.kind === "disabled_account" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeAccountAccess(emailPreflight.account, "reactivate")}
                          >
                            Reactivate access
                          </button>
                        )}
                      </span>
                    </div>
                  )}

                  {actionError && (
                    <div className="ff-access__feedback ff-access__feedback--error" role="alert">
                      <span>{actionError.message}</span>
                      <span className="ff-access__feedback-actions">
                        {actionError.canResend && actionError.invitationId ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void invitationAction(actionError.invitationId!, "resend")}
                          >
                            Resend invitation
                          </button>
                        ) : null}
                        {actionError.canReactivate && actionError.accountId ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void changeAccountAccess({ role: activeRole, id: actionError.accountId!, email: email.trim() || "this account" }, "reactivate")
                            }
                          >
                            Reactivate access
                          </button>
                        ) : null}
                        <button type="button" onClick={() => setActionError(null)}>
                          Dismiss
                        </button>
                      </span>
                    </div>
                  )}

                  {notice && (
                    <p className="ff-access__feedback ff-access__feedback--success" role="status">
                      {notice}
                    </p>
                  )}

                  <div className="ff-access__section-head ff-access__accounts-head">
                    <div>
                      <h3>Invitation history</h3>
                      <span>{invitationTotal} total</span>
                    </div>
                  </div>
                  {invitations.length ? (
                    <div className="ff-access__table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Email</th>
                            <th>Status</th>
                            <th>Email delivery</th>
                            <th>Acceptance / Expiration</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {invitations.map((item) => {
                            const status = resolveInvitationStatus(item);
                            const actions = invitationContextualActions(item);
                            return (
                              <tr key={item.id}>
                                <td>{item.email}</td>
                                <td>
                                  <span className={lifecycleStatusClass(status)}>{lifecycleLabel(status)}</span>
                                </td>
                                <td>{deliveryStatusLabel(item.deliveryStatus)}</td>
                                <td>{invitationAcceptanceCopy(item)}</td>
                                <td className="ff-access__actions">
                                  {actions.includes("resend") && (
                                    <button
                                      disabled={busy}
                                      type="button"
                                      onClick={() => void invitationAction(item.id, "resend", item.email)}
                                      title="Send a fresh 48-hour invitation email"
                                    >
                                      <RotateCw size={13} />
                                      Resend
                                    </button>
                                  )}
                                  {actions.includes("revoke") && (
                                    <button
                                      className="ff-access__danger-btn"
                                      disabled={busy}
                                      type="button"
                                      onClick={() => void invitationAction(item.id, "revoke", item.email)}
                                    >
                                      Revoke
                                    </button>
                                  )}
                                  {actions.includes("deactivate") && item.accountId && (
                                    <button
                                      className="ff-access__deactivate"
                                      disabled={busy}
                                      type="button"
                                      onClick={() =>
                                        void changeAccountAccess({ role: item.role, id: item.accountId!, email: item.email }, "deactivate")
                                      }
                                    >
                                      <UserMinus size={13} />
                                      Deactivate
                                    </button>
                                  )}
                                  {actions.includes("reactivate") && item.accountId && (
                                    <button
                                      className="ff-access__reactivate"
                                      disabled={busy}
                                      type="button"
                                      onClick={() =>
                                        void changeAccountAccess({ role: item.role, id: item.accountId!, email: item.email }, "reactivate")
                                      }
                                    >
                                      <UserCheck size={13} />
                                      Reactivate
                                    </button>
                                  )}
                                  {!actions.length && "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="ff-access__empty ff-access__empty--compact">No invitations have been sent for this company yet.</div>
                  )}
                  <Pager page={invitationPage} total={invitationTotal} onPage={(page) => void loadRows(page, accountPage)} />
                </>
              )}
            </>
          )}
          <div className="ff-access__footnote">
            <ShieldCheck size={13} />
            Access changes apply to account sign-in only; financial controls remain unchanged.
          </div>
        </div>
      )}
    </section>
  );
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / 15));
  return (
    <div className="ff-access__pager">
      <span>
        Page {page} of {pages}
      </span>
      <div>
        <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={15} />
        </button>
        <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
