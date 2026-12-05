import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LEGAL_STATES, type LegalDraft, type LegalRecord } from "@shared/carrier-legal";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NeuBadge, NeuButton } from "@/styles/neu/components";
import { AlertCircle, ArrowDownToLine, Check, ChevronLeft, ChevronRight, ExternalLink, FileText, Plus, RefreshCw, Save, ShieldCheck, UploadCloud } from "lucide-react";

type Kind = "ucc" | "corporate";
type Props = {
  carrierId: number;
  carrierName: string;
  kind: Kind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documents: any[];
  onUpload: (category: string, file: File) => Promise<void>;
  onDownload: (doc: any) => void;
};
type ListResult = { items: LegalRecord[]; total: number; page: number; pageSize: number; canApprove: boolean; provider: { searchAvailable: boolean; filingAvailable: boolean; directoryUrl: string; message: string }; legacy: Record<string, unknown> };
type HistoryResult = { items: Array<{ id: string; actorId: string; actorName: string; createdAt: string; action: string; note?: string; record?: LegalRecord }>; total: number; page: number; pageSize: number };
type ActionMetadata = { documentIds?: number[]; filedOn?: string; expiresOn?: string };
const base = (id: number, kind: Kind) => `/api/clients/${id}/legal-reviews?kind=${kind}`;
// Legal date-only fields must not shift to the previous day in US timezones.
const dateLabel = (value?: string) => value ? new Date(value).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" }) : "Not recorded";
const statusLabel: Record<string, string> = { draft: "Draft", reviewed: "Reviewed", approved: "Approved", submitted_externally: "Submitted externally", confirmed_externally: "Confirmed externally", rejected: "Rejected" };

function freshDraft(kind: Kind): LegalDraft {
  return { kind, type: kind === "ucc" ? "ucc_search" : "corporate_verification", legalName: "", jurisdiction: "", debtorAddress: "", securedParty: "", securedPartyAddress: "", collateral: "", initialFilingNumber: "", amendmentDetails: "", filingNumber: "", filedOn: "", expiresOn: "", registrationNumber: "", registrationStatus: "", formationState: "", goodStanding: "unknown", finding: "inconclusive", sourceUrl: "", observedOn: "", notes: "", documentIds: [], liens: [] } as LegalDraft;
}

function draftFromRecord(record: LegalRecord): LegalDraft {
  const defaults = freshDraft(record.kind);
  return Object.fromEntries(
    Object.keys(defaults).map((key) => [
      key,
      (record as unknown as Record<string, unknown>)[key] ?? defaults[key as keyof LegalDraft],
    ]),
  ) as LegalDraft;
}

export function CarrierLegalReview({ carrierId, carrierName, kind, open, onOpenChange, documents, onUpload, onDownload }: Props) {
  const qc = useQueryClient();
  const key = ["/api/clients", carrierId, "legal-reviews", kind];
  const [page, setPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<LegalDraft>(() => freshDraft(kind));
  const [editing, setEditing] = useState(false);
  const [actionNote, setActionNote] = useState("");
  const [reference, setReference] = useState("");
  const [actionDocumentIds, setActionDocumentIds] = useState<number[]>([]);
  const [actionFiledOn, setActionFiledOn] = useState("");
  const [actionExpiresOn, setActionExpiresOn] = useState("");
  const [actionError, setActionError] = useState("");
  const clearActionMetadata = () => {
    setActionNote("");
    setReference("");
    setActionDocumentIds([]);
    setActionFiledOn("");
    setActionExpiresOn("");
  };
  const listQuery = useQuery<ListResult>({
    queryKey: [...key, page],
    enabled: open,
    queryFn: async () => {
      const response = await apiRequest("GET", `${base(carrierId, kind)}&page=${page}`);
      return response.json();
    },
  });
  const records = listQuery.data?.items || [];
  const record = records.find((item) => item.id === selected) || null;
  const historyQuery = useQuery<HistoryResult>({
    queryKey: [...key, selected, "history", historyPage],
    enabled: open && !!selected,
    queryFn: async () => {
      const response = await apiRequest("GET", `${base(carrierId, kind).split("?")[0]}/${selected}/history?page=${historyPage}`);
      return response.json();
    },
  });
  const isUcc = kind === "ucc";
  const categories = isUcc
    ? ["UCC-1-UT Initial Financing Statement", "UCC-3-UT Continuation", "UCC-3-UT Amendment", "UCC-3-UT Termination", "UCC-11 Search and Copy Request"]
    : ["Other Documents"];
  const matches = useMemo(() => documents || [], [documents]);
  const canApprove = !!listQuery.data?.canApprove;
  const recordMutation = useMutation({
    mutationFn: async (payload: { record: LegalDraft }) => {
      const response = await apiRequest("POST", base(carrierId, kind), payload);
      return response.json();
    },
    onSuccess: async (result) => {
      setPage(1);
      setSelected(result.record?.id || null);
      setEditing(false);
      clearActionMetadata();
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (error: Error) => setActionError(error.message || "Could not create record"),
  });
  const patchMutation = useMutation({
    mutationFn: async (payload: { action: string; expectedVersion: number; record?: LegalDraft; note?: string; reference?: string } & ActionMetadata) => {
      const response = await apiRequest("PATCH", `${base(carrierId, kind).split("?")[0]}/${record?.id}`, payload);
      return response.json();
    },
    onSuccess: async (result) => {
      if (result.record?.id) setSelected(result.record.id);
      setEditing(false);
      setActionError("");
      clearActionMetadata();
      await Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: [...key, selected, "history"] })]);
    },
    onError: (error: Error) => setActionError(error.message || "The requested change could not be saved"),
  });
  const packetMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("GET", `${base(carrierId, kind).split("?")[0]}/${record?.id}/packet`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${kind}-preparation-packet-${record?.id}.pdf`;
      anchor.click();
      URL.revokeObjectURL(url);
    },
    onError: (error: Error) => setActionError(error.message || "Could not download preparation packet"),
  });
  const set = (field: keyof LegalDraft, value: any) => setDraft((old) => ({ ...old, [field]: value }));
  const startNew = () => { setSelected(null); setHistoryPage(1); setDraft(freshDraft(kind)); setEditing(true); setActionError(""); clearActionMetadata(); };
  const editRecord = () => { if (record?.status === "draft") { setDraft(draftFromRecord(record)); setEditing(true); setActionError(""); } };
  const perform = (action: string) => {
    if (!record) return;
    setActionError("");
    if (action === "review" && !(record.documentIds || []).length) {
      setActionError("Attach at least one evidence document before reviewing.");
      return;
    }
    if (action === "review" && (!record.observedOn || !record.sourceUrl)) {
      setActionError("A manual evidence review requires an observation date and source URL.");
      return;
    }
    const isExternalAction = action === "record_submission" || action === "record_confirmation";
    if (isExternalAction && (!reference.trim() || !actionNote.trim() || (!(record.documentIds || []).length && !actionDocumentIds.length))) {
      setActionError("External status updates require a reference, an explanatory note, and attached evidence.");
      return;
    }
    if (action === "record_confirmation") {
      if (!actionFiledOn || (record.type !== "ucc3_termination" && !actionExpiresOn)) {
        setActionError(record.type === "ucc3_termination" ? "Enter the actual filing date before confirming." : "Enter the actual filing and expiration dates before confirming.");
        return;
      }
      const today = new Date().toISOString().slice(0, 10);
      if (actionFiledOn > today) {
        setActionError("A confirmed filing date cannot be in the future.");
        return;
      }
      if (actionExpiresOn && actionExpiresOn < actionFiledOn) {
        setActionError("Expiration cannot precede the actual filing date.");
        return;
      }
    }
    if (action === "reject" && !actionNote.trim()) {
      setActionError("Explain why this record is being rejected.");
      return;
    }
    patchMutation.mutate({
      action,
      expectedVersion: record.version,
      note: actionNote.trim() || undefined,
      reference: reference.trim() || undefined,
      ...(isExternalAction ? {
        documentIds: actionDocumentIds,
        filedOn: actionFiledOn || undefined,
        expiresOn: actionExpiresOn || undefined,
      } : {}),
    });
  };
  const addLien = () => set("liens", [...(draft.liens || []), { debtorName: draft.legalName || "", securedParty: "", filingNumber: "", status: "", expiresOn: "" }]);
  const updateLien = (index: number, field: string, value: string) => set("liens", (draft.liens || []).map((lien, i) => i === index ? { ...lien, [field]: value } : lien));
  const deleteLien = (index: number) => set("liens", (draft.liens || []).filter((_, i) => i !== index));
  const toggleDocument = (id: number) => set("documentIds", (draft.documentIds || []).includes(id)
    ? draft.documentIds.filter((docId) => docId !== id)
    : (draft.documentIds || []).length < 30 ? [...(draft.documentIds || []), id] : draft.documentIds);
  const save = () => {
    setActionError("");
    if (!draft.legalName.trim() || !/^[A-Z]{2}$/.test(draft.jurisdiction.toUpperCase())) {
      setActionError("Legal name and a two-letter jurisdiction are required.");
      return;
    }
    const prepared = { ...draft, jurisdiction: draft.jurisdiction.toUpperCase() };
    if (record) patchMutation.mutate({ action: "save", expectedVersion: record.version, record: prepared });
    else recordMutation.mutate({ record: prepared });
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] max-w-5xl overflow-y-auto border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] p-0 text-[var(--ff-backoffice-ink)]">
      <DialogHeader className="border-b border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-5 py-4 pr-12">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><DialogTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4 text-[var(--ff-backoffice-cyan)]" />{isUcc ? "UCC review" : "Corporate review"}</DialogTitle><DialogDescription className="mt-1 text-xs text-[var(--ff-backoffice-muted)]">{carrierName} · Manual evidence record; not independently verified.</DialogDescription></div>
          <NeuButton onClick={startNew} className="min-h-9 px-3 text-xs"><Plus className="h-3.5 w-3.5" />New record</NeuButton>
        </div>
      </DialogHeader>
      <div className="grid min-h-[60vh] md:grid-cols-[270px_minmax(0,1fr)]">
        <aside className="border-b border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-3 md:border-b-0 md:border-r">
          <div className="mb-3 flex items-center justify-between"><p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">Review records</p><NeuButton aria-label="Refresh records" onClick={() => void listQuery.refetch()} className="min-h-8 px-2"><RefreshCw className="h-3 w-3" /></NeuButton></div>
          {listQuery.isLoading ? <div className="space-y-2" aria-label="Loading review records"><div className="h-14 animate-pulse bg-[var(--ff-backoffice-panel)]" /><div className="h-14 animate-pulse bg-[var(--ff-backoffice-panel)]" /></div>
            : listQuery.error ? <div className="space-y-2 text-xs text-[var(--ff-backoffice-danger)]" role="alert"><p>{(listQuery.error as Error).message}</p><Button variant="outline" size="sm" onClick={() => void listQuery.refetch()}>Retry</Button></div>
              : records.length ? <div className="space-y-1.5">{records.map((item) => <button key={item.id} type="button" onClick={() => { setSelected(item.id); setHistoryPage(1); setEditing(false); setActionError(""); clearActionMetadata(); }} className={`w-full border p-2.5 text-left transition-colors ${selected === item.id ? "border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)]" : "border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] hover:bg-[var(--ff-backoffice-panel-hover)]"}`}>
                  <div className="flex items-center justify-between gap-2"><span className="truncate text-[11px] font-semibold">{item.legalName}</span><NeuBadge tone={item.status === "approved" || item.status === "confirmed_externally" ? "success" : item.status === "rejected" ? "warning" : "accent"} className="text-[8px]">{statusLabel[item.status] || item.status}</NeuBadge></div>
                  <p className="mt-1 truncate text-[9px] text-[var(--ff-backoffice-muted)]">{item.type.replaceAll("_", " ")} · updated {dateLabel(item.updatedAt)}</p>
                  {item.expiresOn && !item.supersededBy && <p className="mt-1 text-[9px] text-[var(--ff-backoffice-warning)]">Deadline {dateLabel(item.expiresOn)}</p>}
                  {item.supersededBy && <p className="mt-1 text-[9px] text-[var(--ff-backoffice-muted)]">Superseded</p>}
                </button>)}</div>
                : <div className="border border-dashed border-[var(--ff-backoffice-line-strong)] px-3 py-5 text-center text-[10px] text-[var(--ff-backoffice-muted)]">No {isUcc ? "UCC" : "corporate"} records yet. Start with a manual review.</div>}
          {!!listQuery.data?.total && <div className="mt-3 flex items-center justify-between border-t border-[var(--ff-backoffice-line)] pt-2 text-[10px] text-[var(--ff-backoffice-muted)]"><span>{listQuery.data.total} total</span><div className="flex gap-1"><Button variant="outline" size="icon" className="h-7 w-7" disabled={page <= 1} onClick={() => { setSelected(null); setPage((p) => p - 1); }}><ChevronLeft className="h-3 w-3" /></Button><span className="px-1 leading-7">{page}</span><Button variant="outline" size="icon" className="h-7 w-7" disabled={records.length < 15 || page * 15 >= listQuery.data.total} onClick={() => { setSelected(null); setPage((p) => p + 1); }}><ChevronRight className="h-3 w-3" /></Button></div></div>}
          <div className="mt-4 border-t border-[var(--ff-backoffice-line)] pt-3">
            <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">External sources</p>
            {listQuery.data?.provider && <div className="mt-2 flex flex-wrap gap-1.5"><NeuBadge tone={listQuery.data.provider.searchAvailable ? "success" : "warning"} className="text-[8px]">{listQuery.data.provider.searchAvailable ? "Search available" : "Search unavailable"}</NeuBadge><NeuBadge tone={listQuery.data.provider.filingAvailable ? "success" : "warning"} className="text-[8px]">{listQuery.data.provider.filingAvailable ? "Filing available" : "Filing unavailable"}</NeuBadge></div>}
            <p className="mt-1 text-[10px] leading-relaxed text-[var(--ff-backoffice-copy)]">{listQuery.data?.provider?.message || "No connected search provider. Review source documents manually."}</p>
            {listQuery.data?.provider?.directoryUrl && <a href={listQuery.data.provider.directoryUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--ff-backoffice-cyan)] underline">Open official directory <ExternalLink className="h-3 w-3" /></a>}
            <p className="mt-2 text-[9px] text-[var(--ff-backoffice-muted)]">Automated search and filing submission are unavailable. Approval does not file anything.</p>
            {!!Object.keys(listQuery.data?.legacy || {}).length && <details className="mt-2 border-l-2 border-[var(--ff-backoffice-warning)] pl-2 text-[9px] text-[var(--ff-backoffice-warning)]"><summary className="cursor-pointer">Legacy onboarding data · unverified</summary><dl className="mt-1 space-y-1">{Object.entries(listQuery.data?.legacy || {}).map(([label, value]) => <div key={label}><dt className="inline font-semibold">{label.replaceAll("_", " ")}: </dt><dd className="inline break-words">{typeof value === "object" ? JSON.stringify(value) : String(value ?? "—")}</dd></div>)}</dl><p className="mt-1">These fields are not legal-review evidence and have not been independently verified.</p></details>}
          </div>
        </aside>
        <main className="min-w-0 p-4 md:p-5">
          {actionError && <div role="alert" className="mb-3 flex gap-2 border border-[color-mix(in_srgb,var(--ff-backoffice-danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_10%,var(--ff-backoffice-panel))] p-2.5 text-xs text-[var(--ff-backoffice-danger)]"><AlertCircle className="h-4 w-4 shrink-0" /><span>{actionError}</span></div>}
          {!record && !editing && <div className="flex min-h-64 flex-col items-center justify-center text-center"><FileText className="mb-3 h-8 w-8 text-[var(--ff-backoffice-muted)]" /><p className="text-sm font-semibold">Choose a review record</p><p className="mt-1 max-w-sm text-xs text-[var(--ff-backoffice-muted)]">Create a manual evidence record or select an existing item. No provider search will be run.</p><NeuButton onClick={startNew} className="mt-4 min-h-9 px-3 text-xs"><Plus className="h-3.5 w-3.5" />Prepare record</NeuButton></div>}
          {(editing || record) && <div className="space-y-5">
            {record && !editing && <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ff-backoffice-line)] pb-3">
              <div><div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold">{record.legalName}</h3><NeuBadge tone="accent" className="text-[9px]">{statusLabel[record.status] || record.status}</NeuBadge></div><p className="mt-1 text-[10px] text-[var(--ff-backoffice-muted)]">{record.type.replaceAll("_", " ")} · Version {record.version} · Manual entry</p></div>
              <div className="flex flex-wrap gap-1.5">{record.status === "draft" && <NeuButton onClick={editRecord} className="min-h-8 px-2.5 text-[10px]">Edit draft</NeuButton>}<NeuButton onClick={() => packetMutation.mutate()} disabled={packetMutation.isPending} className="min-h-8 px-2.5 text-[10px]"><ArrowDownToLine className="h-3 w-3" />Preparation PDF</NeuButton></div>
            </div>}
            {(editing || record) && <div className="grid gap-4">
              {editing ? <form onSubmit={(event) => { event.preventDefault(); save(); }} className="space-y-4">
                <div className="flex items-center justify-between"><h3 className="text-xs font-bold uppercase tracking-wider">{record ? "Edit draft" : "Prepare manual record"}</h3>{record && <span className="text-[9px] text-[var(--ff-backoffice-muted)]">Drafts only · corrections after review require a new record</span>}</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Record type"><select disabled={!!record} value={draft.type} onChange={(e) => set("type", e.target.value)} className="h-9 w-full border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-2 text-xs">{(isUcc ? [["ucc_search","UCC search"],["ucc1","UCC-1 initial filing"],["ucc3_amendment","UCC-3 amendment"],["ucc3_continuation","UCC-3 continuation"],["ucc3_termination","UCC-3 termination"]] : [["corporate_verification","Corporate verification"]]).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
                  <Field label="Legal name"><Input required value={draft.legalName} onChange={(e) => set("legalName", e.target.value)} /></Field>
                  <Field label={isUcc ? "Jurisdiction (state)" : "Jurisdiction / state"}><select required value={draft.jurisdiction} onChange={(e) => set("jurisdiction", e.target.value)} className="h-9 w-full border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-2 text-xs"><option value="">Select state</option>{LEGAL_STATES.map((state) => <option key={state} value={state}>{state}</option>)}</select></Field>
                  <Field label={isUcc ? "Debtor address" : "Formation state"}>{isUcc ? <Input value={draft.debtorAddress} onChange={(e) => set("debtorAddress", e.target.value)} /> : <select value={draft.formationState} onChange={(e) => set("formationState", e.target.value)} className="h-9 w-full border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-2 text-xs"><option value="">Not recorded</option>{LEGAL_STATES.map((state) => <option key={state} value={state}>{state}</option>)}</select>}</Field>
                  {isUcc ? <>
                    <Field label="Secured party"><Input value={draft.securedParty} onChange={(e) => set("securedParty", e.target.value)} /></Field><Field label="Secured-party address"><Input value={draft.securedPartyAddress} onChange={(e) => set("securedPartyAddress", e.target.value)} /></Field>
                    <Field label="Initial filing number"><Input value={draft.initialFilingNumber} onChange={(e) => set("initialFilingNumber", e.target.value)} /></Field><Field label="Filing number"><Input value={draft.filingNumber} onChange={(e) => set("filingNumber", e.target.value)} /></Field>
                    <Field label="Collateral"><Input value={draft.collateral} onChange={(e) => set("collateral", e.target.value)} /></Field><Field label="Amendment / continuation details"><Input value={draft.amendmentDetails} onChange={(e) => set("amendmentDetails", e.target.value)} /></Field>
                    <Field label="Finding"><select value={draft.finding} onChange={(e) => set("finding", e.target.value)} className="h-9 w-full border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-2 text-xs"><option value="inconclusive">Inconclusive</option><option value="no_liens_found">No liens found</option><option value="liens_found">Liens found</option></select></Field>
                  </> : <>
                    <Field label="Registration number"><Input value={draft.registrationNumber} onChange={(e) => set("registrationNumber", e.target.value)} /></Field><Field label="Registration status"><Input value={draft.registrationStatus} onChange={(e) => set("registrationStatus", e.target.value)} /></Field>
                    <Field label="Good standing"><select value={draft.goodStanding} onChange={(e) => set("goodStanding", e.target.value)} className="h-9 w-full border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-2 text-xs"><option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option></select></Field>
                  </>}
                  <Field label="Filed on"><Input type="date" value={draft.filedOn} onChange={(e) => set("filedOn", e.target.value)} /></Field><Field label={isUcc ? "Expires on / continuation deadline" : "Observed on"}><Input type="date" value={isUcc ? draft.expiresOn : draft.observedOn} onChange={(e) => set(isUcc ? "expiresOn" : "observedOn", e.target.value)} /></Field>
                  <Field label="Observed on"><Input type="date" value={draft.observedOn} onChange={(e) => set("observedOn", e.target.value)} /></Field><Field label="Source URL"><Input type="url" value={draft.sourceUrl} onChange={(e) => set("sourceUrl", e.target.value)} placeholder="https://" /></Field>
                </div>
                {isUcc && <section className="space-y-2 border-t border-[var(--ff-backoffice-line)] pt-3"><div className="flex items-center justify-between"><div><h4 className="text-[10px] font-bold uppercase tracking-wider">Lien / secured-party entries</h4><p className="text-[9px] text-[var(--ff-backoffice-muted)]">Add each filing found in the source material.</p></div><NeuButton type="button" onClick={addLien} className="min-h-8 px-2.5 text-[10px]"><Plus className="h-3 w-3" />Add lien</NeuButton></div>
                  {(draft.liens || []).map((lien, index) => <div key={index} className="grid gap-2 border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-2 sm:grid-cols-2 lg:grid-cols-3"><Field label="Debtor"><Input value={lien.debtorName} onChange={(e) => updateLien(index,"debtorName",e.target.value)} /></Field><Field label="Secured party"><Input value={lien.securedParty} onChange={(e) => updateLien(index,"securedParty",e.target.value)} /></Field><Field label="Filing number"><Input value={lien.filingNumber} onChange={(e) => updateLien(index,"filingNumber",e.target.value)} /></Field><Field label="Status"><Input value={lien.status} onChange={(e) => updateLien(index,"status",e.target.value)} /></Field><Field label="Expires on"><Input type="date" value={lien.expiresOn} onChange={(e) => updateLien(index,"expiresOn",e.target.value)} /></Field><div className="flex items-end"><Button type="button" variant="outline" size="sm" onClick={() => deleteLien(index)}>Remove lien</Button></div></div>)}
                </section>}
                <Field label="Review notes"><Textarea rows={3} value={draft.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Record what was reviewed and any limitations." /></Field>
                <EvidencePicker documents={matches} categories={categories} selected={draft.documentIds || []} onToggle={toggleDocument} onUpload={onUpload} onDownload={onDownload} />
                <div className="flex flex-wrap gap-2 border-t border-[var(--ff-backoffice-line)] pt-3"><NeuButton type="submit" disabled={recordMutation.isPending || patchMutation.isPending} className="min-h-9 px-3 text-xs"><Save className="h-3.5 w-3.5" />{record ? "Save draft" : "Create record"}</NeuButton><Button type="button" variant="outline" size="sm" onClick={() => { setEditing(false); if (!record) setDraft(freshDraft(kind)); }}>Cancel</Button></div>
              </form> : record && <div className="space-y-4">
                <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                  <ReadField label="Jurisdiction" value={record.jurisdiction} /><ReadField label="Formation state" value={record.formationState} /><ReadField label="Debtor address" value={record.debtorAddress} />
                  <ReadField label="Secured party" value={record.securedParty} /><ReadField label="Secured-party address" value={record.securedPartyAddress} /><ReadField label="Registration number" value={record.registrationNumber} />
                  <ReadField label="Registration status" value={record.registrationStatus} /><ReadField label="Good standing" value={record.goodStanding} /><ReadField label="Finding" value={record.finding?.replaceAll("_", " ")} />
                  <ReadField label="Filing number" value={record.filingNumber} /><ReadField label="Filed on" value={dateLabel(record.filedOn)} /><ReadField label="Expires on" value={dateLabel(record.expiresOn)} />
                  <ReadField label="Observed on" value={dateLabel(record.observedOn)} /><ReadField label="Source URL" value={record.sourceUrl} />
                </div>
                {!!record.collateral && <ReadField label="Collateral" value={record.collateral} />}
                {!!record.amendmentDetails && <ReadField label="Filing details" value={record.amendmentDetails} />}
                {!!record.liens?.length && <div className="space-y-2"><p className="text-[9px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">Recorded liens</p>{record.liens.map((lien, i) => <div key={i} className="grid gap-1 border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-2 text-[10px] sm:grid-cols-2"><span>Debtor: {lien.debtorName || "—"}</span><span>Secured party: {lien.securedParty || "—"}</span><span>Filing: {lien.filingNumber || "—"}</span><span>Status / expiry: {lien.status || "—"} · {dateLabel(lien.expiresOn)}</span></div>)}</div>}
                {!!record.notes && <ReadField label="Notes" value={record.notes} />}
                <EvidencePicker documents={matches} categories={categories} selected={record.documentIds || []} onToggle={() => undefined} onUpload={onUpload} onDownload={onDownload} readOnly />
                {record.supersededBy && <p className="border-l-2 border-[var(--ff-backoffice-line-strong)] bg-[var(--ff-backoffice-panel-raised)] p-2 text-[10px] text-[var(--ff-backoffice-muted)]">Superseded by record {record.supersededBy}. Expiration alert is suppressed for this predecessor.</p>}
                {record.expiresOn && !record.supersededBy && <p className="border-l-2 border-[var(--ff-backoffice-warning)] bg-[var(--ff-backoffice-panel-raised)] p-2 text-[10px] text-[var(--ff-backoffice-warning)]">Deadline recorded: {dateLabel(record.expiresOn)}. Track continuation/expiration outside this workspace as required.</p>}
                {((record.kind === "ucc" && record.status === "reviewed" && record.type === "ucc_search" && record.finding === "liens_found" && record.liens.some((lien) => !!lien.expiresOn)) || (record.kind === "ucc" && record.status === "confirmed_externally" && record.type !== "ucc_search" && !!record.expiresOn && !record.supersededBy)) && <p className="border-l-2 border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)] p-2 text-[10px] text-[var(--ff-backoffice-copy)]">Calendar expiration reminders are managed automatically for this dated review (90, 30, and 0 days). Overdue thresholds are coalesced; superseded filing reminders are cancelled.</p>}
                <WorkflowActions record={record} canApprove={canApprove} busy={patchMutation.isPending} note={actionNote} setNote={setActionNote} reference={reference} setReference={setReference} documents={matches} categories={categories} onUpload={onUpload} actionDocumentIds={actionDocumentIds} setActionDocumentIds={setActionDocumentIds} filedOn={actionFiledOn} setFiledOn={setActionFiledOn} expiresOn={actionExpiresOn} setExpiresOn={setActionExpiresOn} onAction={perform} />
                <section className="border-t border-[var(--ff-backoffice-line)] pt-3"><div className="mb-2 flex items-center justify-between"><h4 className="text-[10px] font-bold uppercase tracking-wider">Complete record history</h4>{historyQuery.isFetching && <span className="text-[9px] text-[var(--ff-backoffice-muted)]">Loading…</span>}</div>
                  {historyQuery.error ? <div role="alert" className="flex items-center justify-between text-xs text-[var(--ff-backoffice-danger)]"><span>{(historyQuery.error as Error).message}</span><Button size="sm" variant="outline" onClick={() => void historyQuery.refetch()}>Retry</Button></div> : historyQuery.data?.items.length ? <><ol className="space-y-2">{historyQuery.data.items.map((event) => <li key={event.id} className="grid grid-cols-[1fr_auto] gap-2 border-l border-[var(--ff-backoffice-line-strong)] pl-3 text-[10px]"><div><p className="font-semibold">{event.action.replaceAll("_", " ")} <span className="font-normal text-[var(--ff-backoffice-muted)]">by {event.actorName}</span></p>{event.note && <p className="mt-1 whitespace-pre-wrap text-[var(--ff-backoffice-muted)]">{event.note}</p>}{event.record && <details className="mt-1"><summary className="cursor-pointer text-[9px] text-[var(--ff-backoffice-cyan)]">View record snapshot</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-2 text-[9px]">{JSON.stringify(event.record, null, 2)}</pre></details>}</div><time className="text-[9px] text-[var(--ff-backoffice-muted)]">{new Date(event.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></li>)}</ol><div className="mt-2 flex items-center justify-end gap-2 text-[9px] text-[var(--ff-backoffice-muted)]"><Button size="sm" variant="outline" disabled={historyPage <= 1} onClick={() => setHistoryPage((p) => p - 1)}>Previous</Button><span>Page {historyPage} of {Math.max(1, Math.ceil(historyQuery.data.total / historyQuery.data.pageSize))}</span><Button size="sm" variant="outline" disabled={historyPage * historyQuery.data.pageSize >= historyQuery.data.total} onClick={() => setHistoryPage((p) => p + 1)}>Next</Button></div></> : <p className="text-[10px] text-[var(--ff-backoffice-muted)]">No history events recorded.</p>}
                </section>
              </div>}
            </div>}
          </div>}
        </main>
      </div>
      <DialogFooter className="border-t border-[var(--ff-backoffice-line)] px-5 py-3"><p className="mr-auto text-[9px] text-[var(--ff-backoffice-muted)]">Manual preparation only · no automated filing or paid-provider search</p><Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Close</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-1"><Label className="text-[9px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">{label}</Label>{children}</div>;
}
function ReadField({ label, value }: { label: string; value?: string | null }) {
  return <div className="min-w-0 border-b border-dotted border-[var(--ff-backoffice-line)] pb-1.5"><p className="text-[9px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">{label}</p><p className="mt-0.5 break-words text-[11px] text-[var(--ff-backoffice-copy)]">{value || "Not recorded"}</p></div>;
}
function EvidencePicker({ documents, categories, selected, onToggle, onUpload, onDownload, readOnly = false }: { documents: any[]; categories: string[]; selected: number[]; onToggle: (id: number) => void; onUpload: Props["onUpload"]; onDownload: Props["onDownload"]; readOnly?: boolean }) {
  const [uploadError, setUploadError] = useState("");
  return <section className="space-y-2 border-t border-[var(--ff-backoffice-line)] pt-3">
    <div><h4 className="text-[10px] font-bold uppercase tracking-wider">Supporting evidence</h4><p className="mt-0.5 text-[9px] text-[var(--ff-backoffice-muted)]">Evidence is linked to existing carrier documents. Manual records are not independently verified.</p></div>
    {uploadError && <p role="alert" className="text-[10px] text-[var(--ff-backoffice-danger)]">{uploadError}</p>}
    <div className="grid gap-2 sm:grid-cols-2">{categories.map((category) => <label key={category} className="flex cursor-pointer items-center justify-between gap-2 border border-dashed border-[var(--ff-backoffice-line-strong)] bg-[var(--ff-backoffice-panel-raised)] px-2.5 py-2 text-[10px]">
      <span className="flex items-center gap-2"><UploadCloud className="h-3.5 w-3.5 text-[var(--ff-backoffice-cyan)]" />Upload {category}</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.heic,.heif" disabled={readOnly} className="max-w-[145px] text-[9px]" onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (file) { setUploadError(""); try { await onUpload(category, file); } catch (error) { setUploadError((error as Error).message || "Upload failed"); } finally { input.value = ""; } } }} />
    </label>)}</div>
    {documents.length ? <div className="max-h-36 space-y-1 overflow-y-auto border border-[var(--ff-backoffice-line)] p-2">{documents.map((doc) => { const id = Number(doc.id); const checked = selected.includes(id); return <div key={doc.id} className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={checked} disabled={readOnly || (!checked && selected.length >= 30)} onChange={() => onToggle(id)} aria-label={`Attach ${doc.originalName || doc.filename}`} /><FileText className="h-3 w-3 shrink-0 text-[var(--ff-backoffice-muted)]" /><span className="min-w-0 flex-1 truncate">{doc.originalName || doc.filename}</span><span className="text-[8px] text-[var(--ff-backoffice-muted)]">{doc.documentCategory || doc.documentType || "Document"}</span><Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[9px]" onClick={() => onDownload(doc)}>Open</Button></div>; })}</div> : <p className="text-[10px] text-[var(--ff-backoffice-muted)]">No carrier documents available yet.</p>}
    {!readOnly && <p className="text-[9px] text-[var(--ff-backoffice-muted)]">{selected.length} document{selected.length === 1 ? "" : "s"} linked</p>}
  </section>;
}
function WorkflowActions({ record, canApprove, busy, note, setNote, reference, setReference, documents, categories, onUpload, actionDocumentIds, setActionDocumentIds, filedOn, setFiledOn, expiresOn, setExpiresOn, onAction }: {
  record: LegalRecord;
  canApprove: boolean;
  busy: boolean;
  note: string;
  setNote: (value: string) => void;
  reference: string;
  setReference: (value: string) => void;
  documents: any[];
  categories: string[];
  onUpload: Props["onUpload"];
  actionDocumentIds: number[];
  setActionDocumentIds: (ids: number[]) => void;
  filedOn: string;
  setFiledOn: (value: string) => void;
  expiresOn: string;
  setExpiresOn: (value: string) => void;
  onAction: (action: string) => void;
}) {
  const isFiling = !["ucc_search", "corporate_verification"].includes(record.type);
  const hasWorkflow = ["draft", "approved", "submitted_externally"].includes(record.status);
  return <section className="space-y-2 border-t border-[var(--ff-backoffice-line)] pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-wider">Review workflow</p><p className="text-[9px] text-[var(--ff-backoffice-muted)]">{record.status !== "draft" ? "Reviewed findings are final; corrections require a new record." : isFiling ? "Approval authorizes preparation only; it does not submit a filing." : "A manager can mark this evidence review as reviewed."}</p></div>{record.status === "draft" && canApprove && (isFiling ? <NeuButton disabled={busy} onClick={() => onAction("approve")} className="min-h-8 px-2.5 text-[10px]"><ShieldCheck className="h-3 w-3" />Approve preparation</NeuButton> : <NeuButton disabled={busy} onClick={() => onAction("review")} className="min-h-8 px-2.5 text-[10px]"><Check className="h-3 w-3" />Mark reviewed</NeuButton>)}</div>
    {hasWorkflow && canApprove && <div className="grid gap-2 sm:grid-cols-2"><Field label="External reference (required for external status)"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Reference / confirmation ID" /></Field><Field label="Action note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={["approved", "submitted_externally"].includes(record.status) ? "Required for external status updates" : "Optional context for the audit trail"} /></Field></div>}
    {canApprove && ["approved", "submitted_externally"].includes(record.status) && <div className="space-y-3 border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-3">
      <div><p className="text-[9px] font-bold uppercase tracking-wider">External action evidence & dates</p><p className="mt-0.5 text-[9px] text-[var(--ff-backoffice-muted)]">New evidence is added to the existing record links. Enter dates only when supported by the actual filing receipt; a future filed date cannot be confirmed.</p></div>
      <ActionEvidencePicker documents={documents} linkedIds={record.documentIds || []} selectedIds={actionDocumentIds} onChange={setActionDocumentIds} onUpload={onUpload} categories={categories} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={record.status === "submitted_externally" ? "Actual filed on (confirmation)" : "Filed on (optional submission metadata)"}><Input type="date" value={filedOn} onChange={(e) => setFiledOn(e.target.value)} /></Field>
        <Field label={record.type === "ucc3_termination" ? "Expires on (not required for termination)" : record.status === "submitted_externally" ? "Actual expires on (confirmation)" : "Expires on (optional submission metadata)"}><Input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></Field>
      </div>
    </div>}
    {canApprove && <div className="flex flex-wrap gap-1.5">
      {record.status === "approved" && <NeuButton disabled={busy} onClick={() => onAction("record_submission")} className="min-h-8 px-2.5 text-[10px]">Record external submission</NeuButton>}
      {record.status === "submitted_externally" && <NeuButton disabled={busy} onClick={() => onAction("record_confirmation")} className="min-h-8 px-2.5 text-[10px]"><Check className="h-3 w-3" />Record external confirmation</NeuButton>}
      {["draft","approved","submitted_externally"].includes(record.status) && <Button disabled={busy} variant="outline" size="sm" onClick={() => onAction("reject")}>Reject</Button>}
    </div>}
    {!canApprove && <p className="text-[9px] text-[var(--ff-backoffice-muted)]">Manager or administrator permission is required for review, approval, and external status updates.</p>}
    <p className="text-[9px] text-[var(--ff-backoffice-muted)]">Submission and confirmation are staff-recorded external events; this workspace does not file or verify them.</p>
  </section>;
}

function ActionEvidencePicker({ documents, linkedIds, selectedIds, onChange, onUpload, categories }: {
  documents: any[];
  linkedIds: number[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  onUpload: Props["onUpload"];
  categories: string[];
}) {
  const [uploadError, setUploadError] = useState("");
  const toggle = (id: number) => onChange(selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]);
  return <div className="space-y-2">
    <p className="text-[9px] text-[var(--ff-backoffice-muted)]">{linkedIds.length} evidence document{linkedIds.length === 1 ? "" : "s"} already linked; selected documents will be added to this record.</p>
    {documents.length ? <div className="max-h-32 space-y-1 overflow-y-auto border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] p-2">{documents.map((doc) => {
      const id = Number(doc.id);
      const alreadyLinked = linkedIds.includes(id);
      const selected = selectedIds.includes(id);
      return <label key={doc.id} className="flex items-center gap-2 text-[10px]">
        <input type="checkbox" checked={alreadyLinked || selected} disabled={alreadyLinked || (!selected && selectedIds.length >= 30)} onChange={() => toggle(id)} aria-label={`${alreadyLinked ? "Already linked" : "Add"} ${doc.originalName || doc.filename}`} />
        <FileText className="h-3 w-3 shrink-0 text-[var(--ff-backoffice-muted)]" />
        <span className="min-w-0 flex-1 truncate">{doc.originalName || doc.filename}</span>
        <span className="text-[8px] text-[var(--ff-backoffice-muted)]">{alreadyLinked ? "Linked" : selected ? "Will attach" : doc.documentCategory || doc.documentType || "Document"}</span>
      </label>;
    })}</div> : <p className="text-[10px] text-[var(--ff-backoffice-muted)]">No carrier documents are available to attach.</p>}
    {uploadError && <p role="alert" className="text-[10px] text-[var(--ff-backoffice-danger)]">{uploadError}</p>}
    <div className="grid gap-1 sm:grid-cols-2">{categories.map((category) => <label key={category} className="flex items-center gap-2 text-[9px] text-[var(--ff-backoffice-cyan)]"><UploadCloud className="h-3 w-3" /><span>Upload {category}</span><input type="file" className="min-w-0 flex-1 text-[8px]" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.heic,.heif" onChange={async (e) => { const input = e.currentTarget; const file = input.files?.[0]; if (file) { setUploadError(""); try { await onUpload(category, file); } catch (error) { setUploadError((error as Error).message || "Upload failed"); } finally { input.value = ""; } } }} /></label>)}</div>
  </div>;
}

export default CarrierLegalReview;
