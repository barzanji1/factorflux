import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CompressionInfo } from "@/components/documents/compression-info";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Pencil,
  ReceiptText,
  Search,
} from "lucide-react";
import PortalLayout from "@/components/layout/portal-layout";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  SplitScreenTicketReview,
  type ReviewFormPayload,
  type SplitScreenTicketData,
} from "@/components/portal/SplitScreenTicketReview";

interface PortalUser { id: number; status: string; }
interface Doc { id: number; documentType: string; originalName: string; size?: number; mimeType?: string; originalSize?: number; compressedSize?: number; }
interface FundingReceipt { receiptNo: string; version: number; fundedAt?: string | null; createdAt?: string | null; paymentReference?: string | null; }
interface Submission {
  id: number; invoiceNumber?: string; loadNumber?: string; brokerName?: string;
  amount?: string; netAmount?: string; billingMethod?: string; hoursWorked?: string; hourlyRate?: string;
  paymentType?: string; status: string; fundingStatus?: string; brokerApprovalStatus?: string;
  brokerNotes?: string; notes?: string; revisionNumber?: number; lockedAt?: string | null;
  submittedAt?: string; documents?: Doc[]; receipts?: FundingReceipt[];
}

const STATUS_BADGE: Record<string, JSX.Element> = {
  draft:                <Badge className="bg-slate-200 text-slate-700 border-0">Draft</Badge>,
  submitted:            <Badge className="bg-blue-100 text-blue-700 border-0">Submitted</Badge>,
  under_review:         <Badge className="bg-amber-100 text-amber-700 border-0">Under Review</Badge>,
  correction_requested: <Badge className="bg-orange-100 text-orange-800 border-0">Corrections Requested</Badge>,
  approved:             <Badge className="bg-emerald-100 text-emerald-700 border-0">Approved</Badge>,
  funded:               <Badge className="bg-purple-100 text-purple-700 border-0">Funded & Locked</Badge>,
  rejected:             <Badge className="bg-red-100 text-red-700 border-0">Rejected</Badge>,
};

const DOC_LABEL: Record<string, string> = {
  rate_confirmation: "Rate Conf.",
  bol: "BOL",
  lumper_receipt: "Lumper",
  other: "Other",
};

const PAGE_SIZE = 15;

export default function PortalSubmissions() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [activeSubmissionId, setActiveSubmissionId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: me } = useQuery<PortalUser>({ queryKey: ["/api/portal/me"], retry: false });
  const { data: submissions = [], isLoading } = useQuery<Submission[]>({
    queryKey: ["/api/portal/submissions"],
    enabled: !!me,
  });

  const { data: workflowDetail, isLoading: loadingDetail } = useQuery<SplitScreenTicketData>({
    queryKey: ["/api/portal/submissions", activeSubmissionId, "workflow"],
    queryFn: async () => {
      const res = await fetch(`/api/portal/submissions/${activeSubmissionId}/workflow`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Failed to load ticket");
      const raw = await res.json();
      return {
        ...raw,
        documents: (raw.documents ?? []).map((d: any) => ({
          ...d,
          viewUrl: `/api/portal/submissions/${raw.id}/documents/${d.id}/view`,
          downloadUrl: `/api/portal/submissions/${raw.id}/documents/${d.id}/download`,
        })),
      };
    },
    enabled: activeSubmissionId !== null && !!me,
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, action, payload }: { id: number; action: string; payload: ReviewFormPayload }) => {
      const res = await fetch(`/api/portal/submissions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...payload,
          correctionReason: payload.reason,
          action: action === "resubmit" ? "resubmit" : "save_changes",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || "Could not update submission");
      return body;
    },
    onSuccess: (_, vars) => {
      setActionError(null);
      setNotice(vars.action === "resubmit" ? "Submission updated and resubmitted to FactorFlux." : "Changes saved.");
      qc.invalidateQueries({ queryKey: ["/api/portal/submissions"] });
      qc.invalidateQueries({ queryKey: ["/api/portal/submissions", vars.id, "workflow"] });
    },
    onError: (err: any) => setActionError(err?.message || "Could not save changes."),
  });

  const adjustMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason: string }) => {
      const res = await fetch(`/api/portal/submissions/${id}/adjustment-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ reason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || "Could not submit adjustment request");
      return body;
    },
    onSuccess: (res, vars) => {
      setActionError(null);
      setNotice(res.message || "Adjustment request submitted for staff review.");
      qc.invalidateQueries({ queryKey: ["/api/portal/submissions", vars.id, "workflow"] });
    },
    onError: (err: any) => setActionError(err?.message || "Could not submit adjustment request."),
  });

  useEffect(() => {
    if (!me) setLocation("/portal/login");
  }, [me, setLocation]);

  const kpis = useMemo(() => {
    const editable = submissions.filter(s => s.status !== "funded" && s.fundingStatus !== "funded" && !s.lockedAt).length;
    const corrections = submissions.filter(s => s.status === "correction_requested" || s.brokerApprovalStatus === "correction_requested").length;
    const funded = submissions.filter(s => s.status === "funded" || s.fundingStatus === "funded" || Boolean(s.lockedAt)).length;
    const totalAmount = submissions.reduce((sum, s) => sum + (Number(s.netAmount ?? s.amount ?? 0) || 0), 0);
    return { editable, corrections, funded, totalAmount };
  }, [submissions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...submissions]
      .sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime())
      .filter(s => {
        if (statusFilter !== "all" && s.status !== statusFilter) return false;
        if (q) {
          const hay = `${s.invoiceNumber ?? ""} ${s.loadNumber ?? ""} ${s.brokerName ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [submissions, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (activeSubmissionId !== null) {
    return (
      <PortalLayout>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveSubmissionId(null);
                setActionError(null);
                setNotice(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Back to My Submissions
            </button>
            {notice && (
              <span className="rounded-lg bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                {notice}
              </span>
            )}
          </div>

          {loadingDetail || !workflowDetail ? (
            <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-blue-500" /></div>
          ) : (
            <SplitScreenTicketReview
              mode="carrier"
              ticket={workflowDetail}
              isSubmitting={updateMutation.isPending || adjustMutation.isPending}
              error={actionError}
              onAction={(action, payload) => updateMutation.mutate({ id: activeSubmissionId, action, payload })}
              onPostFundingRequest={reason => adjustMutation.mutate({ id: activeSubmissionId, reason })}
              onClose={() => setActiveSubmissionId(null)}
            />
          )}
        </div>
      </PortalLayout>
    );
  }

  return (
    <PortalLayout>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">My Submissions</h1>
            <p className="text-slate-500 text-sm mt-0.5">
              Edit and resubmit open tickets, review broker/agent feedback, and track funded settlements.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLocation("/portal/submit")}
            className="rounded-xl bg-[#0e2238] px-4 py-2 text-xs font-bold text-white hover:bg-[#15314f]"
          >
            + Submit New Ticket
          </button>
        </div>

        {/* Compact Arctic KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5 text-white">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Open / Editable</div>
            <div className="mt-1 text-2xl font-bold">{kpis.editable}</div>
            <div className="text-xs text-slate-300">Eligible for updates</div>
          </div>
          <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5 text-white">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Corrections Needed</div>
            <div className="mt-1 text-2xl font-bold text-amber-300">{kpis.corrections}</div>
            <div className="text-xs text-slate-300">Action requested</div>
          </div>
          <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5 text-white">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Funded & Locked</div>
            <div className="mt-1 text-2xl font-bold text-emerald-300">{kpis.funded}</div>
            <div className="text-xs text-slate-300">Financially locked</div>
          </div>
          <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5 text-white">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Total Submitted</div>
            <div className="mt-1 text-2xl font-bold text-sky-300">
              ${kpis.totalAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="text-xs text-slate-300">{submissions.length} records</div>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap gap-1.5">
            {["all", "submitted", "under_review", "correction_requested", "approved", "funded", "rejected"].map(st => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                  statusFilter === st ? "bg-[#0d1c2e] text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {st.replaceAll("_", " ")}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search invoice #, load #, broker..."
              className="w-full rounded-lg border border-slate-300 py-1 pl-8 pr-3 text-xs text-slate-800"
            />
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-blue-500" /></div>
        ) : paged.length === 0 ? (
          <Card className="rounded-2xl">
            <CardContent className="py-12 text-center">
              <FileText className="h-10 w-10 text-slate-300 mx-auto mb-3" />
              <p className="font-medium text-slate-600">No submissions match your filter</p>
              <p className="text-sm text-slate-400 mt-1">Submit your first ticket or adjust your search filters.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {paged.map((s) => {
              const isLocked = s.status === "funded" || s.fundingStatus === "funded" || Boolean(s.lockedAt);
              return (
                <Card key={s.id} className="rounded-2xl overflow-hidden">
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 cursor-pointer hover:bg-slate-50 transition-colors"
                    onClick={() => setExpanded(expanded === s.id ? null : s.id)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-blue-50 flex items-center justify-center flex-shrink-0">
                        {isLocked ? <Lock className="h-4 w-4 text-purple-600" /> : <FileText className="h-4 w-4 text-blue-600" />}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 truncate">
                          {s.invoiceNumber ? `Invoice ${s.invoiceNumber}` : s.loadNumber ? `Load #${s.loadNumber}` : `Submission #${s.id}`}
                          {(s.revisionNumber ?? 1) > 1 && (
                            <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                              Rev {s.revisionNumber}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-400">
                          {s.brokerName && `${s.brokerName} · `}
                          {s.billingMethod === "hourly" && s.hoursWorked ? `${s.hoursWorked} hrs × $${s.hourlyRate} · ` : ""}
                          {s.submittedAt ? new Date(s.submittedAt).toLocaleDateString() : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 flex-shrink-0">
                      {(s.netAmount ?? s.amount) && (
                        <span className="text-sm font-bold text-slate-800">
                          ${parseFloat(s.netAmount ?? s.amount ?? "0").toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                      {STATUS_BADGE[s.status] ?? <Badge variant="outline">{s.status}</Badge>}
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setActiveSubmissionId(s.id);
                          setActionError(null);
                          setNotice(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {isLocked ? <Eye className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
                        {isLocked ? "View / Adjust" : "Open / Edit"}
                      </button>
                      {expanded === s.id ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                    </div>
                  </div>

                  {expanded === s.id && (
                    <div className="border-t border-slate-100 px-4 py-4 bg-slate-50 space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                        <div><p className="text-xs text-slate-400">Load / Ticket #</p><p className="font-medium text-slate-700">{s.loadNumber || "—"}</p></div>
                        <div><p className="text-xs text-slate-400">Invoice #</p><p className="font-medium text-slate-700">{s.invoiceNumber || "—"}</p></div>
                        <div><p className="text-xs text-slate-400">Record State</p><p className="font-medium text-slate-700">{isLocked ? "Funded & Locked" : "Editable"}</p></div>
                        <div><p className="text-xs text-slate-400">Submitted</p><p className="font-medium text-slate-700">{s.submittedAt ? new Date(s.submittedAt).toLocaleDateString() : "—"}</p></div>
                      </div>

                      {s.brokerNotes && (
                        <NeuNotice severity="ack" className="text-sm">
                          <span className="font-semibold">Broker Feedback: </span>{s.brokerNotes}
                        </NeuNotice>
                      )}

                      {s.notes && (
                        <NeuNotice severity="ack" className="text-sm">
                          <span className="font-semibold">Note from TPF: </span>{s.notes}
                        </NeuNotice>
                      )}

                      {s.documents && s.documents.length > 0 && (
                        <div>
                          <p className="text-xs font-semibold text-slate-500 mb-2">Attached Documents</p>
                          <div className="space-y-1.5">
                            {s.documents.map((doc) => (
                              <div key={doc.id} className="flex items-center gap-2 rounded-lg bg-white border border-slate-200 px-3 py-2">
                                <FileText className="h-4 w-4 text-blue-500 flex-shrink-0" />
                                <div className="min-w-0 flex-1"><span className="text-sm text-slate-700 truncate">{doc.originalName}</span><CompressionInfo originalSize={doc.originalSize} compressedSize={doc.compressedSize} /></div>
                                <Badge variant="outline" className="text-[10px] px-1.5">{DOC_LABEL[doc.documentType] || doc.documentType}</Badge>
                                <a href={`/api/portal/submissions/${s.id}/documents/${doc.id}/view`} target="_blank" rel="noreferrer" className="p-1 hover:text-blue-600 text-slate-400" title="View"><Eye className="h-3.5 w-3.5" /></a>
                                <a href={`/api/portal/submissions/${s.id}/documents/${doc.id}/download`} className="p-1 hover:text-blue-600 text-slate-400" title="Download"><Download className="h-3.5 w-3.5" /></a>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {s.status === "funded" && (
                        <div>
                          <p className="text-xs font-semibold text-slate-500 mb-2">Funding Receipts</p>
                          {!s.receipts?.length ? (
                            <p className="rounded-lg bg-white px-3 py-2 text-xs text-slate-400 border border-slate-200">
                              No funding receipt available yet.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {s.receipts.map((receipt) => (
                                <div key={`${receipt.receiptNo}-${receipt.version}`} className="flex items-center gap-2 rounded-lg bg-white border border-slate-200 px-3 py-2">
                                  <ReceiptText className="h-4 w-4 text-violet-500 flex-shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-medium text-slate-700">{receipt.receiptNo} · Version {receipt.version}</p>
                                    <p className="text-xs text-slate-400">
                                      {receipt.createdAt || receipt.fundedAt ? new Date(receipt.createdAt || receipt.fundedAt || "").toLocaleDateString() : "Date unavailable"}
                                      {" · "}{receipt.paymentReference || "Payment reference pending"}
                                    </p>
                                  </div>
                                  <a href={`/api/portal/submissions/${s.id}/receipts/${encodeURIComponent(receipt.receiptNo)}/download?version=${receipt.version}`} target="_blank" rel="noreferrer" className="p-1 text-slate-400 hover:text-blue-600" title="Download funding receipt">
                                    <Download className="h-3.5 w-3.5" />
                                  </a>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              );
            })}

            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                <span>Page {page} of {totalPages} ({filtered.length} submissions)</span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} className="rounded border px-2 py-1 disabled:opacity-40"><ChevronLeft className="h-3.5 w-3.5" /></button>
                  <button type="button" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))} className="rounded border px-2 py-1 disabled:opacity-40"><ChevronRight className="h-3.5 w-3.5" /></button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
