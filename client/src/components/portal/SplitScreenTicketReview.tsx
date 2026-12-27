import { useEffect, useMemo, useState } from "react";
import {
  BILLING_METHODS,
  BILLING_METHOD_META,
  calculatePortalBilling,
  type BillingMethod,
  type SubmissionFieldDiff,
  type SubmissionFinancialSnapshot,
} from "@shared/portal-billing";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  History,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Send,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export interface ReviewDocument {
  id: number;
  documentType: string;
  originalName: string;
  mimeType?: string | null;
  size?: number | null;
  viewUrl: string;
  downloadUrl: string;
}

export interface ReviewRevision {
  id: number;
  revisionNumber: number;
  action: string;
  actorRole: string;
  actorName: string;
  companyName?: string | null;
  reason?: string | null;
  outcome?: string | null;
  changedFields?: SubmissionFieldDiff[];
  previousTotals?: { grossAmount?: string | null; netAmount?: string | null } | null;
  revisedTotals?: { grossAmount?: string | null; netAmount?: string | null } | null;
  createdAt: string;
}

export interface SplitScreenTicketData {
  id: number;
  carrierName?: string | null;
  brokerName?: string | null;
  invoiceNumber?: string | null;
  loadNumber?: string | null;
  invoiceDate?: string | null;
  loadType?: string | null;
  driverName?: string | null;
  billingMethod?: string | null;
  hoursWorked?: string | null;
  hourlyRate?: string | null;
  quantity?: string | null;
  unitRate?: string | null;
  grossAmount?: string | null;
  brokerFeePercent?: string | null;
  brokerFeeFixed?: string | null;
  brokerFeeAmount?: string | null;
  fuelSurchargePercent?: string | null;
  fuelSurchargeFixed?: string | null;
  fuelSurchargeAmount?: string | null;
  netAmount?: string | null;
  amount?: string | null;
  status: string;
  fundingStatus?: string | null;
  brokerApprovalRequired?: boolean;
  brokerApprovalStatus?: string | null;
  brokerNotes?: string | null;
  notes?: string | null;
  revisionNumber: number;
  lastModifiedByRole?: string | null;
  lastModifiedByName?: string | null;
  lastModifiedAt?: string | null;
  isLocked: boolean;
  originalSnapshot?: SubmissionFinancialSnapshot | null;
  diffs?: SubmissionFieldDiff[];
  documents: ReviewDocument[];
  revisions: ReviewRevision[];
}

export interface ReviewFormPayload {
  expectedRevisionNumber: number;
  billingMethod: BillingMethod;
  invoiceDate: string | null;
  hoursWorked: string | null;
  hourlyRate: string | null;
  quantity: string | null;
  unitRate: string | null;
  flatAmount: string | null;
  brokerFeePercent: string;
  brokerFeeFixed: string;
  fuelSurchargePercent: string;
  fuelSurchargeFixed: string;
  reason: string;
}

function fmtMoney(v: string | number | null | undefined) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return "$0.00";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function fmtDateTime(v: string | null | undefined) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

export function SplitScreenTicketReview({
  mode,
  ticket,
  isSubmitting,
  error,
  onAction,
  onPostFundingRequest,
  onClose,
}: {
  mode: "broker" | "carrier" | "staff";
  ticket: SplitScreenTicketData;
  isSubmitting?: boolean;
  error?: string | null;
  onAction?: (action: string, payload: ReviewFormPayload) => void;
  onPostFundingRequest?: (reason: string) => void;
  onClose?: () => void;
}) {
  const readOnly = mode === "staff" || ticket.isLocked;
  const orig = ticket.originalSnapshot;

  // Controlled form state preserved across mobile tab switches
  const [mobileTab, setMobileTab] = useState<"details" | "document" | "history">("details");
  const [billingMethod, setBillingMethod] = useState<BillingMethod>((ticket.billingMethod as BillingMethod) || "flat_rate");
  const [invoiceDate, setInvoiceDate] = useState<string>(ticket.invoiceDate ? String(ticket.invoiceDate).slice(0, 10) : "");
  const [hoursWorked, setHoursWorked] = useState<string>(ticket.hoursWorked ?? "");
  const [hourlyRate, setHourlyRate] = useState<string>(ticket.hourlyRate ?? "");
  const [quantity, setQuantity] = useState<string>(ticket.quantity ?? "");
  const [unitRate, setUnitRate] = useState<string>(ticket.unitRate ?? ticket.grossAmount ?? ticket.amount ?? "");
  const [brokerFeePercent, setBrokerFeePercent] = useState<string>(ticket.brokerFeePercent ?? "0.00");
  const [brokerFeeFixed, setBrokerFeeFixed] = useState<string>(ticket.brokerFeeFixed ?? "0.00");
  const [fuelSurchargePercent, setFuelSurchargePercent] = useState<string>(ticket.fuelSurchargePercent ?? "0.00");
  const [fuelSurchargeFixed, setFuelSurchargeFixed] = useState<string>(ticket.fuelSurchargeFixed ?? "0.00");
  const [reason, setReason] = useState<string>("");
  const [adjustReason, setAdjustReason] = useState<string>("");

  // Document preview state
  const [activeDocId, setActiveDocId] = useState<number | null>(ticket.documents[0]?.id ?? null);
  const [zoom, setZoom] = useState<number>(100);
  const [fullscreen, setFullscreen] = useState<boolean>(false);

  useEffect(() => {
    setBillingMethod(((ticket.billingMethod as BillingMethod) || "flat_rate"));
    setInvoiceDate(ticket.invoiceDate ? String(ticket.invoiceDate).slice(0, 10) : "");
    setHoursWorked(ticket.hoursWorked ?? "");
    setHourlyRate(ticket.hourlyRate ?? "");
    setQuantity(ticket.quantity ?? "");
    setUnitRate(ticket.unitRate ?? ticket.grossAmount ?? ticket.amount ?? "");
    setBrokerFeePercent(ticket.brokerFeePercent ?? "0.00");
    setBrokerFeeFixed(ticket.brokerFeeFixed ?? "0.00");
    setFuelSurchargePercent(ticket.fuelSurchargePercent ?? "0.00");
    setFuelSurchargeFixed(ticket.fuelSurchargeFixed ?? "0.00");
    setReason("");
    setActiveDocId(ticket.documents[0]?.id ?? null);
  }, [ticket.id, ticket.revisionNumber]);

  // Live preview using the exact same shared integer-cent calculator as the server
  const liveCalc = useMemo(() => {
    try {
      return {
        result: calculatePortalBilling({
          billingMethod,
          hoursWorked,
          hourlyRate,
          quantity,
          unitRate,
          flatAmount: unitRate,
          brokerFeePercent,
          brokerFeeFixed,
          fuelSurchargePercent,
          fuelSurchargeFixed,
        }),
        error: null as string | null,
      };
    } catch (err: any) {
      return { result: null, error: err?.message || "Enter valid billing figures" };
    }
  }, [billingMethod, hoursWorked, hourlyRate, quantity, unitRate, brokerFeePercent, brokerFeeFixed, fuelSurchargePercent, fuelSurchargeFixed]);

  const activeDoc = ticket.documents.find(d => d.id === activeDocId) ?? ticket.documents[0] ?? null;
  const isImageDoc = activeDoc?.mimeType?.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(activeDoc?.originalName ?? "");
  const methodMeta = BILLING_METHOD_META[billingMethod] ?? BILLING_METHOD_META.flat_rate;

  const isFieldChanged = (key: keyof SubmissionFinancialSnapshot, currentVal: string | null | undefined) => {
    if (!orig) return false;
    const a = orig[key] == null || orig[key] === "" ? null : String(orig[key]).trim();
    const b = currentVal == null || currentVal === "" ? null : String(currentVal).trim();
    return a !== b;
  };

  const buildPayload = (): ReviewFormPayload => ({
    expectedRevisionNumber: ticket.revisionNumber,
    billingMethod,
    invoiceDate: invoiceDate || null,
    hoursWorked: billingMethod === "hourly" ? hoursWorked : null,
    hourlyRate: billingMethod === "hourly" ? hourlyRate : null,
    quantity: billingMethod === "hourly" || billingMethod === "flat_rate" ? null : quantity,
    unitRate: billingMethod === "hourly" ? null : unitRate,
    flatAmount: billingMethod === "flat_rate" ? unitRate : null,
    brokerFeePercent,
    brokerFeeFixed,
    fuelSurchargePercent,
    fuelSurchargeFixed,
    reason: reason.trim(),
  });

  const leftPanel = (
    <div className="space-y-4">
      {/* Header summary */}
      <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-white">
                {mode === "carrier" ? (ticket.loadNumber ? `Load ${ticket.loadNumber}` : "Load number not recorded") : ticket.invoiceNumber ? `Invoice #${ticket.invoiceNumber}` : `Ticket #${ticket.loadNumber || ticket.id}`}
              </h3>
              <span className="rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                Rev {ticket.revisionNumber}
              </span>
              {ticket.isLocked && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                  <Lock className="h-3 w-3" /> Funded & Locked
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-300">
              {ticket.carrierName ? `Carrier: ${ticket.carrierName} · ` : ""}
              {ticket.brokerName ? `Broker: ${ticket.brokerName} · ` : ""}
              Load / Ticket #{ticket.loadNumber || "—"}
              {ticket.driverName ? ` · Driver: ${ticket.driverName}` : ""}
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              Close
            </button>
          )}
        </div>

        {/* Original submitted summary */}
        {orig && (
          <div className="mt-3 rounded-lg border border-slate-700/70 bg-[#081422] p-3">
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Original Carrier-Submitted Values
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-4">
              <div>
                <span className="text-slate-400">Method:</span>{" "}
                <span className="font-semibold text-slate-100">{orig.billingMethod || "flat_rate"}</span>
              </div>
              {orig.hoursWorked && (
                <div>
                  <span className="text-slate-400">Hours:</span>{" "}
                  <span className="font-semibold text-slate-100">{orig.hoursWorked}</span>
                </div>
              )}
              {orig.hourlyRate && (
                <div>
                  <span className="text-slate-400">Rate:</span>{" "}
                  <span className="font-semibold text-slate-100">{fmtMoney(orig.hourlyRate)}</span>
                </div>
              )}
              <div>
                <span className="text-slate-400">Gross:</span>{" "}
                <span className="font-semibold text-slate-100">{fmtMoney(orig.grossAmount ?? orig.amount)}</span>
              </div>
              <div>
                <span className="text-slate-400">Net:</span>{" "}
                <span className="font-semibold text-emerald-300">{fmtMoney(orig.netAmount ?? orig.amount)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Highlighted diffs if revised */}
      {ticket.diffs && ticket.diffs.length > 0 && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            Changes from Original Submission ({ticket.diffs.length})
          </div>
          <div className="space-y-1">
            {ticket.diffs.map(d => (
              <div key={d.field} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-amber-100">{d.label}</span>
                <span className="font-mono text-amber-200">
                  <span className="line-through opacity-70">{d.originalValue ?? "—"}</span>
                  {" → "}
                  <span className="font-bold text-white">{d.revisedValue ?? "—"}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Editable Billing Fields */}
      <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
            {readOnly ? "Current Financial Breakdown" : "Current Editable Values"}
          </div>
          {billingMethod === "hourly" && (
            <span className="rounded-md border border-sky-400/40 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-200">
              Quarter-hours only: .00, .25, .50, .75
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-200">Billing Method</label>
            <select
              value={billingMethod}
              disabled={readOnly}
              onChange={e => setBillingMethod(e.target.value as BillingMethod)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
            >
              {BILLING_METHODS.map(m => (
                <option key={m} value={m}>
                  {BILLING_METHOD_META[m].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-200">Ticket Date</label>
            <input
              type="date"
              value={invoiceDate}
              disabled={readOnly}
              onChange={e => setInvoiceDate(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
            />
          </div>
        </div>

        {billingMethod === "hourly" ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-200">
                Hours Worked {isFieldChanged("hoursWorked", hoursWorked) && <span className="text-amber-300">• Modified</span>}
              </label>
              <input
                type="number"
                step="0.25"
                min="0.25"
                value={hoursWorked}
                disabled={readOnly}
                onChange={e => setHoursWorked(e.target.value)}
                placeholder="e.g. 21.75"
                className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-200">
                Hourly Rate ($) {isFieldChanged("hourlyRate", hourlyRate) && <span className="text-amber-300">• Modified</span>}
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={hourlyRate}
                disabled={readOnly}
                onChange={e => setHourlyRate(e.target.value)}
                placeholder="e.g. 200.00"
                className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </div>
          </div>
        ) : billingMethod === "flat_rate" ? (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-200">
              Flat Rate Amount ($) {isFieldChanged("grossAmount", unitRate) && <span className="text-amber-300">• Modified</span>}
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={unitRate}
              disabled={readOnly}
              onChange={e => setUnitRate(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-200">{methodMeta.quantityLabel}</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={quantity}
                disabled={readOnly}
                onChange={e => setQuantity(e.target.value)}
                className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-200">{methodMeta.rateLabel}</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={unitRate}
                disabled={readOnly}
                onChange={e => setUnitRate(e.target.value)}
                className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </div>
          </div>
        )}

        {/* Broker Fees & Fuel Surcharges */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-300">Broker Fee (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={brokerFeePercent}
              disabled={readOnly}
              onChange={e => setBrokerFeePercent(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-2.5 py-1.5 text-sm text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-300">Broker Fee ($)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={brokerFeeFixed}
              disabled={readOnly}
              onChange={e => setBrokerFeeFixed(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-2.5 py-1.5 text-sm text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-300">Fuel Surcharge (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={fuelSurchargePercent}
              disabled={readOnly}
              onChange={e => setFuelSurchargePercent(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-2.5 py-1.5 text-sm text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-300">Fuel Surcharge ($)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={fuelSurchargeFixed}
              disabled={readOnly}
              onChange={e => setFuelSurchargeFixed(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-2.5 py-1.5 text-sm text-white disabled:opacity-60"
            />
          </div>
        </div>

        {/* Live Authoritative Totals Summary */}
        {liveCalc.error ? (
          <div className="rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            {liveCalc.error}
          </div>
        ) : liveCalc.result && (
          <div className="rounded-lg border border-slate-700 bg-[#081422] p-3 text-xs space-y-1.5">
            <div className="flex justify-between text-slate-300">
              <span>Gross Ticket Amount</span>
              <span className="font-mono font-semibold text-white">{fmtMoney(liveCalc.result.grossAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Broker Fees</span>
              <span className="font-mono text-rose-300">-{fmtMoney(liveCalc.result.brokerFeeAmount)}</span>
            </div>
            <div className="flex justify-between text-slate-300">
              <span>Fuel Surcharge</span>
              <span className="font-mono text-emerald-300">+{fmtMoney(liveCalc.result.fuelSurchargeAmount)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-700 pt-1.5 text-sm font-bold text-white">
              <span>{mode === "carrier" ? "Load Amount" : "Net Invoice Amount"}</span>
              <span className="font-mono" style={{ color: "var(--ff-user-accent-text, #54D3D2)" }}>
                {fmtMoney(liveCalc.result.netAmount)}
              </span>
            </div>
          </div>
        )}

        {/* Revision notes & Actions */}
        {!readOnly && onAction && (
          <div className="space-y-3 pt-1">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-200">
                Correction / Review Notes <span className="text-slate-400">(required for financial edits, rejections, or correction requests)</span>
              </label>
              <textarea
                rows={2}
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Explain any adjustments to hours, rate, fees, or surcharges..."
                className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-2 text-sm text-white"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-400/40 bg-red-500/15 px-3 py-2 text-xs text-red-200">
                {error}
              </div>
            )}

            {mode === "broker" ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isSubmitting || Boolean(liveCalc.error)}
                  onClick={() => onAction("approve", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold text-[#081a2b] disabled:opacity-50"
                  style={{ backgroundColor: "var(--ff-user-accent, #54D3D2)" }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Approve & Submit to FactorFlux
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || Boolean(liveCalc.error)}
                  onClick={() => onAction("save", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" /> Save Changes
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => onAction("request_corrections", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Request Corrections
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => onAction("reject", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isSubmitting || Boolean(liveCalc.error)}
                  onClick={() => onAction("resubmit", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold text-[#081a2b] disabled:opacity-50"
                  style={{ backgroundColor: "var(--ff-user-accent, #54D3D2)" }}
                >
                  <Send className="h-3.5 w-3.5" /> Resubmit Updated Ticket
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || Boolean(liveCalc.error)}
                  onClick={() => onAction("save_changes", buildPayload())}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" /> Save Changes
                </button>
              </div>
            )}
          </div>
        )}

        {/* Funded Lock Notice + Controlled Adjustment Request */}
        {ticket.isLocked && mode !== "staff" && onPostFundingRequest && (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-200">
              <Lock className="h-3.5 w-3.5" /> Financially Locked Record
            </div>
            <p className="text-xs text-slate-300">
              {mode === "carrier" ? "This load" : "This invoice"} has been funded and cannot be edited directly. If an adjustment is required, submit a controlled adjustment request for TPF staff review.
            </p>
            <textarea
              rows={2}
              value={adjustReason}
              onChange={e => setAdjustReason(e.target.value)}
              placeholder="Describe the requested post-funding adjustment..."
              className="w-full rounded-lg border border-slate-600 bg-[#081422] px-3 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              disabled={isSubmitting || adjustReason.trim().length < 5}
              onClick={() => {
                onPostFundingRequest(adjustReason.trim());
                setAdjustReason("");
              }}
              className="rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-50"
            >
              Submit Adjustment Request
            </button>
          </div>
        )}
      </div>

      {/* Revision History */}
      <div className="rounded-xl border border-slate-700/80 bg-[#0d1c2e] p-4">
        <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
          <History className="h-3.5 w-3.5" /> Revision History ({ticket.revisions.length})
        </div>
        {ticket.revisions.length === 0 ? (
          <p className="text-xs text-slate-400">No revisions recorded yet.</p>
        ) : (
          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {ticket.revisions.map(rev => (
              <div key={rev.id} className="rounded-lg border border-slate-700/70 bg-[#081422] p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    Rev {rev.revisionNumber} · {rev.action.replaceAll("_", " ")}
                  </span>
                  <span className="text-[11px] text-slate-400">{fmtDateTime(rev.createdAt)}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-300">
                  {rev.actorName} ({rev.actorRole}){rev.companyName ? ` · ${rev.companyName}` : ""}
                </div>
                {rev.reason && <p className="mt-1 text-slate-200">Note: {rev.reason}</p>}
                {rev.changedFields && rev.changedFields.length > 0 && (
                  <div className="mt-1 space-y-0.5 border-t border-slate-800 pt-1 text-[11px] text-amber-200">
                    {rev.changedFields.map(cf => (
                      <div key={cf.field}>
                        {cf.label}: {cf.originalValue ?? "—"} → <strong>{cf.revisedValue ?? "—"}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const rightPanel = (
    <div
      className={
        fullscreen
          ? "fixed inset-4 z-50 flex flex-col rounded-2xl border border-slate-600 bg-[#07111e] p-4 shadow-2xl"
          : "flex h-full min-h-[540px] flex-col rounded-xl border border-slate-700/80 bg-[#0a1626] p-3"
      }
    >
      {/* Document toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {ticket.documents.map(doc => (
            <button
              key={doc.id}
              type="button"
              onClick={() => setActiveDocId(doc.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                activeDoc?.id === doc.id
                  ? "bg-sky-500/20 text-sky-200 border border-sky-400/50"
                  : "bg-slate-800/80 text-slate-300 border border-slate-700 hover:text-white"
              }`}
            >
              {doc.documentType.replaceAll("_", " ")} · {doc.originalName.slice(0, 18)}
            </button>
          ))}
        </div>

        {activeDoc && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(50, z - 25))}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center text-xs font-mono text-slate-300">{zoom}%</span>
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(200, z + 25))}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setFullscreen(f => !f)}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
            <a
              href={activeDoc.viewUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title="Open in new tab"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href={activeDoc.downloadUrl}
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title="Download document"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </div>

      {/* Preview surface */}
      <div className="relative flex-1 overflow-auto rounded-lg bg-[#050c16]">
        {!activeDoc ? (
          <div className="flex h-full min-h-[420px] flex-col items-center justify-center text-slate-400">
            <FileText className="mb-2 h-8 w-8 opacity-40" />
            <p className="text-xs">No supporting documents uploaded yet.</p>
          </div>
        ) : isImageDoc ? (
          <div className="flex min-h-[420px] items-start justify-center p-4">
            <img
              src={activeDoc.viewUrl}
              alt={activeDoc.originalName}
              style={{ width: `${zoom}%`, maxWidth: "none" }}
              className="rounded-md shadow-lg"
            />
          </div>
        ) : (
          <iframe
            title={activeDoc.originalName}
            src={activeDoc.viewUrl}
            className="h-full min-h-[540px] w-full border-0"
            style={{ transform: zoom !== 100 ? `scale(${zoom / 100})` : undefined, transformOrigin: "top left" }}
          />
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {/* Mobile tab switcher preserving unsaved state */}
      <div className="flex gap-1.5 rounded-xl border border-slate-700 bg-[#0a1626] p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("details")}
          className={`flex-1 rounded-lg py-2 text-xs font-bold ${mobileTab === "details" ? "bg-sky-500/20 text-sky-200" : "text-slate-400"}`}
        >
          Ticket & Totals
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("document")}
          className={`flex-1 rounded-lg py-2 text-xs font-bold ${mobileTab === "document" ? "bg-sky-500/20 text-sky-200" : "text-slate-400"}`}
        >
          Documents ({ticket.documents.length})
        </button>
      </div>

      {/* Desktop split-screen / Mobile switched */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className={`${mobileTab === "details" ? "block" : "hidden"} lg:block lg:col-span-5`}>
          {leftPanel}
        </div>
        <div className={`${mobileTab === "document" ? "block" : "hidden"} lg:block lg:col-span-7`}>
          {rightPanel}
        </div>
      </div>
    </div>
  );
}
