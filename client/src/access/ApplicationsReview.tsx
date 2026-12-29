import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronLeft, ChevronRight, Truck } from "lucide-react";
import { CARRIER_LOAD_TYPE_LABELS } from "@shared/carrier-load";
import "./AccessManager.css";

type Role = "carrier" | "broker";
type Application = {
  id: number; role: Role; status: "pending" | "approved" | "declined"; companyName: string; contactName: string; email: string; phone: string;
  mcNumber: string; dotNumber: string; address: string; city: string; state: string; zipCode: string; fleetSize: number | null;
  website: string | null; comments: string | null; requestedLoadType: "otr_load" | "dump_truck_ticket" | null; createdAt: string; reviewedAt: string | null; reviewedBy: string | null;
  reviewNote: string | null; companyId: number | null; deliveryStatus: string | null; activatedAt: string | null;
};
const requestedLabel = (item: Application) => item.requestedLoadType ? CARRIER_LOAD_TYPE_LABELS[item.requestedLoadType] : "Not specified";
type Company = { id: number; name: string; matchedOn?: string[] };
type Detail = { application: Application; warnings: string[]; matches: Company[] };

async function json<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { credentials: "include" }
    : { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || "The request could not be completed.");
  return result as T;
}
const day = (value: string | null) => value ? new Date(value).toLocaleDateString() : "—";
const RoleBadge = ({ role }: { role: Role }) => <span className={`ff-access__role-badge ff-access__role-badge--${role}`}>
  {role === "carrier" ? <Truck size={11} /> : <Building2 size={11} />}{role === "carrier" ? "Carrier" : "Broker"}</span>;
const progress = (item: Application) => item.status !== "approved" ? item.status
  : item.activatedAt ? "Approved · account activated"
  : item.deliveryStatus === "sent" ? "Approved · invitation sent" : "Approved · invitation not delivered";

function Review({ id, onDone }: { id: number; onDone: () => void }) {
  const client = useQueryClient();
  // The picked company stays on screen even after the search text changes.
  const [choice, setChoice] = useState<Company | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [verified, setVerified] = useState(false);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const [assigned, setAssigned] = useState<string | null>(null);
  const detail = useQuery<Detail>({ queryKey: ["/api/access/applications", id], queryFn: () => json(`/api/access/applications/${id}`), staleTime: 0 });
  const role = detail.data?.application.role;
  const companies = useQuery<{ items: Company[] }>({
    queryKey: ["/api/access/companies", role, search], enabled: !!role && search.trim().length > 1,
    queryFn: () => json(`/api/access/companies?role=${role}&search=${encodeURIComponent(search.trim())}&page=1`),
  });
  // The applicant's request is the starting point; the reviewer's choice is what gets saved.
  const loadType = assigned ?? detail.data?.application.requestedLoadType ?? "";
  const decide = useMutation({
    mutationFn: (action: "approve" | "decline") => json<{ deliverySent?: boolean; deliveryNotice?: string }>(`/api/access/applications/${id}/${action}`,
      action === "decline" ? { note } : { verified, note, ...(role === "carrier" ? { loadType } : {}), ...(choice === "new" ? { createCompany: true } : { companyId: choice?.id }) }),
    onSuccess: (result, action) => {
      setNotice(action === "decline" ? "Application declined."
        : result.deliverySent ? "Approved. The invitation was emailed."
        : `Approved. ${result.deliveryNotice || "The invitation email was not delivered."} Resend it from the company profile.`);
      void client.invalidateQueries({ queryKey: ["/api/access/applications"] });
    },
  });
  if (detail.isError) return <p className="ff-access__feedback ff-access__feedback--error" role="alert">{(detail.error as Error).message}</p>;
  if (!detail.data) return <p className="ff-access__empty">Loading application…</p>;
  const { application: a, warnings, matches } = detail.data;
  const options = [...matches, ...(companies.data?.items ?? []).filter(item => !matches.some(match => match.id === item.id))];
  if (choice && choice !== "new" && !options.some(item => item.id === choice.id)) options.unshift(choice);
  return <div className="ff-access__body">
    <div className="ff-access__bound"><RoleBadge role={a.role} /><strong>{a.companyName}</strong><small>{progress(a)}</small></div>
    <p>{a.contactName} · {a.email} · {a.phone}<br />{a.address}, {a.city}, {a.state} {a.zipCode}<br />
      MC {a.mcNumber || "—"} · DOT {a.dotNumber || "—"}{a.fleetSize ? ` · ${a.fleetSize} trucks` : ""}{a.website ? ` · ${a.website}` : ""}<br />
      Submitted {day(a.createdAt)}{a.reviewedAt ? ` · Reviewed ${day(a.reviewedAt)} by ${a.reviewedBy || "staff"}` : ""}</p>
    {a.role === "carrier" && <p><strong>Requested load type:</strong> {requestedLabel(a)}</p>}
    {a.comments && <p><strong>Applicant note:</strong> {a.comments}</p>}
    {a.reviewNote && <p><strong>Internal note:</strong> {a.reviewNote}</p>}
    {warnings.map(warning => <p key={warning} className="ff-access__feedback ff-access__feedback--error">{warning}</p>)}
    {a.status === "pending" && !notice && <>
      <fieldset>
        <legend><strong>Company record</strong></legend>
        {options.map(item => <label key={item.id} style={{ display: "block" }}>
          <input type="radio" name="company" checked={choice !== "new" && choice?.id === item.id} onChange={() => setChoice(item)} /> Link to {item.name}
          {item.matchedOn?.length ? ` (matches ${item.matchedOn.join(", ")})` : ""}
        </label>)}
        <label style={{ display: "block" }}><input type="radio" name="company" checked={choice === "new"} onChange={() => setChoice("new")} /> Create a new {a.role} company</label>
      </fieldset>
      <label className="ff-access__select-field"><span>Search existing companies</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Company name" /></label>
      {a.role === "carrier" && <label className="ff-access__select-field"><span>Assign load type</span>
        <select value={loadType} onChange={e => setAssigned(e.target.value)}>
          <option value="" disabled>Choose a load type</option>
          <option value="otr_load">{CARRIER_LOAD_TYPE_LABELS.otr_load}</option>
          <option value="dump_truck_ticket">{CARRIER_LOAD_TYPE_LABELS.dump_truck_ticket}</option>
        </select></label>}
      <label className="ff-access__select-field"><span>Internal note (never shown to the applicant)</span><input value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label>
      <label><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} /> I verified this company and that the applicant represents it.</label>
      {decide.error && <p className="ff-access__feedback ff-access__feedback--error" role="alert">{(decide.error as Error).message}</p>}
      <div className="ff-access__actions">
        <button type="button" disabled={!verified || choice === null || (a.role === "carrier" && !loadType) || decide.isPending} onClick={() => {
          const company = choice === "new" ? `a new company "${a.companyName}"` : `"${choice?.name}" (#${choice?.id})`;
          const program = a.role === "carrier" ? ` (${CARRIER_LOAD_TYPE_LABELS[loadType as "otr_load" | "dump_truck_ticket"]})` : "";
          if (window.confirm(`Invite ${a.email} to ${company} as a ${a.role}${program}?`)) decide.mutate("approve");
        }}>Approve and send invitation</button>
        <button type="button" className="ff-access__danger-btn" disabled={decide.isPending}
          onClick={() => { if (window.confirm(`Decline the application from ${a.companyName}?`)) decide.mutate("decline"); }}>Decline</button>
      </div>
    </>}
    {notice && <p className="ff-access__feedback ff-access__feedback--success" role="status">{notice}</p>}
    <div className="ff-access__actions"><button type="button" onClick={onDone}>Back to applications</button></div>
  </div>;
}

export default function ApplicationsReview() {
  const [status, setStatus] = useState("pending");
  const [role, setRole] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [, setLocation] = useLocation();
  const linked = Number(new URLSearchParams(useSearch()).get("application"));
  useEffect(() => { if (Number.isSafeInteger(linked) && linked > 0) setSelected(linked); }, [linked]);
  const list = useQuery<{ items: Application[]; total: number }>({
    queryKey: ["/api/access/applications", "list", status, role, page], staleTime: 0,
    queryFn: () => json(`/api/access/applications?status=${status}&page=${page}${role ? `&role=${role}` : ""}`),
  });
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 15));
  if (selected !== null) return <section className="ff-access"><Review key={selected} id={selected}
    onDone={() => { setSelected(null); setLocation("/portal-submissions?tab=applications", { replace: true }); }} /></section>;
  return <section className="ff-access"><div className="ff-access__body">
    <div className="ff-access__picker-row">
      <label className="ff-access__select-field"><span>Status</span><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
        <option value="pending">Pending</option><option value="approved">Approved</option><option value="declined">Declined</option></select></label>
      <label className="ff-access__select-field"><span>Type</span><select value={role} onChange={e => { setRole(e.target.value); setPage(1); }}>
        <option value="">Carrier and Broker</option><option value="carrier">Carrier</option><option value="broker">Broker</option></select></label>
    </div>
    {list.isError ? <p className="ff-access__feedback ff-access__feedback--error" role="alert">{(list.error as Error).message}</p>
      : !list.data ? <p className="ff-access__empty">Loading applications…</p>
      : !list.data.items.length ? <p className="ff-access__empty">No {status} applications.</p>
      : <div className="ff-access__table-wrap"><table>
        <thead><tr><th>Type</th><th>Company</th><th>Representative</th><th>Submitted</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{list.data.items.map(item => <tr key={item.id}>
          <td><RoleBadge role={item.role} />{item.role === "carrier" && <><br />{requestedLabel(item)}</>}</td><td>{item.companyName}</td><td>{item.contactName}<br />{item.email}</td>
          <td>{day(item.createdAt)}</td><td>{progress(item)}</td>
          <td className="ff-access__actions"><button type="button" onClick={() => setSelected(item.id)}>{item.status === "pending" ? "Review" : "View"}</button></td>
        </tr>)}</tbody>
      </table></div>}
    <div className="ff-access__pager"><span>Page {page} of {pages}</span><div>
      <button type="button" disabled={page <= 1} aria-label="Previous page" onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
      <button type="button" disabled={page >= pages} aria-label="Next page" onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button></div></div>
  </div></section>;
}
