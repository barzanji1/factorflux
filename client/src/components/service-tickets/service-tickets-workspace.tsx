import { useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useStaffEntryReady } from "@/lib/staff-entry-readiness";
import { AlertTriangle, ArrowDownToLine, ArrowUpRight, Check, ChevronLeft, ChevronRight, ClipboardList, FileText, Plus, Search, ShieldCheck, X } from "lucide-react";
import { ticketTotal, type ServiceTicket } from "@shared/service-tickets";
import { brokerJson, brokerRequest, BrokerPortalError } from "@/pages/broker/useBrokerPortal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

type Role = "carrier" | "broker" | "staff";
type ListStatus = "all" | "queue" | "pending_broker" | "approved" | "edited" | "rejected" | "processing" | "paid";
type PageData = { tickets: ServiceTicket[]; total: number; pendingCount: number; page: number; pageSize: 15 };
type BrokerOption = { id: number; name: string };
type FundedInvoice = { id: number; invoice_number: string; carrier_invoice_number: string | null; advance_paid_at: string };
type Assignment = { carrier_id: number; broker_id: number; active: boolean; carrier_name: string; broker_name: string; updated_at?: string };

const statusLabels: Record<string, string> = {
  pending_broker: "Pending broker", approved: "Approved", edited: "Edited", rejected: "Rejected", processing: "Processing", paid: "Paid",
};
const statusTone: Record<string, string> = {
  pending_broker: "border-amber-300 bg-amber-50 text-amber-800",
  approved: "border-teal-300 bg-teal-50 text-teal-800",
  edited: "border-sky-300 bg-sky-50 text-sky-800",
  rejected: "border-rose-300 bg-rose-50 text-rose-800",
  processing: "border-indigo-300 bg-indigo-50 text-indigo-800",
  paid: "border-emerald-300 bg-emerald-50 text-emerald-800",
};
const money = (value: string | number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(Number(value) || 0);
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
const listKey = (role: Role, search: string, status: ListStatus, page: number) => ["service-tickets", role, search, status, page] as const;

async function request<T>(role: Role, path: string, init: RequestInit = {}): Promise<T> {
  const url = `${role === "carrier" ? "/api/portal/service-tickets" : role === "broker" ? "/api/broker/service-tickets" : "/api/service-tickets"}${path}`;
  if (role === "broker") return brokerRequest<T>(url, init);
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers, credentials: "include" });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.message || "Unable to complete the service ticket request.") as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return response.json() as Promise<T>;
}

function StatusPill({ status }: { status: string }) {
  return <span data-ff-semantic-status className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusTone[status] || "border-border bg-muted text-foreground"}`}>{statusLabels[status] || status.replaceAll("_", " ")}</span>;
}

function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div data-ff-semantic-status role={error ? "alert" : "status"} className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${error ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/10 text-foreground"}`}>
    {error ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}{children}
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">{label}{children}</label>;
}

export function ServiceTicketsWorkspace({ role, csrfToken, embedded = false, canManageAssignments = false }: { role: Role; csrfToken?: string; embedded?: boolean; canManageAssignments?: boolean }) {
  const secondaryReady = useStaffEntryReady();
  const queryClient = useQueryClient();
  const defaultStatus: ListStatus = role === "staff" ? "queue" : role === "broker" ? "pending_broker" : "all";
  const [status, setStatus] = useState<ListStatus>(defaultStatus);
  const [search, setSearch] = useState(() => role === "carrier" ? new URLSearchParams(window.location.search).get("search")?.slice(0, 100) || "" : "");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [errorText, setErrorText] = useState("");
  const [tab, setTab] = useState<"tickets" | "assignments">("tickets");
  const [showSubmit, setShowSubmit] = useState(false);
  const [submitPending, setSubmitPending] = useState(false);
  const submitLock = useRef(false);
  const basePath = role === "carrier" ? "/api/portal/service-tickets" : role === "broker" ? "/api/broker/service-tickets" : "/api/service-tickets";
  const tickets = useQuery<PageData>({
    queryKey: listKey(role, search, status, page),
    queryFn: ({ signal }) => request<PageData>(role, `?search=${encodeURIComponent(search)}&status=${status}&page=${page}`, { signal }),
    enabled: !embedded || role !== "staff" || secondaryReady,
    retry: false,
    refetchInterval: () => document.visibilityState === "visible" ? (role === "broker" ? 10_000 : 30_000) : false,
    refetchIntervalInBackground: false,
  });
  const detail = useQuery<ServiceTicket>({
    queryKey: ["service-tickets", role, "detail", selectedId],
    queryFn: () => request<ServiceTicket>(role, `/${selectedId}`),
    enabled: selectedId !== null,
    retry: false,
  });
  const invalidate = async (id?: number) => {
    await queryClient.invalidateQueries({ queryKey: ["service-tickets", role] });
    if (id) await queryClient.invalidateQueries({ queryKey: ["service-tickets", role, "detail", id] });
  };
  const act = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      if (role === "broker" && !csrfToken) throw new Error("Your secure broker session expired. Sign in again to continue.");
      const init = role === "broker" ? brokerJson("POST", payload, csrfToken) : { method: "POST", body: JSON.stringify(payload) };
      return request<ServiceTicket>(role, `/${selectedId}/decision`, init);
    },
    onSuccess: async () => { setNotice("Ticket action recorded."); setErrorText(""); await invalidate(selectedId || undefined); },
    onError: async caught => {
      if (caught instanceof BrokerPortalError && caught.status === 409 || (caught as Error & { status?: number }).status === 409) {
        setErrorText("This ticket changed before your action was saved. The latest record has been refreshed.");
        await invalidate(selectedId || undefined);
      } else setErrorText(caught instanceof Error ? caught.message : "Ticket action could not be completed.");
    },
  });
  const pageCount = tickets.data ? Math.max(1, Math.ceil(tickets.data.total / 15)) : 1;
  const statuses: ListStatus[] = role === "staff"
    ? ["queue", "processing", "all", "rejected", "paid"]
    : role === "broker" ? ["pending_broker", "all", "approved", "edited", "rejected"] : ["all", "pending_broker", "approved", "edited", "rejected", "processing", "paid"];

  const submitTicket = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setNotice(""); setErrorText("");
    if (submitLock.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) { setErrorText("Attach the service ticket document."); return; }
    if (file.size > 15 * 1024 * 1024 || !["application/pdf", "image/jpeg", "image/png"].includes(file.type)) { setErrorText("Choose one PDF, JPEG, or PNG up to 15 MB."); return; }
    submitLock.current = true;
    setSubmitPending(true);
    try {
      const result = await request<ServiceTicket>(role, "", { method: "POST", body: data });
      setNotice(`Ticket ${result.ticket_number} was submitted for broker review.`);
      form.reset(); setShowSubmit(false); setPage(1); await invalidate();
    } catch (caught) { setErrorText(caught instanceof Error ? caught.message : "Ticket could not be submitted."); }
    finally { submitLock.current = false; setSubmitPending(false); }
  };

  return <section className={`rounded-xl border border-border bg-card text-card-foreground shadow-sm ${embedded ? "" : "mx-auto max-w-6xl"}`} data-testid={`service-tickets-${role}`}>
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-5 sm:px-6">
      <div><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-primary"><ClipboardList className="h-4 w-4" /> Operations</div>
        <div className="mt-1 flex flex-wrap items-center gap-3"><h1 className="text-xl font-bold tracking-tight text-foreground">{role === "carrier" ? "Service tickets" : role === "broker" ? "Service ticket review" : "Service ticket operations"}</h1>{role === "broker" && tickets.data && <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-foreground"><span className="font-mono tabular-nums">{tickets.data.pendingCount}</span> pending broker review</span>}</div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{role === "carrier" ? "Submit physical service paperwork and track broker decisions." : role === "broker" ? "Review submitted hours, rates and supporting documents." : "Process approved tickets without changing the funding workflow."}</p></div>
      <div className="flex flex-wrap gap-2">
        {role === "carrier" && <Button onClick={() => setShowSubmit(v => !v)}><Plus className="mr-2 h-4 w-4" />Submit ticket</Button>}
        {role === "broker" && <div className="flex gap-2">
          <a className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={`${basePath}/reports/aging`}><ArrowDownToLine className="h-4 w-4" />Aging CSV</a>
          <a className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={`${basePath}/reports/history`}><ArrowDownToLine className="h-4 w-4" />History CSV</a>
        </div>}
      </div>
    </header>
    <div className="p-4 sm:p-6">
      {notice && <div className="mb-4"><Notice>{notice}</Notice></div>}
      {errorText && <div className="mb-4"><Notice error>{errorText}</Notice></div>}
      {role === "staff" && canManageAssignments && <div className="mb-4 flex gap-2 border-b border-border pb-3">
        {(["tickets", "assignments"] as const).map(value => <button key={value} type="button" onClick={() => setTab(value)} className={`rounded-md px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{value === "tickets" ? "Ticket queue" : "Carrier–broker assignments"}</button>)}
      </div>}
      {tab === "assignments" && role === "staff" && canManageAssignments
        ? <Assignments onChanged={() => void invalidate()} />
        : <>
          {showSubmit && role === "carrier" && <SubmitForm onSubmit={submitTicket} onCancel={() => setShowSubmit(false)} pending={submitPending} />}
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter service tickets">
              {statuses.map(value => <button key={value} type="button" role="tab" aria-selected={status === value} onClick={() => { setStatus(value); setPage(1); setSelectedId(null); setNotice(""); }} className={`rounded-full border px-3 py-1.5 text-xs font-semibold capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${status === value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:bg-muted hover:text-foreground"}`}>{value === "queue" ? "Ready to process" : role === "staff" && value === "all" ? "History / all" : value.replaceAll("_", " ")}</button>)}
            </div>
            <label className="relative block w-full lg:max-w-xs"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Search service tickets" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Ticket number" className="pl-9" /></label>
          </div>
          {role === "staff" && status === "queue" && <p className="mb-3 text-xs text-muted-foreground">Only approved and edited tickets appear here. Processing tickets are listed separately for payment confirmation.</p>}
          {tickets.isError && <div role="alert" className="mb-4 flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"><span>{tickets.error instanceof Error ? tickets.error.message : "Tickets could not be loaded."}</span><Button size="sm" variant="outline" onClick={() => void tickets.refetch()}>Retry</Button></div>}
          {tickets.isPending ? <div className="divide-y divide-border rounded-lg border border-border" aria-label="Loading service tickets">{Array.from({ length: 4 }, (_, index) => <div key={index} className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-5"><span className="h-4 animate-pulse rounded bg-muted" /><span className="h-4 animate-pulse rounded bg-muted" /><span className="h-4 animate-pulse rounded bg-muted" /><span className="h-4 animate-pulse rounded bg-muted" /><span className="h-4 animate-pulse rounded bg-muted" /></div>)}</div>
            : tickets.data && (tickets.data.tickets.length ? <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-muted text-[11px] uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-3">Ticket / service date</th>{role !== "carrier" && <th className="px-4 py-3">Carrier</th>}<th className="px-4 py-3">Broker</th><th className="px-4 py-3 text-right">Hours / rate</th><th className="px-4 py-3 text-right">Current total</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3">Updated</th><th><span className="sr-only">Open</span></th></tr></thead>
                <tbody className="divide-y divide-border">{tickets.data.tickets.map(ticket => <tr key={ticket.id} className="hover:bg-muted/70">
                  <td className="px-4 py-3"><button type="button" onClick={() => { act.reset(); setSelectedId(ticket.id); setErrorText(""); setNotice(""); }} className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{ticket.ticket_number}</button><div className="mt-1 text-xs text-muted-foreground">{new Date(`${ticket.date_of_service}T00:00:00`).toLocaleDateString()}</div></td>
                  {role !== "carrier" && <td className="px-4 py-3 text-foreground">{ticket.carrier_name}</td>}<td className="px-4 py-3 text-foreground">{ticket.broker_name}</td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-foreground">{ticket.hours} h · {money(ticket.rate)}/h</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">{money(ticket.total)}</td><td className="px-4 py-3"><StatusPill status={ticket.status} />{ticket.rejection_note && <p className="mb-0 mt-1 max-w-56 whitespace-pre-wrap text-xs text-destructive">{ticket.rejection_note}</p>}{ticket.edit_note && <p className="mb-0 mt-1 max-w-56 whitespace-pre-wrap text-xs text-muted-foreground">Edit: {ticket.edit_note}</p>}</td><td className="px-4 py-3 text-xs text-muted-foreground">{dateTime(ticket.created_at)}</td><td className="px-4 py-3 text-xs text-muted-foreground">{dateTime(ticket.updated_at)}</td>
                  <td className="px-3"><button type="button" aria-label={`Open ${ticket.ticket_number}`} onClick={() => { act.reset(); setSelectedId(ticket.id); }} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArrowUpRight className="h-4 w-4" /></button></td>
                </tr>)}</tbody>
              </table>
            </div> : !tickets.isError && <div className="rounded-xl border border-dashed border-border bg-muted/50 px-6 py-12 text-center"><div className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-border bg-card text-primary"><FileText className="h-5 w-5" /></div><h2 className="mt-3 font-semibold text-foreground">No service tickets in this view</h2><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{role === "staff" && status === "queue" ? "Approved and edited tickets ready for operations will appear here." : search ? "Try a different search or status." : role === "carrier" ? "Submit a physical service ticket when paperwork is ready." : "Tickets matching this filter will appear here."}</p></div>)}
          {tickets.data && tickets.data.total > 0 && <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground"><span>{tickets.data.total} ticket{tickets.data.total === 1 ? "" : "s"} · page {page} of {pageCount}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(v => Math.max(1, v - 1))}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button><Button size="sm" variant="outline" disabled={page >= pageCount} onClick={() => setPage(v => Math.min(pageCount, v + 1))}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>}
        </>}
    </div>
    {selectedId !== null && <TicketDetail key={`${role}-${selectedId}`} role={role} ticket={detail.data} loading={detail.isLoading} error={detail.error} onClose={() => { act.reset(); setSelectedId(null); }} onRetry={() => void detail.refetch()} onAction={payload => act.mutate(payload)} actionPending={act.isPending} actionError={act.error} />}
  </section>;
}

function SubmitForm({ onSubmit, onCancel, pending }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void; pending: boolean }) {
  const brokers = useQuery<BrokerOption[]>({ queryKey: ["service-tickets", "carrier", "brokers"], queryFn: () => request<BrokerOption[]>("carrier", "/brokers"), retry: false });
  const [hours, setHours] = useState("");
  const [rate, setRate] = useState("");
  const total = useMemo(() => Number(hours) > 0 && Number(rate) > 0 ? ticketTotal(hours, rate, 0) : "0.00", [hours, rate]);
  return <form onSubmit={onSubmit} aria-busy={pending} className="mb-6 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:p-5">
    <div className="mb-4"><h2 className="font-semibold text-foreground">New physical service ticket</h2><p className="mt-1 text-xs text-muted-foreground">Attach one PDF, JPEG or PNG. Maximum file size 15 MB.</p></div>
    {brokers.isError && <div role="alert" className="mb-3 text-sm text-destructive">Assigned brokers could not be loaded. Retry the page or contact staff.</div>}
    {!brokers.isLoading && !brokers.isError && !brokers.data?.length && <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-foreground">No broker is assigned to your carrier account. Ask staff to create an assignment before submitting a ticket.</div>}
    <fieldset disabled={pending || !brokers.data?.length} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Assigned broker"><select name="brokerId" required className="h-10 rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{brokers.data?.length ? <><option value="">Select broker</option>{brokers.data.map(broker => <option key={broker.id} value={broker.id}>{broker.name}</option>)}</> : <option value="">No assignment available</option>}</select></Field>
      <Field label="Ticket number"><Input name="ticketNumber" required maxLength={100} placeholder="As printed on ticket" /></Field>
      <Field label="Date of service"><Input name="dateOfService" type="date" required /></Field>
      <Field label="Hours"><Input name="hours" inputMode="decimal" type="number" min="0.01" step="0.01" required value={hours} onChange={event => setHours(event.target.value)} /></Field>
      <Field label="Rate per hour"><Input name="rate" inputMode="decimal" type="number" min="0.01" step="0.01" required value={rate} onChange={event => setRate(event.target.value)} /></Field>
      <Field label="Ticket document"><Input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="h-10 bg-background pt-1.5 text-xs text-foreground" /></Field>
    </fieldset>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"><div className="text-sm text-muted-foreground">Estimated total <strong className="ml-2 font-mono text-lg text-foreground">{money(total)}</strong></div><div className="flex gap-2"><Button type="button" variant="outline" onClick={onCancel} disabled={pending}>Cancel</Button><Button type="submit" disabled={pending || !brokers.data?.length || brokers.isLoading}>{pending ? "Submitting ticket…" : "Submit for review"}</Button></div></div>
  </form>;
}

function TicketDetail({ role, ticket, loading, error, onClose, onRetry, onAction, actionPending, actionError }: {
  role: Role; ticket?: ServiceTicket; loading: boolean; error: unknown; onClose: () => void; onRetry: () => void;
  onAction: (payload: Record<string, unknown>) => void; actionPending: boolean; actionError: unknown;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [approveConfirm, setApproveConfirm] = useState(false);
  const [rejectConfirm, setRejectConfirm] = useState(false);
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState("");
  const [hours, setHours] = useState("");
  const [rate, setRate] = useState("");
  const [fuel, setFuel] = useState("");
  const [selectedInvoice, setSelectedInvoice] = useState("");
  const id = ticket?.id;
  const invoices = useQuery<FundedInvoice[]>({
    queryKey: ["service-tickets", "staff", "funded-invoices", id],
    queryFn: () => request<FundedInvoice[]>("staff", `/${id}/funded-invoices`),
    enabled: role === "staff" && ticket?.status === "processing",
    retry: false,
  });
  const liveTotal = useMemo(() => {
    if (Number(hours) <= 0 || Number(rate) <= 0 || Number(fuel) < 0) return "0.00";
    try { return ticketTotal(hours, rate, fuel || 0); } catch { return "0.00"; }
  }, [hours, rate, fuel]);
  const detailBase = role === "carrier" ? "/api/portal/service-tickets" : role === "broker" ? "/api/broker/service-tickets" : "/api/service-tickets";
  const actionFailure = actionError instanceof Error ? actionError.message : "";
  const chooseEdit = () => {
    if (!ticket) return;
    setHours(ticket.hours); setRate(ticket.rate); setFuel(ticket.fuel_surcharge); setEditOpen(true);
  };
  const submitEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!note.trim()) { setFormError("An edit note is required."); return; }
    setFormError("");
    onAction({ action: "edit", hours: Number(hours), rate: Number(rate), fuelSurcharge: Number(fuel || 0), note: note.trim() });
    setEditOpen(false);
  };
  const canReview = role === "broker" && ticket?.status === "pending_broker";
  const canProcess = role === "staff" && ["approved", "edited"].includes(ticket?.status || "");
  const canMarkPaid = role === "staff" && ticket?.status === "processing";
  const originalDiffers = ticket && (ticket.original_hours !== ticket.hours || ticket.original_rate !== ticket.rate || ticket.original_total !== ticket.total || Number(ticket.fuel_surcharge) !== 0);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent showCloseButton={false} className="block max-h-[94dvh] max-w-4xl overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-2xl sm:p-0">
      <DialogHeader className="sticky top-0 z-10 flex-row items-start justify-between gap-4 border-b border-border bg-card/95 px-5 py-4 backdrop-blur sm:px-6">
        <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">Service ticket record</p><DialogTitle className="mt-1 text-xl text-foreground">{ticket?.ticket_number || (loading ? "Loading ticket" : "Ticket details")}</DialogTitle><DialogDescription className="sr-only">Service ticket details, supporting document, history and available actions.</DialogDescription></div>
        <button type="button" onClick={onClose} aria-label="Close ticket detail" className="rounded-md p-2 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-5 w-5" /></button>
      </DialogHeader>
      {loading && <div className="space-y-4 p-6" aria-label="Loading ticket detail">{[1, 2, 3].map(value => <div key={value} className="h-12 animate-pulse rounded-lg bg-muted" />)}</div>}
      {Boolean(error) && <div className="m-5 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive" role="alert">{error instanceof Error ? error.message : "Ticket details could not be loaded."}<Button className="ml-3" size="sm" variant="outline" onClick={onRetry}>Retry</Button></div>}
      {ticket && <>
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1fr_290px]">
          <div className="space-y-5">
            <section className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs text-muted-foreground">Current ticket state</p><div className="mt-1"><StatusPill status={ticket.status} /></div></div><div className="text-right"><p className="text-xs text-muted-foreground">Current total</p><p className="font-mono text-2xl font-bold tabular-nums text-foreground">{money(ticket.total)}</p></div></div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 sm:grid-cols-3">
                <FactItem label="Carrier" value={ticket.carrier_name} /><FactItem label="Broker" value={ticket.broker_name} />
                <FactItem label="Service date" value={new Date(`${ticket.date_of_service}T00:00:00`).toLocaleDateString()} /><FactItem label="Hours" value={ticket.hours} />
                <FactItem label="Rate / hour" value={money(ticket.rate)} /><FactItem label="Fuel surcharge" value={money(ticket.fuel_surcharge)} />
                <FactItem label="Submitted" value={dateTime(ticket.created_at)} /><FactItem label="Last updated" value={dateTime(ticket.updated_at)} />
              </dl>
            </section>
            {originalDiffers && <section className="rounded-xl border border-border bg-muted/40 p-4">
              <h3 className="text-sm font-semibold text-foreground">Original submission</h3>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5"><FactItem label="Hours" value={ticket.original_hours} /><FactItem label="Rate / hour" value={money(ticket.original_rate)} /><FactItem label="Original fuel" value={money(0)} /><FactItem label="Original total" value={money(ticket.original_total)} /><FactItem label="Current total" value={money(ticket.total)} /></div>
            </section>}
            {ticket.edit_note && <section className="rounded-xl border border-sky-300/50 bg-sky-500/10 p-4"><h3 className="text-sm font-semibold text-foreground">Broker edit note</h3><p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-foreground">{ticket.edit_note}</p></section>}
            {ticket.rejection_note && <section className="rounded-xl border border-rose-200 bg-rose-50 p-4"><h3 className="text-sm font-semibold text-rose-900">Rejection note</h3><p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-rose-800">{ticket.rejection_note}</p></section>}
            <section className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-foreground">Supporting document</h3><p className="mt-1 text-xs text-muted-foreground">Private ticket file · opened through a signed link</p></div><div className="flex gap-2"><a href={`${detailBase}/${ticket.id}/document`} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><FileText className="h-4 w-4" />View</a><a href={`${detailBase}/${ticket.id}/document?download=1`} className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArrowDownToLine className="h-4 w-4" />Download</a></div></div>
            </section>
            <section className="rounded-xl border border-border p-4">
              <h3 className="text-sm font-semibold text-foreground">Ticket history</h3>
              <ol className="mt-3 space-y-3">{ticket.history?.length ? ticket.history.map(item => <li key={item.id} className="relative border-l border-border pl-4">
                <span className="absolute -left-[5px] top-1 h-2 w-2 rounded-full bg-primary" /><p className="text-sm font-medium text-foreground">{item.old_status ? `${statusLabels[item.old_status] || item.old_status} → ` : ""}{statusLabels[item.new_status] || item.new_status}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{dateTime(item.created_at)} · {item.changed_by_role} · user {item.changed_by_user_id}</p>{item.note && <p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{item.note}</p>}
                {Object.keys(item.snapshot || {}).length > 0 && <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Recorded values</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono text-[10px]">{JSON.stringify(item.snapshot, null, 2)}</pre></details>}
              </li>) : <li className="text-sm text-muted-foreground">No status history is available.</li>}</ol>
            </section>
          </div>
          <aside className="space-y-4">
            {canReview && <section className="rounded-xl border border-primary/30 bg-primary/5 p-4">
              <h3 className="font-semibold text-foreground">Broker decision</h3><p className="mt-1 text-xs text-muted-foreground">Review the attached ticket and confirm the submitted values before acting.</p>
              {!editOpen ? <div className="mt-4 grid gap-2">
                <Button disabled={actionPending} onClick={() => setApproveConfirm(true)}><Check className="mr-2 h-4 w-4" />Approve submitted values</Button>
                <Button variant="outline" disabled={actionPending} onClick={chooseEdit}>Edit values</Button>
                <Button variant="outline" disabled={actionPending} className="border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => { if (!note.trim()) { setFormError("Enter a rejection note before rejecting this ticket."); document.getElementById("ticket-action-note")?.focus(); return; } setFormError(""); setRejectConfirm(true); }}>Reject ticket</Button>
                <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">Rejection note<textarea id="ticket-action-note" value={note} onChange={event => setNote(event.target.value)} required maxLength={2000} rows={3} className="rounded-md border border-border bg-background p-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="Explain why this ticket cannot be approved" /></label>
                {formError && <p className="m-0 text-xs text-rose-700">{formError}</p>}
              </div> : <form className="mt-4 space-y-3" onSubmit={submitEdit}>
                <Field label="Hours"><Input type="number" min="0.01" step="0.01" required value={hours} onChange={event => setHours(event.target.value)} /></Field>
                <Field label="Rate per hour"><Input type="number" min="0.01" step="0.01" required value={rate} onChange={event => setRate(event.target.value)} /></Field>
                <Field label="Fuel surcharge"><Input type="number" min="0" step="0.01" required value={fuel} onChange={event => setFuel(event.target.value)} /></Field>
                <p className="m-0 flex justify-between border-y border-border py-2 text-xs text-muted-foreground"><span>Revised total</span><strong className="font-mono text-sm text-foreground">{money(liveTotal)}</strong></p>
                <Field label="Required edit note"><textarea value={note} onChange={event => setNote(event.target.value)} required minLength={1} maxLength={2000} rows={3} className="rounded-md border border-border bg-background p-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="Describe the change for the carrier" /></Field>
                {formError && <p className="m-0 text-xs text-rose-700">{formError}</p>}
                <div className="flex gap-2"><Button type="submit" disabled={actionPending || !note.trim()} className="flex-1">Save edited ticket</Button><Button type="button" variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button></div>
              </form>}
            </section>}
            {canProcess && <section className="rounded-xl border border-indigo-300/40 bg-indigo-500/10 p-4"><h3 className="font-semibold text-foreground">Operations processing</h3><p className="mt-1 text-xs text-muted-foreground">Mark the approved ticket as processing. This does not initiate funding.</p><Button className="mt-4 w-full" disabled={actionPending} onClick={() => onAction({ action: "process" })}>Mark processing</Button></section>}
            {canMarkPaid && <section className="rounded-xl border border-emerald-300/40 bg-emerald-500/10 p-4">
              <h3 className="font-semibold text-foreground">Confirm payment</h3><p className="mt-1 text-xs text-muted-foreground">Choose an invoice verified as funded and advance-paid.</p>
              {invoices.isError && <div role="alert" className="mt-3 text-xs text-destructive">{invoices.error instanceof Error ? invoices.error.message : "Funded invoices could not be loaded."}<button type="button" className="ml-2 underline" onClick={() => void invoices.refetch()}>Retry</button></div>}
              {!invoices.isError && <select value={selectedInvoice} onChange={event => setSelectedInvoice(event.target.value)} className="mt-3 h-10 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Verified funded invoice"><option value="">{invoices.isLoading ? "Loading verified invoices…" : "Choose verified invoice"}</option>{invoices.data?.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.invoice_number}{invoice.carrier_invoice_number ? ` · ${invoice.carrier_invoice_number}` : ""} · advance paid ${new Date(invoice.advance_paid_at).toLocaleDateString()}</option>)}</select>}
              {invoices.data?.length === 0 && !invoices.isLoading && <p className="mt-2 text-xs text-amber-800">No qualifying funded invoice is available. Mark Paid is disabled.</p>}
              <Button className="mt-3 w-full" disabled={actionPending || !selectedInvoice || invoices.isLoading || !invoices.data?.length} onClick={() => onAction({ action: "paid", invoiceId: Number(selectedInvoice) })}>Mark paid</Button>
            </section>}
            {actionFailure && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{actionFailure}</div>}
            {role === "carrier" && <div className="rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-primary" />Status changes are recorded in the ticket history. Contact your assigned broker about a rejected ticket.</div>}
          </aside>
        </div>
      </>}
      <AlertDialog open={approveConfirm} onOpenChange={setApproveConfirm}>
        <AlertDialogContent className="border border-border bg-card text-card-foreground">
          <AlertDialogHeader><AlertDialogTitle>Approve {ticket?.ticket_number}?</AlertDialogTitle><AlertDialogDescription>This records the submitted amount of {ticket ? money(ticket.total) : ""} and moves the ticket to operations.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => onAction({ action: "approve" })}>Confirm approval</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={rejectConfirm} onOpenChange={setRejectConfirm}>
        <AlertDialogContent className="border border-border bg-card text-card-foreground">
          <AlertDialogHeader><AlertDialogTitle>Reject {ticket?.ticket_number}?</AlertDialogTitle><AlertDialogDescription>The ticket will be closed as rejected. The note is saved to its history: “{note.trim()}”</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep ticket open</AlertDialogCancel><AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => onAction({ action: "reject", note: note.trim() })}>Confirm rejection</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  </Dialog>;
}

function FactItem({ label, value }: { label: string; value: ReactNode }) {
  return <div><dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-sm font-medium text-foreground">{value}</dd></div>;
}

function Assignments({ onChanged }: { onChanged: () => void }) {
  const [search, setSearch] = useState("");
  const [carrierSearch, setCarrierSearch] = useState("");
  const [brokerSearch, setBrokerSearch] = useState("");
  const [carrier, setCarrier] = useState<BrokerOption | null>(null);
  const [broker, setBroker] = useState<BrokerOption | null>(null);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const assignments = useQuery<Assignment[]>({ queryKey: ["service-tickets", "staff", "assignments", search], queryFn: () => request<Assignment[]>("staff", `/assignments?search=${encodeURIComponent(search)}`), retry: false });
  const carriers = useQuery<BrokerOption[]>({ queryKey: ["service-tickets", "staff", "assignment-options", "carriers", carrierSearch], queryFn: () => request<BrokerOption[]>("staff", `/assignment-options?kind=carriers&search=${encodeURIComponent(carrierSearch)}`), enabled: carrierSearch.trim().length >= 2 && !carrier, retry: false });
  const brokers = useQuery<BrokerOption[]>({ queryKey: ["service-tickets", "staff", "assignment-options", "brokers", brokerSearch], queryFn: () => request<BrokerOption[]>("staff", `/assignment-options?kind=brokers&search=${encodeURIComponent(brokerSearch)}`), enabled: brokerSearch.trim().length >= 2 && !broker, retry: false });
  const save = useMutation({
    mutationFn: (data: { carrierId: number; brokerId: number; active: boolean }) => request("staff", "/assignments", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: async () => { setError(""); setCarrier(null); setBroker(null); setCarrierSearch(""); setBrokerSearch(""); await client.invalidateQueries({ queryKey: ["service-tickets", "staff", "assignments"] }); onChanged(); },
    onError: caught => setError(caught instanceof Error ? caught.message : "Assignment could not be saved."),
  });
  const submit = () => { if (!carrier || !broker) { setError("Select an active carrier and broker."); return; } save.mutate({ carrierId: carrier.id, brokerId: broker.id, active: true }); };
  const optionsField = (label: string, value: string, setValue: (value: string) => void, selected: BrokerOption | null, setSelected: (option: BrokerOption | null) => void, results: BrokerOption[] | undefined) =>
    <div className="relative"><Field label={label}><Input value={selected?.name || value} onChange={event => { setSelected(null); setValue(event.target.value); }} placeholder="Type at least 2 characters" /></Field>{!selected && value.trim().length >= 2 && results && <div className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-md border border-border bg-popover text-popover-foreground shadow-lg">{results.length ? results.map(option => <button type="button" key={option.id} onClick={() => { setSelected(option); setValue(""); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{option.name}</button>) : <p className="px-3 py-2 text-xs text-muted-foreground">No active matches</p>}</div>}</div>;
  return <div>
    <div className="mb-5 rounded-xl border border-primary/30 bg-primary/5 p-4"><div className="mb-3"><h2 className="font-semibold text-foreground">Assign carrier to broker</h2><p className="mt-1 text-xs text-muted-foreground">Assignments control future ticket submissions. Revoking one preserves ticket history.</p></div><div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
      {optionsField("Carrier", carrierSearch, setCarrierSearch, carrier, setCarrier, carriers.data)}
      {optionsField("Broker", brokerSearch, setBrokerSearch, broker, setBroker, brokers.data)}
      <Button onClick={submit} disabled={!carrier || !broker || save.isPending}>{save.isPending ? "Saving…" : "Enable assignment"}</Button>
    </div>{error && <p role="alert" className="mb-0 mt-3 text-sm text-destructive">{error}</p>}</div>
    <div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold text-foreground">Existing assignments</h2><label className="relative w-full max-w-xs"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" aria-label="Search assignments" value={search} onChange={event => setSearch(event.target.value)} placeholder="Carrier or broker" /></label></div>
    {assignments.isError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{assignments.error instanceof Error ? assignments.error.message : "Assignments could not be loaded."}<button className="ml-2 underline" type="button" onClick={() => void assignments.refetch()}>Retry</button></div>}
    {assignments.isLoading ? <div className="space-y-2">{[1, 2, 3].map(row => <div key={row} className="h-12 animate-pulse rounded bg-muted" />)}</div> : assignments.data?.length ? <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[600px] text-left text-sm"><thead className="bg-muted text-xs text-muted-foreground"><tr><th className="px-4 py-3">Carrier</th><th className="px-4 py-3">Broker</th><th className="px-4 py-3">Availability</th><th className="px-4 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-border">{assignments.data.map(item => <tr key={`${item.carrier_id}-${item.broker_id}`} className="text-foreground"><td className="px-4 py-3 font-medium">{item.carrier_name}</td><td className="px-4 py-3">{item.broker_name}</td><td className="px-4 py-3"><span className={item.active ? "text-emerald-700" : "text-muted-foreground"}>{item.active ? "Active" : "Revoked"}</span></td><td className="px-4 py-3 text-right"><Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ carrierId: item.carrier_id, brokerId: item.broker_id, active: !item.active })}>{item.active ? "Revoke" : "Enable"}</Button></td></tr>)}</tbody></table></div> : !assignments.isError && <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No assignments match this search.</div>}
  </div>;
}
