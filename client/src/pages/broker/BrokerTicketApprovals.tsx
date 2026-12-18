import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileCheck2,
  FileText,
  Lock,
  RotateCcw,
  Search,
} from "lucide-react";
import {
  SplitScreenTicketReview,
  type ReviewFormPayload,
  type SplitScreenTicketData,
} from "@/components/portal/SplitScreenTicketReview";
import {
  brokerJson,
  brokerKeys,
  brokerRequest,
  useBrokerTicketDetail,
  useBrokerTicketSubmissions,
} from "./useBrokerPortal";
import { formatBillingMethod } from "@/lib/portal-labels";

function fmtMoney(v: string | number | null | undefined) {
  const n = Number(v ?? 0);
  return Number.isFinite(n)
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)
    : "$0.00";
}

function statusPill(status: string, approvalStatus: string, isLocked: boolean) {
  if (isLocked || status === "funded" || status === "finalized") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
        <Lock className="h-3 w-3" /> Finalized
      </span>
    );
  }
  if (approvalStatus === "approved") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
        <CheckCircle2 className="h-3 w-3" /> Approved
      </span>
    );
  }
  if (approvalStatus === "correction_requested") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
        <RotateCcw className="h-3 w-3" /> Corrections Requested
      </span>
    );
  }
  if (approvalStatus === "rejected" || status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
      <Clock3 className="h-3 w-3" /> Pending Review
    </span>
  );
}

export function BrokerTicketApprovals({ csrfToken }: { csrfToken: string }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const listQuery = useBrokerTicketSubmissions(status, search, page, true);
  const detailQuery = useBrokerTicketDetail(selectedId, selectedId !== null);

  const reviewMutation = useMutation({
    mutationFn: async ({ id, action, payload }: { id: number; action: string; payload: ReviewFormPayload }) => {
      return brokerRequest<SplitScreenTicketData>(
        `/api/broker/ticket-submissions/${id}/review`,
        brokerJson("POST", { action, ...payload }, csrfToken),
      );
    },
    onSuccess: (updated, vars) => {
      setActionError(null);
      setNotice(
        vars.action === "approve"
          ? "Ticket approved and submitted to Trucking Pros Financial."
          : vars.action === "request_corrections"
            ? "Correction request sent to the carrier."
            : vars.action === "reject"
              ? "Ticket rejected."
              : "Changes saved.",
      );
      qc.setQueryData(brokerKeys.ticketDetail(updated.id), updated);
      qc.invalidateQueries({ queryKey: ["broker-portal", "tickets"] });
    },
    onError: (err: any) => {
      setActionError(err?.message || "Could not save review action.");
    },
  });

  const adjustMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: number; reason: string }) => {
      return brokerRequest<{ message: string }>(
        `/api/broker/ticket-submissions/${id}/adjustment-request`,
        brokerJson("POST", { reason }, csrfToken),
      );
    },
    onSuccess: res => {
      setNotice(res.message);
      if (selectedId) qc.invalidateQueries({ queryKey: brokerKeys.ticketDetail(selectedId) });
    },
    onError: (err: any) => setActionError(err?.message || "Could not submit adjustment request."),
  });

  const data = listQuery.data;
  const summary = data?.summary ?? {
    pendingCount: 0,
    approvedCount: 0,
    correctionCount: 0,
    lockedCount: 0,
    totalPendingAmount: "0.00",
  };
  const items: any[] = data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / 15));

  if (selectedId !== null && detailQuery.data) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setActionError(null);
              setNotice(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Back to Ticket Queue
          </button>
          {notice && (
            <span className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200">
              {notice}
            </span>
          )}
        </div>

        <SplitScreenTicketReview
          mode="broker"
          ticket={detailQuery.data}
          isSubmitting={reviewMutation.isPending || adjustMutation.isPending}
          error={actionError}
          onAction={(action, payload) => reviewMutation.mutate({ id: selectedId, action, payload })}
          onPostFundingRequest={reason => adjustMutation.mutate({ id: selectedId, reason })}
          onClose={() => setSelectedId(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="bp-heading-row">
        <div>
          <div className="bp-eyebrow">Carrier Ticket Review</div>
          <h1 className="bp-title">Ticket Approvals & Corrections</h1>
          <p className="bp-lede">
            Review original carrier tickets side-by-side, verify hours, rates, fees, and surcharges, and approve directly to Trucking Pros Financial.
          </p>
        </div>
      </div>

      {/* Compact Arctic KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Pending Approvals</div>
          <div className="mt-1 text-2xl font-bold text-white">{summary.pendingCount}</div>
          <div className="text-xs text-slate-300">{fmtMoney(summary.totalPendingAmount)} awaiting review</div>
        </div>
        <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Approved</div>
          <div className="mt-1 text-2xl font-bold text-sky-300">{summary.approvedCount}</div>
          <div className="text-xs text-slate-300">Submitted to Trucking Pros Financial</div>
        </div>
        <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Corrections Open</div>
          <div className="mt-1 text-2xl font-bold text-amber-300">{summary.correctionCount}</div>
          <div className="text-xs text-slate-300">Returned to carriers</div>
        </div>
        <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Finalized & Locked</div>
          <div className="mt-1 text-2xl font-bold text-emerald-300">{summary.lockedCount ?? summary.fundedCount ?? 0}</div>
          <div className="text-xs text-slate-300">Completed tickets</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: "All Tickets" },
            { id: "pending", label: "Pending Approval" },
            { id: "approved", label: "Approved" },
            { id: "correction_requested", label: "Corrections" },
            { id: "finalized", label: "Finalized" },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setStatus(tab.id);
                setPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                status === tab.id
                  ? "bg-sky-500/20 text-sky-200 border border-sky-400/50"
                  : "text-slate-300 hover:bg-slate-800 border border-transparent"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search ticket #, invoice #, driver..."
            className="w-full rounded-lg border border-slate-600 bg-[#081422] py-1.5 pl-8 pr-3 text-xs text-white"
          />
        </div>
      </div>

      {/* 15-Row Paginated Table */}
      <div className="overflow-hidden rounded-xl border border-slate-700/80 bg-[#0d1c2e]">
        {listQuery.isLoading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading carrier ticket submissions...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <FileCheck2 className="mx-auto mb-2 h-8 w-8 text-slate-500" />
            <p className="text-sm font-semibold text-white">No ticket submissions in this queue</p>
            <p className="mt-1 text-xs text-slate-400">Carrier-submitted tickets assigned to your company will appear here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-700/80 bg-[#081422] text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Carrier / Ticket</th>
                  <th className="px-4 py-3">Billing</th>
                  <th className="px-4 py-3 text-right">Net Amount</th>
                  <th className="px-4 py-3">Docs</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {items.map(item => (
                  <tr key={item.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{item.carrierName}</div>
                      <div className="text-[11px] text-slate-400">
                        Ticket #{item.loadNumber || "—"} {item.invoiceNumber ? `· Inv ${item.invoiceNumber}` : ""}
                        {item.revisionNumber > 1 ? ` · Rev ${item.revisionNumber}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-200">
                      {item.billingMethod === "hourly"
                        ? `${item.hoursWorked ?? "—"} hrs × ${fmtMoney(item.hourlyRate)}`
                        : formatBillingMethod(item.billingMethod)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-white">
                      {fmtMoney(item.netAmount ?? item.amount)}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      <span className="inline-flex items-center gap-1">
                        <FileText className="h-3.5 w-3.5 text-sky-300" /> {item.documentCount}
                      </span>
                    </td>
                    <td className="px-4 py-3">{statusPill(item.status, item.brokerApprovalStatus, item.isLocked)}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(item.id);
                          setActionError(null);
                          setNotice(null);
                        }}
                        className="rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                      >
                        {item.isLocked ? "View" : "Review Ticket"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 15-record pagination footer */}
        {data && data.total > 15 && (
          <div className="flex items-center justify-between border-t border-slate-800 px-4 py-2.5 text-xs text-slate-300">
            <span>
              Page {page} of {totalPages} ({data.total} tickets)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="rounded border border-slate-700 px-2 py-1 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-700 px-2 py-1 disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
