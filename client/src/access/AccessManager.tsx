import { FormEvent, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { Building2, ChevronLeft, ChevronRight, MailPlus, RefreshCw, RotateCw, ShieldCheck, UserMinus, Users } from "lucide-react";
import "./AccessManager.css";

type AccessRole = "carrier" | "broker";
type Invitation = { id: number; email: string; role: AccessRole; companyId: number; companyName: string; expiresAt: string; status: string; deliveryStatus: string };
type Account = { id: number; email: string; displayName?: string; enabled: boolean; companyName: string; role: AccessRole };
type Company = { id: number; name: string };
type AccessActionError = { message: string; code?: string; conflictType?: string; invitationId?: number; canResend?: boolean };
type Props = { role?: AccessRole; companyId?: number; companyName?: string; appearance?: "default" | "carrier-profile" };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(response.status === 403 ? "You don't have permission to manage company access." : payload?.message || "The access request could not be completed.");
    Object.assign(error, {
      status: response.status,
      code: payload?.code,
      conflictType: payload?.conflictType,
      invitationId: payload?.invitationId,
      canResend: payload?.canResend,
    });
    throw error;
  }
  return payload as T;
}

function statusText(value?: string) {
  return String(value || "unknown").replace(/[_-]/g, " ");
}

function invitationStatusClass(status?: string) {
  switch (status) {
    case "pending": return "ff-access__status ff-access__status--pending";
    case "expired": return "ff-access__status ff-access__status--expired";
    case "redeemed": return "ff-access__status ff-access__status--active";
    case "revoked": return "ff-access__status ff-access__status--revoked";
    default: return "ff-access__status";
  }
}

export default function AccessManager(props: Props) {
  const auth = useAuth();
  const fixedRole = props.role;
  const fixedCompany = Number(props.companyId);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AccessRole>(fixedRole || "carrier");
  const [company, setCompany] = useState<Company | null>(fixedRole && Number.isFinite(fixedCompany) ? { id: fixedCompany, name: props.companyName || `Company ${fixedCompany}` } : null);
  const [email, setEmail] = useState("");
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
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

  const companyQuery = useMemo(() => companySearch.trim(), [companySearch]);

  const loadRows = async (nextInvitationPage = invitationPage, nextAccountPage = accountPage) => {
    if (!open || !allowed) return;
    if (fixedRole && !hasFixedCompany) {
      setLoadError("The company record is unavailable. Access cannot be changed.");
      return;
    }
    if (!fixedRole && !company) return;
    setLoading(true);
    setLoadError("");
    const activeRole = fixedRole || role;
    const companyParam = fixedRole ? `&companyId=${fixedCompany}` : `&companyId=${company!.id}`;
    try {
      const [inviteData, accountData] = await Promise.all([
        requestJson<{ items: Invitation[]; total: number }>(`/api/access/invitations?role=${activeRole}${companyParam}&page=${nextInvitationPage}`),
        requestJson<{ items: Account[]; total: number }>(`/api/access/accounts?role=${activeRole}${companyParam}&page=${nextAccountPage}`),
      ]);
      setInvitations(inviteData.items || []);
      setInvitationTotal(inviteData.total || 0);
      setAccounts(accountData.items || []);
      setAccountTotal(accountData.total || 0);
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
        .then((result) => { if (active) setCompanies(result.items || []); })
        .catch((cause: Error & { status?: number }) => {
          if (active) setLoadError(cause.status === 403 ? "You don't have permission to manage company access." : cause.message);
        })
        .finally(() => { if (active) setCompanyLoading(false); });
    }, companyQuery ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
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
    if (!company && !fixedRole) { setActionError({ message: "Choose a company before sending an invitation." }); return; }
    setBusy(true);
    setActionError(null);
    setNotice("");
    const selectedRole = fixedRole || role;
    const selectedCompany = fixedRole ? fixedCompany : company!.id;
    try {
      const result = await requestJson<{ invitation: Invitation; deliverySent: boolean; deliveryNotice?: string }>("/api/access/invitations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: selectedRole, companyId: selectedCompany, email: email.trim() }),
      });
      setEmail("");
      if (result.deliverySent) {
        setNotice("Invitation created and sent.");
      } else {
        setActionError({
          message: result.deliveryNotice || "Invitation saved, but email delivery failed. Check email configuration and click Resend.",
          invitationId: result.invitation?.id,
          canResend: Boolean(result.invitation?.id),
        });
      }
      await loadRows(1, 1);
    } catch (cause) {
      const err = cause as Error & { status?: number; code?: string; conflictType?: string; invitationId?: number; canResend?: boolean };
      setActionError({
        message: err.status === 403 ? "You don't have permission to invite users to this company." : err.message,
        code: err.code,
        conflictType: err.conflictType,
        invitationId: err.invitationId,
        canResend: err.canResend,
      });
    } finally { setBusy(false); }
  };

  const invitationAction = async (id: number, action: "resend" | "revoke") => {
    setBusy(true); setActionError(null); setNotice("");
    try {
      const result = await requestJson<{ deliverySent?: boolean; deliveryNotice?: string }>(`/api/access/invitations/${id}/${action}`, { method: "POST" });
      if (action === "revoke") {
        setNotice("Invitation revoked.");
      } else if (result.deliverySent) {
        setNotice("Invitation email sent again.");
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
    } finally { setBusy(false); }
  };

  const deactivate = async (account: Account) => {
    if (!window.confirm(`Deactivate access for ${account.email}? This does not change company financial settings.`)) return;
    setBusy(true); setActionError(null); setNotice("");
    try {
      await requestJson<{ success: true }>(`/api/access/accounts/${account.role}/${account.id}/deactivate`, { method: "POST" });
      setNotice(`Access deactivated for ${account.email}.`);
      await loadRows(invitationPage, accountPage);
    } catch (cause) {
      const err = cause as Error & { status?: number };
      setActionError({
        message: err.status === 403 ? "You don't have permission to deactivate this account." : err.message,
      });
    } finally { setBusy(false); }
  };

  if (!auth.permissionsLoaded || !allowed) return null;
  return <section className={`ff-access${props.appearance === "carrier-profile" ? " ff-access--carrier-profile" : ""}`}>
    <div className="ff-access__heading">
      <div className="ff-access__heading-icon"><Users size={17} /></div>
      <div className="ff-access__heading-copy"><p className="ff-access__kicker">COMPANY ACCESS</p><h2>Customer invitations</h2><p>Invite authorized company representatives without changing financial controls.</p></div>
      <button type="button" className="ff-access__toggle" aria-expanded={open} onClick={begin}><MailPlus size={15} />{open ? "Close access" : "Invite user"}</button>
    </div>
    {open && <div className="ff-access__body">
      {!fixedRole && <div className="ff-access__picker-row">
        <label className="ff-access__select-field"><span>Account type</span><select value={role} onChange={(event) => { setRole(event.target.value as AccessRole); setCompany(null); setCompanies([]); setLoaded(false); setActionError(null); setInvitationPage(1); setAccountPage(1); }}><option value="carrier">Carrier</option><option value="broker">Broker</option></select></label>
        <div className="ff-access__company-picker"><label className="ff-access__select-field"><span>Search company</span><input value={companySearch} onChange={(event) => { setCompanySearch(event.target.value); setCompany(null); setLoaded(false); setActionError(null); }} placeholder="Type a company name" /></label>
          {companyLoading && <span className="ff-access__picker-hint">Finding companies…</span>}
          {!companyLoading && companySearch && companies.length > 0 && !company && <div className="ff-access__company-results">{companies.slice(0, 15).map((item) => <button type="button" key={item.id} onClick={() => { setCompany(item); setCompanySearch(item.name); setLoaded(false); setActionError(null); }}>{item.name}</button>)}</div>}
          {!companyLoading && companySearch && !companies.length && <span className="ff-access__picker-hint">No matching companies found.</span>}
          {company && <span className="ff-access__selected-company"><Building2 size={13} />Bound to {company.name}</span>}
        </div>
      </div>}
      {fixedRole && <div className="ff-access__bound"><Building2 size={14} /><span>Company-bound invitation</span><strong>{props.companyName || `Company ${fixedCompany}`}</strong><small>{fixedRole === "carrier" ? "Carrier" : "Broker"} representatives</small></div>}
      {(!fixedRole && !company) ? <div className="ff-access__empty">Choose a company to view customer access and invitations.</div> : <>
        <form className="ff-access__invite-form" onSubmit={sendInvitation}>
          <label><span>Work email</span><input type="email" autoComplete="off" required maxLength={254} value={email} onChange={(event) => { setEmail(event.target.value); if (actionError) setActionError(null); }} placeholder="representative@company.com" /></label>
          <button type="submit" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}><MailPlus size={14} />Send invitation</button>
        </form>
        {actionError && <div className="ff-access__feedback ff-access__feedback--error" role="alert">
          <span>{actionError.message}</span>
          <span className="ff-access__feedback-actions">
            {actionError.canResend && actionError.invitationId ? (
              <button type="button" disabled={busy} onClick={() => void invitationAction(actionError.invitationId!, "resend")}>Resend invitation</button>
            ) : null}
            <button type="button" onClick={() => setActionError(null)}>Dismiss</button>
          </span>
        </div>}
        {loadError && <div className="ff-access__feedback ff-access__feedback--error" role="alert">
          <span>{loadError}</span>
          <span className="ff-access__feedback-actions">
            <button type="button" onClick={() => void loadRows(1, 1)}>Reload list</button>
          </span>
        </div>}
        {notice && <p className="ff-access__feedback ff-access__feedback--success" role="status">{notice}</p>}
        {loading && !loaded ? <div className="ff-access__skeleton" aria-label="Loading access records"><i /><i /><i /></div> : <>
          <div className="ff-access__section-head"><div><h3>Invitations</h3><span>{invitationTotal} total</span></div><button type="button" onClick={() => void loadRows()} disabled={loading} aria-label="Refresh invitations"><RefreshCw size={14} className={loading ? "ff-access__refreshing" : ""} />Refresh</button></div>
          {invitations.length ? <div className="ff-access__table-wrap"><table><thead><tr><th>Email</th><th>Status</th><th>Delivery</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{invitations.map((item) => <tr key={item.id}><td>{item.email}</td><td><span className={invitationStatusClass(item.status)}>{statusText(item.status)}</span></td><td>{statusText(item.deliveryStatus)}</td><td>{item.expiresAt ? new Date(item.expiresAt).toLocaleDateString() : "—"}</td><td className="ff-access__actions"><button disabled={busy || !["pending", "expired"].includes(item.status)} type="button" onClick={() => void invitationAction(item.id, "resend")} title="Resend invitation"><RotateCw size={14} />Resend</button><button disabled={busy || !["pending", "expired"].includes(item.status)} type="button" onClick={() => void invitationAction(item.id, "revoke")}>Revoke</button></td></tr>)}</tbody></table></div> : <div className="ff-access__empty ff-access__empty--compact">No invitations on this page.</div>}
          <Pager page={invitationPage} total={invitationTotal} onPage={(page) => void loadRows(page, accountPage)} />
          <div className="ff-access__section-head ff-access__accounts-head"><div><h3>Company accounts</h3><span>{accountTotal} total</span></div></div>
          {accounts.length ? <div className="ff-access__table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Status</th><th>Action</th></tr></thead><tbody>{accounts.map((item) => <tr key={`${item.role}-${item.id}`}><td>{item.displayName || "Representative"}</td><td>{item.email}</td><td>{statusText(item.role)}</td><td><span className={item.enabled ? "ff-access__status ff-access__status--active" : "ff-access__status"}>{item.enabled ? "Enabled" : "Disabled"}</span></td><td>{item.enabled ? <button className="ff-access__deactivate" type="button" disabled={busy} onClick={() => void deactivate(item)}><UserMinus size={14} />Deactivate</button> : "—"}</td></tr>)}</tbody></table></div> : <div className="ff-access__empty ff-access__empty--compact">No customer accounts are linked to this company yet.</div>}
          <Pager page={accountPage} total={accountTotal} onPage={(page) => void loadRows(invitationPage, page)} />
        </>}
      </>}
      <div className="ff-access__footnote"><ShieldCheck size={13} />Access changes apply to account sign-in only; financial controls remain unchanged.</div>
    </div>}
  </section>;
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / 15));
  return <div className="ff-access__pager"><span>Page {page} of {pages}</span><div><button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={15} /></button><button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={15} /></button></div></div>;
}
