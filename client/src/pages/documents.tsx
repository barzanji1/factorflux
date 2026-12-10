import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_PAGE_SIZE } from "@shared/pagination";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FilePlus2,
  FileQuestion,
  FileText,
  Loader2,
  FolderInput,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  UserCheck,
  BookOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useServerArrayPage } from "@/hooks/use-server-array-page";
import { apiRequest } from "@/lib/queryClient";
import Sidebar from "@/components/layout/sidebar";
import TopNav from "@/components/layout/top-nav";
import type { Document } from "@shared/schema";
import type { DocumentFolderSelection } from "@shared/document-folders";
import { CompressionInfo } from "@/components/documents/compression-info";
import { DocumentsOverview } from "@/components/documents/documents-overview";
import { FolderBrowser } from "@/components/documents/folder-browser";
import { TextDocumentEditor, type EditableTextDocument } from "@/components/documents/text-document-editor";
import { DocumentPreviewDrawer } from "@/components/documents/document-preview-drawer";
import EntityNotes from "@/components/shared/EntityNotes";
import { documentClassification, documentClassificationLabel } from "@shared/document-display";
import {
  NeuBadge,
  NeuButton,
  NeuCard,
  NeuInput,
  NeuPageShell,
  NeuSelect,
  NeuTable,
  NeuTableBody,
  NeuTableCell,
  NeuTableHead,
  NeuTableHeader,
  NeuTableRow,
} from "@/styles/neu/components";

interface AIDocument extends Omit<Document, "aiClassifiedAt" | "updatedAt" | "docKind" | "contentHtml"> {
  ocrJob?: { id: number; status: string; errorMessage: string | null; parserName: string | null } | null;
  aiDocumentType: string | null;
  aiClassificationConfidence: string | null;
  aiClassificationSignals: string[] | null;
  allClassificationScores: Record<string, number> | null;
  classificationSource: "rules" | "ai" | "agent" | null;
  aiClassifiedAt: string | null;
  aiClassificationModel: string | null;
  invoiceNumber?: string | null;
  carrierName?: string | null;
  carrierId?: number | null;
  ocrConfidence: number | null;
  processingState?: "pending" | "processing" | "processed" | "failed";
  docKind?: string | null;
  contentHtml?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  updatedAt?: string | Date | null;
}

interface ExtractionSummary {
  textPreview: string;
  confidence: number | null;
  fields: Array<{ name: string; value: string; confidence: number | null }>;
}

const PAGE_SIZE = DEFAULT_PAGE_SIZE;
const TYPE_OPTIONS = [
  ["all", "All classifications"],
  ["rate_confirmation", "Rate Confirmation"],
  ["invoice", "Freight Invoice"],
  ["freight_invoice", "Freight Invoice (legacy)"],
  ["commercial_invoice", "Commercial Invoice"],
  ["bill_of_lading", "Bill of Lading"],
  ["bol", "Bill of Lading (legacy)"],
  ["proof_of_delivery", "Proof of Delivery"],
  ["pod", "Proof of Delivery (legacy)"],
  ["lumper_receipt", "Lumper Receipt"],
  ["receipt", "Receipt"],
  ["driver_id", "Driver ID"],
  ["carrier_setup", "Carrier Setup"],
  ["noa", "Notice of Assignment"],
  ["release_letter", "Release Letter"],
  ["other", "Other"],
] as const;

async function fetchAllDocuments(params: Record<string, string> = {}) {
  const all: AIDocument[] = [];
  let total = 0;
  let pages = 1;
  for (let page = 1; page <= pages; page += 1) {
    const url = new URL("/api/documents", window.location.origin);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    url.searchParams.set("page", String(page));
    url.searchParams.set("limit", String(PAGE_SIZE));
    const response = await fetch(url.toString(), { credentials: "include" });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || `Could not load documents (HTTP ${response.status}).`);
    }
    const result: unknown = await response.json();
    if (!Array.isArray(result)) throw new Error("The documents endpoint returned an unexpected response.");
    all.push(...result as AIDocument[]);
    const countHeader = response.headers.get("X-Total-Count");
    const headerTotal = countHeader === null ? Number.NaN : Number(countHeader);
    total = Number.isFinite(headerTotal) && headerTotal >= 0 ? headerTotal : all.length;
    pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  }
  return all;
}

function typeLabel(type: string | null | undefined) {
  return type ? documentClassificationLabel(type) : "Unclassified";
}

function dateValue(value: unknown) {
  if (!value) return "";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function parseConfidence(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

function documentConfidence(doc: AIDocument) {
  return doc.ocrConfidence !== undefined
    ? parseConfidence(doc.ocrConfidence)
    : parseConfidence(doc.classificationConfidence);
}

function ConfidenceBar({ score }: { score: number }) {
  const percent = Math.max(0, Math.min(100, Math.round(score * 100)));
  const color = score >= 0.8 ? "bg-[#347d69]" : score >= 0.6 ? "bg-[#b27a2b]" : "bg-[#ad5c50]";
  return (
    <div className="flex min-w-[110px] items-center gap-2" aria-label={`Confidence ${percent}%`}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#c8c8c8]">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${percent}%` }} />
      </div>
      <span className="w-9 text-right font-mono text-xs font-semibold text-[#526164]">{percent}%</span>
    </div>
  );
}

function SourceBadge({ source, model }: { source: string | null; model?: string | null }) {
  const tone = source === "agent" ? "success" : source === "ai" ? "accent" : "neutral";
  const Icon = source === "agent" ? UserCheck : source === "ai" ? Sparkles : BookOpen;
  const label = source === "agent" ? "Agent" : source === "ai" ? "AI" : "Rules";
  return (
    <span title={source === "ai" ? model ?? "AI classification" : undefined}>
      <NeuBadge tone={tone} className="gap-1 whitespace-nowrap"><Icon className="h-3 w-3" />{label}</NeuBadge>
    </span>
  );
}

function Scores({ scores }: { scores: Record<string, number> }) {
  const entries = Object.entries(scores).sort(([, a], [, b]) => b - a);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {entries.map(([name, score]) => (
        <div key={name} className="grid grid-cols-[minmax(100px,1fr)_2fr_42px] items-center gap-2 text-xs">
          <span className="truncate text-[var(--ff-backoffice-copy)]">{typeLabel(name)}</span>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--ff-backoffice-panel-hover)]">
            <div className="h-full rounded-full bg-[var(--ff-backoffice-cyan)]" style={{ width: `${Math.max(0, Math.min(100, score * 100))}%` }} />
          </div>
          <span className="text-right font-mono text-[var(--ff-backoffice-copy)]">{Math.round(score * 100)}%</span>
        </div>
      ))}
    </div>
  );
}

function ExtractionDetails({ doc }: { doc: AIDocument }) {
  const { data, isLoading, isError, refetch } = useQuery<ExtractionSummary>({
    queryKey: ["/api/documents", doc.id, "extraction-summary"],
    enabled: true,
    queryFn: async () => {
      const response = await fetch(`/api/documents/${doc.id}/extraction-summary`, { credentials: "include" });
      if (!response.ok) throw new Error("Extraction summary could not be loaded");
      return response.json();
    },
  });
  const fields = useMemo(() => {
    const recognized: Array<{ label: string; aliases: string[] }> = [
      { label: "Invoice number", aliases: ["invoicenumber"] },
      { label: "Load number", aliases: ["loadnumber", "loadid"] },
      { label: "Amount", aliases: ["amount", "invoiceamount", "total"] },
      { label: "Broker", aliases: ["brokername"] },
    ];
    const normalized = (data?.fields ?? []).map(field => ({
      field,
      key: field.name.replace(/[^a-z0-9]/gi, "").toLowerCase(),
    }));
    const mapped = recognized.flatMap(({ label, aliases }) => {
      const found = normalized.find(item => aliases.includes(item.key));
      return found ? [{ label, field: found.field, key: found.key }] : [];
    });
    const mappedKeys = new Set(mapped.map(item => item.key));
    const generic = normalized
      .filter(item => !mappedKeys.has(item.key))
      .map(({ field, key }) => ({
        label: field.name.replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase()),
        field,
        key,
      }));
    return [...mapped, ...generic];
  }, [data?.fields]);
  const confidence = data?.confidence ?? null;
  const tone = confidence === null ? "neutral" : confidence >= 0.8 ? "success" : confidence >= 0.6 ? "warning" : "neutral";
  const confidenceLabel = confidence === null
    ? "Unavailable"
    : `${confidence >= 0.8 ? "High" : confidence >= 0.6 ? "Medium" : "Low"} · ${Math.round(confidence * 100)}%`;

  return (
    <NeuCard className="my-3 whitespace-normal p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--ff-backoffice-muted)]">Document extraction</p>
          <h3 className="mt-1 break-all text-sm font-semibold text-[var(--ff-backoffice-ink)]">{doc.originalName}</h3>
        </div>
        <NeuBadge tone={tone}>OCR confidence: {confidenceLabel}</NeuBadge>
      </div>
      {isLoading ? (
        <div className="mt-4 space-y-2" aria-label="Loading extraction summary">
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ) : isError ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-3">
          <p className="text-sm text-[var(--ff-backoffice-danger)]">Extraction details could not be loaded.</p>
          <NeuButton onClick={() => refetch()} className="min-h-10 px-3 text-xs"><RefreshCw className="h-3.5 w-3.5" />Retry details</NeuButton>
        </div>
      ) : (
        <>
          <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <section>
              <h4 className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ff-backoffice-muted)]">OCR preview</h4>
              <p className="min-h-16 whitespace-pre-wrap break-words rounded-xl border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-3 text-xs leading-5 text-[var(--ff-backoffice-copy)]">
                {data?.textPreview || "No OCR text was returned."}
              </p>
            </section>
            <section>
              <h4 className="mb-2 text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ff-backoffice-muted)]">Recognized fields</h4>
              <dl className="grid grid-cols-2 gap-2">
                {fields.map(({ label, field }) => (
                  <div key={label} className="min-w-0 rounded-xl border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] p-3">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ff-backoffice-muted)]">{label}</dt>
                    <dd className="mt-1 break-words text-sm font-medium text-[var(--ff-backoffice-ink)]">{field?.value || "Unavailable"}</dd>
                    <dd className="mt-2">
                      <NeuBadge
                        tone={field?.confidence == null ? "neutral" : field.confidence >= .8 ? "success" : field.confidence >= .6 ? "warning" : "neutral"}
                        className={cn("text-[10px]", field?.confidence != null && field.confidence < .6 && "border-[var(--ff-backoffice-danger)] text-[var(--ff-backoffice-danger)]")}
                      >
                        {field?.confidence == null ? "Confidence unavailable" : `${field.confidence >= .8 ? "High" : field.confidence >= .6 ? "Medium" : "Low"} · ${Math.round(field.confidence * 100)}%`}
                      </NeuBadge>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
          {doc.invoiceId && (
            <Link href={`/invoices/${doc.invoiceId}`} className="mt-3 inline-flex text-xs font-semibold text-[var(--ff-backoffice-cyan)] underline underline-offset-2">
              Open linked invoice {doc.invoiceNumber ? `#${doc.invoiceNumber}` : `#${doc.invoiceId}`}
            </Link>
          )}
        </>
      )}
      {(doc.allClassificationScores || doc.aiClassificationSignals?.length || doc.aiClassificationModel) && (
        <div className="mt-5 border-t border-[var(--ff-backoffice-line)] pt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ff-backoffice-muted)]">Classification evidence</h4>
            {doc.aiClassificationModel && <span className="text-xs text-[var(--ff-backoffice-muted)]">Model: {doc.aiClassificationModel}</span>}
          </div>
          {doc.allClassificationScores && <Scores scores={doc.allClassificationScores} />}
          {!!doc.aiClassificationSignals?.length && (
            <div className="mt-3 flex flex-wrap gap-2">
              {doc.aiClassificationSignals.map((signal, index) => <NeuBadge key={`${signal}-${index}`}>{signal}</NeuBadge>)}
            </div>
          )}
        </div>
      )}
      <div className="mt-4 border-t border-[var(--ff-backoffice-line)] pt-3">
        <CompressionInfo originalSize={doc.originalSize} compressedSize={doc.compressedSize} />
      </div>
    </NeuCard>
  );
}

function DocumentRow({ doc, focusTargetId, onView, onEditText, onRename, onDownload, onMove }: {
  doc: AIDocument;
  focusTargetId: number | null;
  onView: (doc: AIDocument) => void;
  onEditText: (doc: AIDocument) => void;
  onRename: (doc: AIDocument) => void;
  onDownload: (id: number) => void;
  onMove: (id: number) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const isTextDoc = doc.docKind === "text" || doc.mimeType === "text/html";
  const displayType = documentClassification(doc);
  const confidence = documentConfidence(doc);
  const source = doc.classificationSource ?? "rules";
  const processingState = doc.processingState ?? doc.status;
  const retryMutation = useMutation({
    mutationFn: () => apiRequest("POST", `/api/load-documents/${doc.id}/retry-extraction`, {}),
    onSuccess: () => {
      toast({ title: "OCR retry queued", description: doc.originalName });
      qc.invalidateQueries({ queryKey: ["/api/documents"] });
      qc.invalidateQueries({ queryKey: ["/api/invoices"] });
    },
    onError: (error: Error) => toast({ title: "OCR retry failed", description: error.message, variant: "destructive" }),
  });
  const reclassifyMutation = useMutation({
    mutationFn: () => apiRequest("POST", `/api/load-documents/${doc.id}/ai-classify`, {}),
    onSuccess: () => {
      toast({ title: "Re-classified", description: `${doc.originalName} re-classified successfully.` });
      qc.invalidateQueries({ queryKey: ["/api/documents"] });
    },
    onError: () => toast({ title: "Error", description: "Re-classification failed.", variant: "destructive" }),
  });
  const statusTone = processingState === "processed" ? "success" : processingState === "failed" ? "warning" : "neutral";
  const invoiceHref = doc.invoiceId ? `/invoices/${doc.invoiceId}` : null;
  const carrierHref = doc.carrierId ? `/carriers/${doc.carrierId}` : null;

  return (
    <>
      <NeuTableRow
        id={`document-row-${doc.id}`}
        data-testid={`document-row-${doc.id}`}
        tabIndex={-1}
        className={cn("focus:outline focus:outline-2 focus:outline-[#168d98]", focusTargetId === doc.id && "bg-[#cfe4e3] outline outline-2 outline-[#168d98]")}
      >
        <NeuTableCell className="max-w-[300px]">
          <div className="flex min-w-0 items-start gap-2">
            <NeuButton
              onClick={() => setExpanded(value => !value)}
              aria-label={`${expanded ? "Collapse" : "Expand"} extraction details for ${doc.originalName}`}
              aria-expanded={expanded}
              className="h-9 min-h-9 w-9 shrink-0 rounded-lg p-0"
            >
              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </NeuButton>
            <FileText className="mt-2 h-4 w-4 shrink-0 text-[#718083]" />
            <div className="min-w-0 flex-1">
              <p className="whitespace-normal break-all text-sm font-semibold text-[#354548]" title={doc.originalName}>{doc.originalName}</p>
              <p className="mt-1 text-[11px] text-[#7c898a]">
                {doc.size ? `${(doc.size / 1024).toFixed(1)} KB` : "0 KB"}
                {doc.createdByName ? ` · By ${doc.createdByName}` : ""}
              </p>
              <CompressionInfo originalSize={doc.originalSize} compressedSize={doc.compressedSize} />
            </div>
          </div>
        </NeuTableCell>
        <NeuTableCell>
          <div className="flex flex-col items-start gap-1.5">
              {isTextDoc ? (
                <NeuBadge tone="accent">Text Document</NeuBadge>
              ) : (
                <NeuBadge className={cn(
                  displayType === "rate_confirmation" && "bg-blue-100 text-blue-800",
                  ["invoice", "freight_invoice", "carrier_invoice", "commercial_invoice"].includes(displayType) && "bg-violet-100 text-violet-800",
                  ["bol", "bol_pod", "bill_of_lading", "pod", "proof_of_delivery"].includes(displayType) && "bg-emerald-100 text-emerald-800",
                  displayType === "noa" && "bg-amber-100 text-amber-800",
                )}>{typeLabel(displayType)}</NeuBadge>
              )}
            <SourceBadge source={source} model={doc.aiClassificationModel} />
          </div>
        </NeuTableCell>
        <NeuTableCell>{confidence === null ? <span className="text-xs text-[#899394]">Unavailable</span> : <ConfidenceBar score={confidence} />}</NeuTableCell>
        <NeuTableCell>
          <div className="flex min-w-[120px] flex-col gap-1 text-xs">
            {invoiceHref ? <Link href={invoiceHref} className="font-semibold text-[#168d98] underline underline-offset-2">{doc.invoiceNumber ? `Invoice ${doc.invoiceNumber}` : `Invoice #${doc.invoiceId}`}</Link> : <span className="text-[#879294]">No linked invoice</span>}
            {carrierHref ? <Link href={carrierHref} className="text-[#536467] underline decoration-[#aab5b5] underline-offset-2">{doc.carrierName || `Carrier #${doc.carrierId}`}</Link> : doc.carrierName ? <span className="text-[#536467]">{doc.carrierName}</span> : null}
          </div>
        </NeuTableCell>
        <NeuTableCell>
          <div className="flex min-w-[145px] flex-col items-start gap-2">
            <NeuBadge tone={processingState === "processing" ? "warning" : statusTone} className={cn(processingState === "failed" && "bg-red-100 text-red-700")}>{processingState}</NeuBadge>
            {processingState === "failed" && (
              <div data-testid={`ocr-failed-${doc.id}`} className="max-w-[260px]">
                <p className="text-xs leading-4 text-[#9d5149]" role="status">OCR failed: {doc.ocrJob?.errorMessage ?? "Extraction failed"}</p>
                <NeuButton
                  className="mt-2 min-h-9 rounded-lg px-3 text-xs"
                  disabled={retryMutation.isPending || doc.status !== "failed"}
                  onClick={() => retryMutation.mutate()}
                  data-testid={`ocr-retry-${doc.id}`}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", retryMutation.isPending && "animate-spin")} />
                  {retryMutation.isPending ? "Retrying" : "Retry OCR"}
                </NeuButton>
              </div>
            )}
          </div>
        </NeuTableCell>
        <NeuTableCell className="whitespace-nowrap text-xs text-[#667679]">{dateValue(doc.createdAt) || "Unavailable"}</NeuTableCell>
        <NeuTableCell>
          <div className="flex flex-wrap items-center gap-1.5">
            <NeuButton
              onClick={() => onView(doc)}
              data-testid={`document-view-${doc.id}`}
              aria-label={`View ${doc.originalName}`}
              className="h-10 min-h-10 rounded-lg px-3 text-xs"
            ><Eye className="h-4 w-4" /><span className="sr-only sm:not-sr-only">View</span></NeuButton>
            {isTextDoc && (
              <NeuButton
                onClick={() => onEditText(doc)}
                data-testid={`document-edit-${doc.id}`}
                aria-label={`Edit ${doc.originalName}`}
                className="h-10 min-h-10 rounded-lg px-3 text-xs"
              ><Pencil className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Edit</span></NeuButton>
            )}
            <NeuButton
              onClick={() => onRename(doc)}
              data-testid={`document-rename-${doc.id}`}
              aria-label={`Rename ${doc.originalName}`}
              className="h-10 min-h-10 rounded-lg px-3 text-xs"
            ><Pencil className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Rename</span></NeuButton>
            <NeuButton
              onClick={() => onDownload(doc.id)}
              data-testid={`document-download-${doc.id}`}
              aria-label={`Download ${doc.originalName}`}
              className="h-10 min-h-10 rounded-lg px-3 text-xs"
            ><Download className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Download</span></NeuButton>
            <NeuButton
              onClick={() => onMove(doc.id)}
              data-testid={`document-move-${doc.id}`}
              aria-label={`Move ${doc.originalName} to a folder`}
              className="h-10 min-h-10 rounded-lg px-3 text-xs"
            ><FolderInput className="h-4 w-4" /><span className="sr-only sm:not-sr-only">Move</span></NeuButton>
            <NeuButton
              onClick={() => reclassifyMutation.mutate()}
              disabled={reclassifyMutation.isPending}
              aria-label={`Reclassify ${doc.originalName}`}
              className="h-10 min-h-10 rounded-lg px-3 text-xs"
            >
              {reclassifyMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              <span className="sr-only sm:not-sr-only">Reclassify</span>
            </NeuButton>
          </div>
        </NeuTableCell>
      </NeuTableRow>
      {expanded && (
        <tr className="bg-[#d9d9d9]">
          <td colSpan={7} className="px-3 sm:px-5">
            <ExtractionDetails doc={doc} />
            <EntityNotes key={`document:${doc.id}`} entityType="document" entityId={doc.id} />
          </td>
        </tr>
      )}
    </>
  );
}

function parseSelectionFromSearch(queryString: string, requestedDocumentId: number | null): DocumentFolderSelection {
  if (requestedDocumentId !== null) return { kind: "all" };
  const params = new URLSearchParams(queryString);
  const folderIdParam = params.get("folderId");
  if (folderIdParam && /^\d+$/.test(folderIdParam)) {
    const id = Number(folderIdParam);
    const name = params.get("folderName") || `Folder #${id}`;
    return { kind: "folder", id, name };
  }
  const view = params.get("view");
  if (view === "unfiled") return { kind: "unfiled" };
  if (view === "all") return { kind: "all" };
  return { kind: "root" };
}

function buildDocumentsUrl(next: DocumentFolderSelection): string {
  if (next.kind === "folder") {
    const params = new URLSearchParams({ folderId: String(next.id), folderName: next.name });
    return `/documents?${params.toString()}`;
  }
  if (next.kind === "unfiled") return "/documents?view=unfiled";
  if (next.kind === "all") return "/documents?view=all";
  return "/documents";
}

export default function Documents() {
  const [, navigate] = useLocation();
  const queryString = useSearch();
  const requestedValue = new URLSearchParams(queryString).get("documentId");
  const requestedDocumentId = requestedValue && /^\d+$/.test(requestedValue) ? Number(requestedValue) : null;
  const folderSelection = useMemo<DocumentFolderSelection>(
    () => parseSelectionFromSearch(queryString, requestedDocumentId),
    [queryString, requestedDocumentId],
  );
  const [moveDocumentId, setMoveDocumentId] = useState<number | null>(null);
  const [previewDoc, setPreviewDoc] = useState<AIDocument | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<EditableTextDocument | null>(null);
  const [renameDocTarget, setRenameDocTarget] = useState<AIDocument | null>(null);
  const [renameDocValue, setRenameDocValue] = useState("");
  const [renameDocError, setRenameDocError] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ active: boolean; currentName?: string; completed: number; total: number; errors: string[] }>({
    active: false,
    completed: 0,
    total: 0,
    errors: [],
  });
  const handledFocusId = useRef<number | null>(null);
  const pendingFocusId = useRef<number | null>(null);
  const { toast } = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [srcFilter, setSrcFilter] = useState("all");
  const [confFilter, setConfFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [resolvedFocusId, setResolvedFocusId] = useState<number | null>(null);
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState("");
  const filterParams = useMemo<Record<string, string>>(() => {
    const params: Record<string, string> = {};
    if (search.trim()) params.q = search.trim();
    if (typeFilter !== "all") {
      const matchingTypes: Record<string, string[]> = {
        invoice: ["invoice", "freight_invoice"],
        freight_invoice: ["invoice", "freight_invoice"],
        bill_of_lading: ["bill_of_lading", "bol"],
        bol: ["bill_of_lading", "bol"],
        proof_of_delivery: ["proof_of_delivery", "pod"],
        pod: ["proof_of_delivery", "pod"],
      };
      params.type = (matchingTypes[typeFilter] ?? [typeFilter]).join(",");
    }
    if (srcFilter !== "all") params.source = srcFilter;
    if (statusFilter !== "all") params.status = statusFilter;
    if (confFilter !== "all") params.confidence = confFilter;
    if (fromDate) {
      const date = new Date(`${fromDate}T00:00:00`);
      if (!Number.isNaN(date.getTime())) params.from = date.toISOString();
    }
    if (toDate) {
      const date = new Date(`${toDate}T23:59:59.999`);
      if (!Number.isNaN(date.getTime())) params.to = date.toISOString();
    }
    return params;
  }, [search, typeFilter, srcFilter, statusFilter, confFilter, fromDate, toDate]);
  const scopedFilterParams = useMemo(() => {
    if (folderSelection.kind === "folder") return { ...filterParams, folderId: String(folderSelection.id) };
    if (folderSelection.kind === "unfiled") return { ...filterParams, folderId: "unfiled" };
    return filterParams;
  }, [filterParams, folderSelection]);
  const queryParams = useMemo(() => (
    requestedDocumentId !== null && resolvedFocusId !== requestedDocumentId
      ? { ...scopedFilterParams, focusId: String(requestedDocumentId) }
      : scopedFilterParams
  ), [scopedFilterParams, requestedDocumentId, resolvedFocusId]);
  const {
    items: documents,
    total: totalDocuments,
    page: currentPage,
    pageCount: totalPages,
    pageSize,
    resolvedPage,
    isLoading,
    isFetching,
    isError,
    refetch,
    setPage,
  } = useServerArrayPage<AIDocument>("/api/documents", {
    params: queryParams,
    enabled: true,
    resetKey: JSON.stringify([scopedFilterParams, folderSelection.kind]),
    refetchInterval: false,
  });

  const activeFolderId = folderSelection.kind === "folder" ? folderSelection.id : null;
  const activeFolderName = folderSelection.kind === "folder" ? folderSelection.name : null;

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    setUploadProgress({ active: true, currentName: files[0].name, completed: 0, total: files.length, errors: [] });
    const errors: string[] = [];
    let uploadedCount = 0;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      setUploadProgress({ active: true, currentName: file.name, completed: i, total: files.length, errors: [...errors] });
      if (file.size > 25 * 1024 * 1024) {
        errors.push(`${file.name}: exceeds 25 MB limit.`);
        continue;
      }
      const formData = new FormData();
      formData.append("file", file);
      if (activeFolderId !== null) formData.append("folderId", String(activeFolderId));
      try {
        const response = await fetch("/api/documents/upload", {
          method: "POST",
          body: formData,
          credentials: "include",
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          errors.push(`${file.name}: ${body.message || `Upload failed (HTTP ${response.status}).`}`);
          continue;
        }
        uploadedCount += 1;
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : "Network error during upload."}`);
      }
    }

    setUploadProgress({ active: false, completed: files.length, total: files.length, errors });
    if (uploadedCount > 0) {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/documents"] }),
        qc.invalidateQueries({ queryKey: ["/api/documents", "stats"] }),
        qc.invalidateQueries({ queryKey: ["/api/document-folders"] }),
      ]);
      toast({
        title: uploadedCount === 1 ? "File uploaded" : `${uploadedCount} files uploaded`,
        description: activeFolderName ? `Saved in ${activeFolderName}.` : "Saved to Documents.",
      });
    }
    if (errors.length > 0 && uploadedCount === 0) {
      toast({ title: "Upload issue", description: errors[0], variant: "destructive" });
    }
  };

  const renameDocMutation = useMutation({
    mutationFn: async () => {
      if (!renameDocTarget) throw new Error("No document selected.");
      const name = renameDocValue.trim();
      if (!name) throw new Error("Document name is required.");
      const res = await apiRequest("PATCH", `/api/documents/${renameDocTarget.id}/rename`, { name });
      return res.json();
    },
    onSuccess: async (updated) => {
      setRenameDocTarget(null);
      setRenameDocValue("");
      setRenameDocError("");
      if (previewDoc && previewDoc.id === updated.id) {
        setPreviewDoc({ ...previewDoc, originalName: updated.originalName });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/documents"] }),
        qc.invalidateQueries({ queryKey: ["/api/documents", "stats"] }),
        qc.invalidateQueries({ queryKey: ["/api/document-folders"] }),
      ]);
      toast({ title: "Document renamed", description: updated.originalName });
    },
    onError: (err: Error) => setRenameDocError(err.message || "Could not rename document."),
  });

  const batchMutation = useMutation({
    mutationFn: async () => {
      const allDocuments = await fetchAllDocuments(scopedFilterParams);
      const pending = allDocuments.filter(doc => !doc.aiClassificationModel && doc.status === "processed");
      await Promise.allSettled(pending.map(doc => apiRequest("POST", `/api/load-documents/${doc.id}/ai-classify`, {})));
      return pending.length;
    },
    onSuccess: (count) => {
      toast({ title: "Batch complete", description: count ? `${count} eligible document(s) queued for re-classification.` : "No eligible documents required re-classification." });
      qc.invalidateQueries({ queryKey: ["/api/documents"] });
    },
  });

  const handleView = (doc: AIDocument) => {
    setPreviewDoc(doc);
  };

  const handleOpenNewDocument = () => {
    setEditingDoc(null);
    setEditorOpen(true);
  };

  const handleOpenEditText = (doc: AIDocument) => {
    setPreviewDoc(null);
    setEditingDoc({
      id: doc.id,
      originalName: doc.originalName,
      contentHtml: doc.contentHtml,
      createdByName: doc.createdByName,
      updatedByName: doc.updatedByName,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    });
    setEditorOpen(true);
  };

  const handleOpenRename = (doc: AIDocument) => {
    setRenameDocTarget(doc);
    setRenameDocValue(doc.originalName);
    setRenameDocError("");
  };

  const handleDownload = (id: number) => {
    const anchor = Object.assign(document.createElement("a"), {
      href: `/api/documents/${id}/download`,
      rel: "noopener noreferrer",
    });
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const pageDocuments = documents;

  useEffect(() => {
    handledFocusId.current = null;
    pendingFocusId.current = null;
    setResolvedFocusId(null);
  }, [requestedDocumentId]);

  useEffect(() => {
    // Only the initial deep-link lookup may override navigation. A previous
    // page's metadata must never cancel a user's Next/Previous click.
    if (requestedDocumentId !== null && resolvedFocusId !== requestedDocumentId && !isFetching &&
      resolvedPage !== null && resolvedPage !== currentPage) setPage(resolvedPage);
  }, [requestedDocumentId, resolvedFocusId, isFetching, resolvedPage, currentPage, setPage]);

  useEffect(() => {
    if (requestedDocumentId === null || isLoading || handledFocusId.current === requestedDocumentId) return;
    if (resolvedPage !== null && resolvedPage !== currentPage) return;
    const target = documents.find(doc => doc.id === requestedDocumentId);
    if (!target) {
      if (resolvedPage !== null && resolvedPage === currentPage) setResolvedFocusId(requestedDocumentId);
      return;
    }
    handledFocusId.current = requestedDocumentId;
    pendingFocusId.current = requestedDocumentId;
    setResolvedFocusId(requestedDocumentId);
    setSearch("");
    setTypeFilter("all");
    setSrcFilter("all");
    setConfFilter("all");
    setStatusFilter("all");
    setFromDate("");
    setToDate("");
    setPage(resolvedPage ?? currentPage);
  }, [requestedDocumentId, documents, isLoading, resolvedPage, currentPage, setPage]);

  useEffect(() => {
    const id = pendingFocusId.current;
    if (id === null || isLoading || !pageDocuments.some(doc => doc.id === id)) return;
    const row = document.getElementById(`document-row-${id}`);
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.focus({ preventScroll: true });
    pendingFocusId.current = null;
  }, [pageDocuments, isLoading]);

  const clearDocumentFocus = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setSearch("");
    setTypeFilter("all");
    setSrcFilter("all");
    setConfFilter("all");
    setStatusFilter("all");
    setFromDate("");
    setToDate("");
    setPage(1);
    navigate("/documents?view=all");
  };

  const exportCsv = async () => {
    if (exportLoading) return;
    setExportLoading(true);
    setExportError("");
    try {
      const exportDocuments = await fetchAllDocuments(scopedFilterParams);
      const headers = ["Filename", "Classification", "Invoice number", "Carrier", "Confidence", "Processing state", "Uploaded"];
      const cell = (value: unknown) => {
        let text = String(value ?? "");
        if (/^[\u0000-\u0020]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const rows = exportDocuments.map(doc => [
        doc.originalName,
        typeLabel(documentClassification(doc)),
        doc.invoiceNumber ?? (doc.invoiceId ? String(doc.invoiceId) : ""),
        doc.carrierName ?? "",
        documentConfidence(doc) === null ? "" : `${Math.round(documentConfidence(doc)! * 100)}%`,
        doc.processingState ?? doc.status,
        doc.createdAt ?? "",
      ]);
      const csv = [headers, ...rows].map(row => row.map(cell).join(",")).join("\r\n");
      const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
      const anchor = Object.assign(document.createElement("a"), { href: url, download: "factorflux-documents.csv" });
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Could not export documents.");
    } finally {
      setExportLoading(false);
    }
  };

  const clearFilters = () => {
    setSearch("");
    setTypeFilter("all");
    setSrcFilter("all");
    setConfFilter("all");
    setStatusFilter("all");
    setFromDate("");
    setToDate("");
  };

  const handleFolderSelect = (next: DocumentFolderSelection) => {
    if (next.kind === folderSelection.kind && (next.kind !== "folder" || (folderSelection.kind === "folder" && next.id === folderSelection.id))) return;
    clearFilters();
    setPage(1);
    navigate(buildDocumentsUrl(next));
  };

  return (
    <div className="flex h-full min-h-0 bg-[var(--neu-bg)]">
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav title="Document Work Queue" subtitle="Paperwork integrity · OCR exceptions · classification review" group="Workspace" neu />
        <NeuPageShell className="custom-scrollbar !min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1680px] space-y-5 p-4 md:p-7 xl:p-9">
            {requestedDocumentId !== null && (
              <NeuCard data-testid="document-focus-notice" className="flex flex-wrap items-center justify-between gap-3 p-3">
                <span className="text-xs text-[#526164]">Focused document #{requestedDocumentId}. OCR exceptions and retry controls are available in its row.</span>
                <a href="/documents" onClick={clearDocumentFocus} data-testid="documents-show-all" className="text-xs font-semibold text-[#168d98] underline underline-offset-2">Show all documents</a>
              </NeuCard>
            )}
            <FolderBrowser
              selection={folderSelection}
              onSelect={handleFolderSelect}
              moveDocumentId={moveDocumentId}
              onMoveDialogChange={setMoveDocumentId}
              onNewDocument={handleOpenNewDocument}
              onUploadFiles={handleUploadFiles}
              uploadProgress={uploadProgress}
              onClearUploadErrors={() => setUploadProgress(prev => ({ ...prev, errors: [] }))}
            />

            <DocumentsOverview />
            <NeuCard className="p-4 sm:p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.17em] text-[#758587]">Document register</p>
                  <h2 className="mt-1 text-lg font-semibold text-[#354548]">
                    {folderSelection.kind === "folder" ? folderSelection.name : folderSelection.kind === "unfiled" ? "Unfiled documents" : "All documents"}
                  </h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  <NeuButton onClick={() => void exportCsv()} disabled={totalDocuments === 0 || exportLoading} className="min-h-10 px-3 text-xs">
                    {exportLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {exportLoading ? "Preparing CSV" : "Export CSV"}
                  </NeuButton>
                  <NeuButton
                    onClick={() => batchMutation.mutate()}
                    disabled={batchMutation.isPending || totalDocuments === 0}
                    variant="accent"
                    className="min-h-10 px-3 text-xs"
                  >
                    {batchMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    Reclassify eligible
                  </NeuButton>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="relative sm:col-span-2">
                  <span className="sr-only">Search filename, invoice number, or carrier</span>
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#788b8d]" />
                  <NeuInput placeholder="Filename, invoice number, or carrier…" value={search} onChange={event => setSearch(event.target.value)} className="pl-11" data-testid="input-search-documents" />
                </label>
                <label>
                  <span className="sr-only">Classification type</span>
                  <NeuSelect value={typeFilter} onChange={event => setTypeFilter(event.target.value)} aria-label="Classification type">
                    {TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </NeuSelect>
                </label>
                <label>
                  <span className="sr-only">Classification source</span>
                  <NeuSelect value={srcFilter} onChange={event => setSrcFilter(event.target.value)} aria-label="Classification source">
                    <option value="all">All sources</option><option value="ai">AI only</option><option value="rules">Rules only</option><option value="agent">Agent only</option>
                  </NeuSelect>
                </label>
                <label>
                  <span className="sr-only">Processing status</span>
                  <NeuSelect value={statusFilter} onChange={event => setStatusFilter(event.target.value)} aria-label="Processing status">
                    <option value="all">All processing states</option><option value="pending">Pending</option><option value="processing">Processing</option><option value="processed">Processed</option><option value="failed">Failed OCR</option>
                  </NeuSelect>
                </label>
                <label>
                  <span className="sr-only">OCR confidence</span>
                  <NeuSelect value={confFilter} onChange={event => setConfFilter(event.target.value)} aria-label="OCR confidence">
                    <option value="all">All confidence</option><option value="high">High · 80% and above</option><option value="medium">Medium · 60–79%</option><option value="low">Low · below 60%</option>
                  </NeuSelect>
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[var(--neu-divider)] bg-[var(--neu-bg)] px-3">
                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-[#788b8d]">From</span>
                  <NeuInput type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} aria-label="Uploaded from date" className="min-h-10 px-1 shadow-none" />
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[var(--neu-divider)] bg-[var(--neu-bg)] px-3">
                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-[#788b8d]">To</span>
                  <NeuInput type="date" value={toDate} onChange={event => setToDate(event.target.value)} aria-label="Uploaded to date" className="min-h-10 px-1 shadow-none" />
                </label>
                <div className="flex flex-wrap items-center gap-2 xl:col-span-4">
                  <span className="text-xs text-[#758587]">{totalDocuments.toLocaleString()} matching documents</span>
                  <NeuButton onClick={clearFilters} className="min-h-9 rounded-lg px-3 text-xs">Clear filters</NeuButton>
                </div>
              </div>
              {exportError && <p role="alert" className="mt-3 text-xs text-[#ad5c50]">{exportError}</p>}
            </NeuCard>

            <NeuCard className="min-h-0 overflow-hidden p-3 sm:p-5">
              {isLoading ? (
                <div className="space-y-3 p-3" aria-label="Loading documents">
                  {[1, 2, 3, 4, 5].map(row => <div key={row} className="flex items-center gap-4"><Skeleton className="h-9 w-9 rounded-lg" /><Skeleton className="h-4 flex-1 rounded" /><Skeleton className="h-4 w-1/5 rounded" /></div>)}
                </div>
              ) : isError ? (
                <div className="flex flex-col items-center py-14 text-center">
                  <AlertTriangle className="mb-3 h-8 w-8 text-[#ad5c50]" />
                  <p className="font-semibold text-[#354548]">Documents did not load</p>
                  <p className="mt-1 text-sm text-[#758587]">The queue could not be refreshed. Try again.</p>
                  <NeuButton onClick={() => refetch()} className="mt-4 min-h-10 px-4 text-xs"><RefreshCw className="h-4 w-4" />Retry loading</NeuButton>
                </div>
              ) : documents.length === 0 ? (
                <div className="flex flex-col items-center py-12 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#d9d9d9]"><FileQuestion className="h-6 w-6 text-[#788b8d]" /></div>
                  <p className="font-semibold text-[#354548]">{totalDocuments === 0 && Object.keys(filterParams).length === 0 ? (folderSelection.kind === "folder" ? `No documents in ${folderSelection.name} yet` : "No documents in the queue") : "No documents match these filters"}</p>
                  <p className="mt-1 max-w-md text-sm text-[#758587]">{totalDocuments === 0 && Object.keys(filterParams).length === 0 ? "Create a written document or upload files above to populate this folder." : "Adjust search, date, status, or confidence filters to widen the queue."}</p>
                  {Object.keys(filterParams).length > 0 ? (
                    <NeuButton onClick={clearFilters} className="mt-4 min-h-10 px-4 text-xs">Clear filters</NeuButton>
                  ) : (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <NeuButton onClick={handleOpenNewDocument} variant="accent" className="min-h-10 px-4 text-xs"><FilePlus2 className="h-4 w-4" />New Document</NeuButton>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <NeuTable className="min-w-[1100px]">
                    <NeuTableHeader>
                      <tr>
                        {["Filename", "Classification", "Confidence", "Linked invoice / carrier", "Processing state", "Uploaded", "Actions"].map(title => <NeuTableHead key={title}>{title}</NeuTableHead>)}
                      </tr>
                    </NeuTableHeader>
                    <NeuTableBody>
                      {pageDocuments.map(doc => (
                        <DocumentRow
                          key={doc.id}
                          doc={doc}
                          focusTargetId={requestedDocumentId}
                          onView={handleView}
                          onEditText={handleOpenEditText}
                          onRename={handleOpenRename}
                          onDownload={handleDownload}
                          onMove={setMoveDocumentId}
                        />
                      ))}
                    </NeuTableBody>
                  </NeuTable>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#c5c5c5] px-1 pt-3">
                    <span className="text-xs text-[#758587]">
                      Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, totalDocuments)} of {totalDocuments.toLocaleString()} matching documents
                    </span>
                    <div className="flex items-center gap-2">
                      <NeuButton onClick={() => setPage(value => Math.max(1, value - 1))} disabled={currentPage <= 1 || isFetching} className="min-h-10 px-3 text-xs">Previous</NeuButton>
                      <span className="px-2 text-xs text-[#758587]">Page {currentPage} of {totalPages}</span>
                      <NeuButton onClick={() => setPage(value => Math.min(totalPages, value + 1))} disabled={currentPage >= totalPages || isFetching} className="min-h-10 px-3 text-xs">Next</NeuButton>
                    </div>
                  </div>
                </>
              )}
            </NeuCard>
          </div>
        </NeuPageShell>
      </div>

      <TextDocumentEditor
        open={editorOpen}
        onOpenChange={(next) => {
          setEditorOpen(next);
          if (!next) setEditingDoc(null);
        }}
        folderId={activeFolderId}
        folderName={activeFolderName}
        document={editingDoc}
      />

      <DocumentPreviewDrawer
        document={previewDoc}
        onClose={() => setPreviewDoc(null)}
        onEditText={(d) => handleOpenEditText(d as AIDocument)}
        onRename={(d) => handleOpenRename(d as AIDocument)}
        onMove={(id) => {
          setPreviewDoc(null);
          setMoveDocumentId(id);
        }}
        onDownload={handleDownload}
      />

      <Dialog open={renameDocTarget !== null} onOpenChange={(open) => { if (!open && !renameDocMutation.isPending) setRenameDocTarget(null); }}>
        <DialogContent className="border border-[#344b61] !bg-[#12263a] text-[#e7eef5] sm:rounded-xl">
          <DialogHeader>
            <DialogTitle>Rename document</DialogTitle>
            <DialogDescription className="!text-[#a9bac9]">Update the display name without altering its folder, S3 file, or invoice links.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (!renameDocMutation.isPending) renameDocMutation.mutate(); }} className="space-y-3">
            <label className="block text-xs font-semibold text-[#bdcbd7]">
              Document name
              <NeuInput
                autoFocus
                maxLength={200}
                value={renameDocValue}
                onChange={(e) => { setRenameDocValue(e.target.value); setRenameDocError(""); }}
                data-testid="input-rename-document"
                className="mt-1 !border !border-[#344b61] !bg-[#0d1d2e] !text-[#e7eef5]"
              />
            </label>
            {renameDocError && <p role="alert" className="text-sm text-[#ffb38b]">{renameDocError}</p>}
            <DialogFooter>
              <NeuButton type="button" onClick={() => setRenameDocTarget(null)} disabled={renameDocMutation.isPending} className="min-h-10 px-4 text-xs">Cancel</NeuButton>
              <NeuButton type="submit" disabled={!renameDocValue.trim() || renameDocMutation.isPending} data-testid="btn-confirm-rename-document" className="min-h-10 px-4 text-xs">
                {renameDocMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {renameDocMutation.isPending ? "Saving…" : "Save name"}
              </NeuButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
