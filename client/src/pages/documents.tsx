import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Clock,
  Download,
  Eye,
  File,
  FileCheck2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  Grid2X2,
  Link2,
  List,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import Sidebar from "@/components/layout/sidebar";
import TopNav from "@/components/layout/top-nav";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DocumentPreviewDrawer } from "@/components/documents/document-preview-drawer";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import type { Document } from "@shared/schema";
import type { DocumentFolder, DocumentFoldersResponse } from "@shared/document-folders";
import { documentClassification, documentClassificationLabel } from "@shared/document-display";
import { DEFAULT_PAGE_SIZE } from "@shared/pagination";

type TabMode = "root" | "unfiled" | "all";
type SortField = "date" | "name" | "size" | "type";
type SortDir = "asc" | "desc";
type ViewMode = "grid" | "list";

interface WorkspaceDocument extends Omit<Document, "aiClassifiedAt" | "updatedAt" | "docKind" | "contentHtml"> {
  aiDocumentType: string | null;
  classificationSource: "rules" | "ai" | "agent" | null;
  invoiceNumber?: string | null;
  carrierName?: string | null;
  carrierId?: number | null;
  folderId?: number | null;
  folderName?: string | null;
  processingState?: "pending" | "processing" | "processed" | "failed";
  docKind?: string | null;
  contentHtml?: string | null;
  updatedAt?: string | Date | null;
}

interface CarrierOption {
  id: number;
  name: string;
}

const DOC_PAGE_SIZE = DEFAULT_PAGE_SIZE;
const FOLDER_PAGE_SIZE = DEFAULT_PAGE_SIZE;

const TYPE_OPTIONS = [
  ["all", "All types"],
  ["rate_confirmation", "Rate Confirmation"],
  ["invoice", "Freight Invoice"],
  ["bill_of_lading", "Bill of Lading"],
  ["proof_of_delivery", "Proof of Delivery"],
  ["lumper_receipt", "Lumper Receipt"],
  ["receipt", "Receipt"],
  ["driver_id", "Driver ID"],
  ["carrier_setup", "Carrier Setup"],
  ["noa", "Notice of Assignment"],
  ["release_letter", "Release Letter"],
  ["other", "Other"],
] as const;

const STATUS_OPTIONS = [
  ["all", "All statuses"],
  ["pending", "Pending"],
  ["processing", "Processing"],
  ["processed", "Processed"],
  ["failed", "Failed"],
] as const;

const SORT_OPTIONS: Array<[SortField, string]> = [
  ["date", "Date"],
  ["name", "Name"],
  ["size", "Size"],
  ["type", "Type"],
];

function formatBytes(bytes: number | null | undefined) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | Date | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function FolderGlyph({ className = "h-12 w-14" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 48" aria-hidden="true" fill="none">
      <path d="M4 11.5c0-2.2 1.8-4 4-4h17l6 6h25c2.2 0 4 1.8 4 4v23c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4v-29Z" fill="#C7691A" />
      <path d="M4 17c0-2.2 1.8-4 4-4h48c2.2 0 4 1.8 4 4v23c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4V17Z" fill="#F59E2D" />
      <path d="M8 19.5c0-1.1.9-2 2-2h44c1.1 0 2 .9 2 2v18c0 1.1-.9 2-2 2H10c-1.1 0-2-.9-2-2v-18Z" fill="#EA8A1E" />
      <path d="M9 18h44c1.1 0 2 .9 2 2v3H9v-5Z" fill="#FFC266" />
      <path d="M9 41.5h45" stroke="#B85610" strokeWidth="1.5" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}

function FileTypeIcon({ mimeType }: { mimeType?: string | null }) {
  const m = (mimeType || "").toLowerCase();
  if (m.startsWith("image/")) return <FileImage className="h-5 w-5 text-teal-300" />;
  if (m.includes("spreadsheet") || m.includes("excel") || m.includes("csv")) return <FileSpreadsheet className="h-5 w-5 text-emerald-300" />;
  if (m.includes("pdf") || m.includes("text") || m.includes("word")) return <FileText className="h-5 w-5 text-sky-300" />;
  return <File className="h-5 w-5 text-slate-300" />;
}

function StatusPill({ status }: { status?: string | null }) {
  const s = (status || "pending").toLowerCase();
  const styles: Record<string, string> = {
    processed: "border-emerald-400/30 bg-emerald-500/15 text-emerald-200",
    processing: "border-amber-400/30 bg-amber-500/15 text-amber-200",
    pending: "border-slate-400/30 bg-slate-500/15 text-slate-200",
    failed: "border-rose-400/30 bg-rose-500/15 text-rose-200",
  };
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize", styles[s] || styles.pending)}>
      {s}
    </span>
  );
}

function parseErrorMessage(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(error.message) as { message?: string };
    if (parsed.message) return parsed.message;
  } catch {
    // Plain error message
  }
  return error.message || fallback;
}

export default function DocumentsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Navigation & filter state
  const [tab, setTab] = useState<TabMode>("root");
  const [currentFolder, setCurrentFolder] = useState<{ id: number; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [clientId, setClientId] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [docPage, setDocPage] = useState(1);
  const [folderPage, setFolderPage] = useState(1);
  const [isDragging, setIsDragging] = useState(false);

  // Modal & drawer state
  const [folderDialog, setFolderDialog] = useState<{ mode: "create" | "rename"; folder?: DocumentFolder } | null>(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<DocumentFolder | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<DocumentFolder | null>(null);

  const [previewDoc, setPreviewDoc] = useState<WorkspaceDocument | null>(null);
  const [renameDocTarget, setRenameDocTarget] = useState<WorkspaceDocument | null>(null);
  const [docNameInput, setDocNameInput] = useState("");
  const [moveDocTarget, setMoveDocTarget] = useState<WorkspaceDocument | null>(null);
  const [deleteDocTarget, setDeleteDocTarget] = useState<WorkspaceDocument | null>(null);
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [attachSearch, setAttachSearch] = useState("");
  const [selectedAttachIds, setSelectedAttachIds] = useState<number[]>([]);

  useEffect(() => {
    setDocPage(1);
    setFolderPage(1);
  }, [tab, currentFolder?.id, search, sortField, sortDir, clientId, typeFilter, statusFilter]);

  // Reset folder drill-down if carrier filter changes so we don't sit in another carrier's folder
  useEffect(() => {
    setCurrentFolder(null);
  }, [clientId]);

  const activeClientId = clientId !== "all" ? Number(clientId) : null;

  // Carriers list for "All clients" dropdown
  const clientsQuery = useQuery<CarrierOption[]>({
    queryKey: ["/api/clients", "documents-filter"],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/clients?page=1&limit=200", { credentials: "include", signal });
      if (!res.ok) return [];
      const body = await res.json();
      const rows = Array.isArray(body) ? body : (body.data || body.clients || []);
      return rows.map((c: any) => ({ id: Number(c.id), name: String(c.name || `Carrier #${c.id}`) }));
    },
    staleTime: 60_000,
  });

  // Folders query (also provides top-level summary stats)
  const foldersQuery = useQuery<DocumentFoldersResponse>({
    queryKey: ["/api/document-folders", currentFolder?.id ?? null, activeClientId, search.trim(), sortField, sortDir, folderPage],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        page: String(folderPage),
        limit: String(FOLDER_PAGE_SIZE),
        sort: sortField,
        dir: sortDir,
      });
      if (currentFolder) params.set("parentId", String(currentFolder.id));
      if (activeClientId) params.set("clientId", String(activeClientId));
      if (search.trim()) params.set("q", search.trim());
      const res = await fetch(`/api/document-folders?${params}`, { credentials: "include", signal });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Could not load folders (HTTP ${res.status})`);
      }
      return res.json();
    },
    staleTime: 15_000,
  });

  // All folders list for Move Folder / Move Document dialogs
  const allFoldersQuery = useQuery<DocumentFoldersResponse>({
    queryKey: ["/api/document-folders", "all-targets", activeClientId],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ page: "1", limit: "100", sort: "name", dir: "asc", all: "true" });
      if (activeClientId) params.set("clientId", String(activeClientId));
      const res = await fetch(`/api/document-folders?${params}`, { credentials: "include", signal });
      if (!res.ok) throw new Error("Could not load destination folders");
      return res.json();
    },
    enabled: Boolean(moveFolderTarget || moveDocTarget),
  });

  // Documents list query (shown inside a folder, in Unfiled, or in All documents)
  const showDocumentsList = currentFolder !== null || tab === "unfiled" || tab === "all";
  const documentsQuery = useQuery<{ items: WorkspaceDocument[]; total: number }>({
    queryKey: [
      "/api/documents",
      "workspace",
      currentFolder?.id ?? null,
      tab,
      activeClientId,
      search.trim(),
      typeFilter,
      statusFilter,
      sortField,
      sortDir,
      docPage,
    ],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        page: String(docPage),
        limit: String(DOC_PAGE_SIZE),
        sort: sortField,
        dir: sortDir,
      });
      if (currentFolder) params.set("folderId", String(currentFolder.id));
      else if (tab === "unfiled") params.set("folderId", "unfiled");
      if (activeClientId) params.set("clientId", String(activeClientId));
      if (search.trim()) params.set("q", search.trim());
      if (typeFilter !== "all") params.set("type", typeFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      const res = await fetch(`/api/documents?${params}`, { credentials: "include", signal });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Could not load documents (HTTP ${res.status})`);
      }
      const items = (await res.json()) as WorkspaceDocument[];
      const total = Number(res.headers.get("X-Total-Count") || items.length);
      return { items, total };
    },
    enabled: showDocumentsList,
    staleTime: 15_000,
  });

  // Attach-existing modal candidates (unfiled documents)
  const attachCandidatesQuery = useQuery<WorkspaceDocument[]>({
    queryKey: ["/api/documents", "attach-candidates", activeClientId, attachSearch.trim()],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ page: "1", limit: "50", folderId: "unfiled" });
      if (activeClientId) params.set("clientId", String(activeClientId));
      if (attachSearch.trim()) params.set("q", attachSearch.trim());
      const res = await fetch(`/api/documents?${params}`, { credentials: "include", signal });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: attachModalOpen,
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["/api/document-folders"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
  };

  // Folder mutations
  const saveFolderMutation = useMutation({
    mutationFn: async () => {
      const name = folderNameInput.trim();
      if (!name) throw new Error("Folder name is required.");
      if (folderDialog?.mode === "rename" && folderDialog.folder) {
        const res = await apiRequest("PATCH", `/api/document-folders/${folderDialog.folder.id}`, { name });
        return res.json();
      }
      const payload: Record<string, unknown> = {
        name,
        parentId: currentFolder?.id ?? null,
      };
      if (activeClientId) payload.clientId = activeClientId;
      const res = await apiRequest("POST", "/api/document-folders", payload);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: folderDialog?.mode === "rename" ? "Folder renamed" : "Folder created" });
      setFolderDialog(null);
      setFolderNameInput("");
      invalidateAll();
    },
    onError: (err) => toast({ title: "Folder action failed", description: parseErrorMessage(err, "Please try again."), variant: "destructive" }),
  });

  const deleteFolderMutation = useMutation({
    mutationFn: async (folder: DocumentFolder) => {
      const res = await apiRequest("DELETE", `/api/document-folders/${folder.id}`);
      return res.json();
    },
    onSuccess: (_data, folder) => {
      toast({ title: "Folder deleted", description: `"${folder.name}" and its contents were soft-deleted.` });
      if (currentFolder?.id === folder.id) setCurrentFolder(null);
      setDeleteFolderTarget(null);
      invalidateAll();
    },
    onError: (err) => toast({ title: "Could not delete folder", description: parseErrorMessage(err, "Please try again."), variant: "destructive" }),
  });

  const moveFolderMutation = useMutation({
    mutationFn: async ({ folderId, parentId }: { folderId: number; parentId: number | null }) => {
      const res = await apiRequest("POST", `/api/document-folders/${folderId}/move`, { parentId });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Folder moved" });
      setMoveFolderTarget(null);
      invalidateAll();
    },
    onError: (err) => toast({ title: "Could not move folder", description: parseErrorMessage(err, "Please try again."), variant: "destructive" }),
  });

  // Document mutations
  const uploadMutation = useMutation({
    mutationFn: async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (!list.length) return 0;
      let uploaded = 0;
      for (const file of list) {
        const form = new FormData();
        form.append("file", file);
        if (currentFolder) form.append("folderId", String(currentFolder.id));
        if (activeClientId) form.append("clientId", String(activeClientId));
        if (typeFilter !== "all") form.append("documentType", typeFilter);
        const res = await fetch("/api/documents/upload", {
          method: "POST",
          body: form,
          credentials: "include",
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.message || `Upload failed for ${file.name} (HTTP ${res.status})`);
        }
        uploaded += 1;
      }
      return uploaded;
    },
    onSuccess: (count) => {
      toast({ title: "Upload complete", description: `${count} document${count === 1 ? "" : "s"} uploaded.` });
      invalidateAll();
    },
    onError: (err) => toast({ title: "Upload failed", description: parseErrorMessage(err, "Could not upload file."), variant: "destructive" }),
  });

  const renameDocMutation = useMutation({
    mutationFn: async () => {
      if (!renameDocTarget) return;
      const name = docNameInput.trim();
      if (!name) throw new Error("Document name is required.");
      const res = await apiRequest("PATCH", `/api/documents/${renameDocTarget.id}/rename`, { name });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Document renamed" });
      setRenameDocTarget(null);
      setDocNameInput("");
      invalidateAll();
    },
    onError: (err) => toast({ title: "Rename failed", description: parseErrorMessage(err, "Could not rename document."), variant: "destructive" }),
  });

  const moveDocMutation = useMutation({
    mutationFn: async ({ documentIds, folderId }: { documentIds: number[]; folderId: number | null }) => {
      const res = await apiRequest("POST", "/api/document-folders/move", { documentIds, folderId });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Document filed" });
      setMoveDocTarget(null);
      setAttachModalOpen(false);
      setSelectedAttachIds([]);
      invalidateAll();
    },
    onError: (err) => toast({ title: "Move failed", description: parseErrorMessage(err, "Could not move document."), variant: "destructive" }),
  });

  const deleteDocMutation = useMutation({
    mutationFn: async (doc: WorkspaceDocument) => {
      const res = await apiRequest("DELETE", `/api/documents/${doc.id}`);
      return res.json();
    },
    onSuccess: (_data, doc) => {
      toast({ title: "Document removed", description: `"${doc.originalName}" was soft-deleted (retained in S3).` });
      setDeleteDocTarget(null);
      if (previewDoc?.id === doc.id) setPreviewDoc(null);
      invalidateAll();
    },
    onError: (err) => toast({ title: "Delete failed", description: parseErrorMessage(err, "Could not delete document."), variant: "destructive" }),
  });

  const summary = foldersQuery.data?.summary;
  const totalDocs = summary?.all.fileCount ?? 0;
  const pendingReview = summary?.pendingReview ?? 0;
  const filedDocs = summary?.filed?.fileCount ?? Math.max(0, totalDocs - (summary?.unfiled.fileCount ?? 0));
  const totalFolders = summary?.folderCount ?? foldersQuery.data?.total ?? 0;
  const folders = foldersQuery.data?.folders ?? [];
  const totalFolderPages = Math.max(1, Math.ceil((foldersQuery.data?.total ?? 0) / FOLDER_PAGE_SIZE));
  const breadcrumbs = foldersQuery.data?.breadcrumbs ?? [];
  const documents = documentsQuery.data?.items ?? [];
  const totalDocPages = Math.max(1, Math.ceil((documentsQuery.data?.total ?? 0) / DOC_PAGE_SIZE));

  const showFoldersSection = tab === "root" || currentFolder !== null;
  const moveFolderOptions = useMemo(() => {
    const all = allFoldersQuery.data?.folders ?? [];
    if (!moveFolderTarget) return all;
    return all.filter(f => f.id !== moveFolderTarget.id);
  }, [allFoldersQuery.data, moveFolderTarget]);

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (!currentFolder) return;
    if (e.dataTransfer.files?.length) {
      uploadMutation.mutate(e.dataTransfer.files);
    }
  };

  return (
    <div className="flex h-full min-h-0 bg-[#07111d] text-slate-100">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav title="Documents" />
        <main
          className="custom-scrollbar min-h-0 flex-1 overflow-y-auto"
          onDragOver={(e) => {
            if (!currentFolder) return;
            e.preventDefault();
            if (!isDragging) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setIsDragging(false);
          }}
          onDrop={handleDropFiles}
        >
        <div className="mx-auto w-full max-w-[1440px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
          {/* Hidden shared file input */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                uploadMutation.mutate(e.target.files);
                e.target.value = "";
              }
            }}
          />

          {/* Header & Breadcrumbs */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <nav aria-label="Breadcrumb" className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-teal-400/90">
                <button
                  type="button"
                  onClick={() => { setCurrentFolder(null); setTab("root"); }}
                  className="hover:text-teal-300"
                >
                  TPF
                </button>
                <span className="text-slate-500">/</span>
                <button
                  type="button"
                  onClick={() => { setCurrentFolder(null); setTab("root"); }}
                  className="hover:text-teal-300"
                >
                  CLIENT RECORDS
                </button>
                {breadcrumbs.map((crumb) => (
                  <span key={crumb.id} className="inline-flex items-center gap-1.5">
                    <span className="text-slate-500">/</span>
                    <button
                      type="button"
                      onClick={() => { setCurrentFolder({ id: crumb.id, name: crumb.name }); setTab("root"); }}
                      className="max-w-[200px] truncate hover:text-teal-300"
                    >
                      {crumb.name}
                    </button>
                  </span>
                ))}
              </nav>
              <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {currentFolder ? currentFolder.name : "Documents"}
              </h1>
              <p className="mt-1 text-sm text-slate-400">
                Client, broker, and invoice documents in one place.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {currentFolder && (
                <>
                  <button
                    type="button"
                    onClick={() => { setSelectedAttachIds([]); setAttachSearch(""); setAttachModalOpen(true); }}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-[#0d1c2e] px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:border-teal-400/50 hover:bg-[#11243a]"
                  >
                    <Link2 className="h-3.5 w-3.5 text-teal-400" />
                    Attach existing
                  </button>
                  <button
                    type="button"
                    disabled={uploadMutation.isPending}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-teal-400/40 bg-teal-500/20 px-4 py-2 text-xs font-semibold text-teal-100 transition hover:bg-teal-500/30 disabled:opacity-50"
                  >
                    {uploadMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {uploadMutation.isPending ? "Uploading..." : "Upload"}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Top-level 4 Stat Cards */}
          <section aria-label="Document summary statistics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Total documents", value: totalDocs, icon: FileText },
              { label: "Pending review", value: pendingReview, icon: Clock },
              { label: "Filed documents", value: filedDocs, icon: FileCheck2 },
              { label: "Folders", value: totalFolders, icon: FolderIcon },
            ].map(({ label, value, icon: Icon }) => (
              <div
                key={label}
                className="flex items-center gap-4 rounded-2xl border border-[#1a3147] bg-[#0c1a2a]/90 px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-teal-400/25 bg-teal-500/10 text-teal-300">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-2xl font-bold tabular-nums tracking-tight text-white">
                    {value.toLocaleString()}
                  </p>
                  <p className="text-xs font-medium text-slate-400">{label}</p>
                </div>
              </div>
            ))}
          </section>

          {/* Tabs + Toolbar Container */}
          <section className="space-y-3 rounded-2xl border border-[#1a3147] bg-[#0b1726]/90 p-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.22)]">
            {/* Navigation Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 rounded-xl border border-[#1b334a] bg-[#081320] p-1">
                {([
                  ["root", "Root"],
                  ["unfiled", "Unfiled"],
                  ["all", "All documents"],
                ] as const).map(([key, label]) => {
                  const active = tab === key && (key !== "root" || currentFolder === null);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setTab(key);
                        setCurrentFolder(null);
                      }}
                      className={cn(
                        "rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                        active
                          ? "border border-teal-400/45 bg-teal-500/15 text-teal-200"
                          : "border border-transparent text-slate-400 hover:text-slate-200",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {currentFolder && (
                <button
                  type="button"
                  onClick={() => {
                    const parentCrumb = breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2] : null;
                    setCurrentFolder(parentCrumb ? { id: parentCrumb.id, name: parentCrumb.name } : null);
                  }}
                  className="text-xs font-medium text-teal-300 hover:text-teal-200"
                >
                  ← Up one level
                </button>
              )}
            </div>

            {/* Toolbar Row */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Search */}
              <div className="relative min-w-[190px] flex-1 sm:max-w-[240px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search this carrier..."
                  aria-label="Search documents and folders"
                  className="h-9 w-full rounded-xl border border-[#1d364f] bg-[#081320] pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-400/60 focus:outline-none"
                />
              </div>

              {/* Sort dropdown + direction toggle */}
              <div className="inline-flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-400">Sort</span>
                <select
                  aria-label="Sort by"
                  value={sortField}
                  onChange={(e) => setSortField(e.target.value as SortField)}
                  className="h-9 rounded-xl border border-[#1d364f] bg-[#081320] px-2.5 text-xs text-slate-100 focus:border-teal-400/60 focus:outline-none"
                >
                  {SORT_OPTIONS.map(([val, label]) => (
                    <option key={val} value={val}>{label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  title={sortDir === "desc" ? "Descending" : "Ascending"}
                  aria-label="Toggle sort direction"
                  onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#1d364f] bg-[#081320] text-slate-300 transition hover:border-teal-400/50 hover:text-teal-200"
                >
                  {sortDir === "desc" ? <ArrowDown className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
                </button>
              </div>

              {/* Refresh */}
              <button
                type="button"
                title="Refresh"
                aria-label="Refresh documents"
                onClick={invalidateAll}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#1d364f] bg-[#081320] text-slate-300 transition hover:border-teal-400/50 hover:text-teal-200"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", (foldersQuery.isFetching || documentsQuery.isFetching) && "animate-spin")} />
              </button>

              {/* Grid / List toggle */}
              <div className="inline-flex items-center rounded-xl border border-[#1d364f] bg-[#081320] p-0.5">
                <button
                  type="button"
                  aria-label="Grid view"
                  onClick={() => setViewMode("grid")}
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-lg transition",
                    viewMode === "grid" ? "bg-teal-500/20 text-teal-200" : "text-slate-400 hover:text-slate-200",
                  )}
                >
                  <Grid2X2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="List view"
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-lg transition",
                    viewMode === "list" ? "bg-teal-500/20 text-teal-200" : "text-slate-400 hover:text-slate-200",
                  )}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Filter dropdowns: All clients, All types, All statuses */}
              <select
                aria-label="Filter by carrier"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="h-9 min-w-[145px] max-w-[200px] rounded-xl border border-[#1d364f] bg-[#081320] px-2.5 text-xs text-slate-100 focus:border-teal-400/60 focus:outline-none"
              >
                <option value="all">All clients</option>
                {(clientsQuery.data ?? []).map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>

              <select
                aria-label="Filter by document type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="h-9 min-w-[130px] rounded-xl border border-[#1d364f] bg-[#081320] px-2.5 text-xs text-slate-100 focus:border-teal-400/60 focus:outline-none"
              >
                {TYPE_OPTIONS.map(([val, label]) => (
                  <option key={val} value={val}>{label}</option>
                ))}
              </select>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 min-w-[125px] rounded-xl border border-[#1d364f] bg-[#081320] px-2.5 text-xs text-slate-100 focus:border-teal-400/60 focus:outline-none"
              >
                {STATUS_OPTIONS.map(([val, label]) => (
                  <option key={val} value={val}>{label}</option>
                ))}
              </select>

              {/* New folder button */}
              <button
                type="button"
                onClick={() => {
                  setFolderNameInput("");
                  setFolderDialog({ mode: "create" });
                }}
                className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#24425e] bg-[#0f2236] px-3.5 text-xs font-semibold text-white transition hover:border-teal-400/60 hover:bg-[#142c44]"
              >
                <FolderPlus className="h-3.5 w-3.5 text-teal-300" />
                New folder
              </button>
            </div>
          </section>

          {/* Drag-and-drop overlay notice */}
          {isDragging && (
            <div className="rounded-2xl border-2 border-dashed border-teal-400/70 bg-teal-500/10 px-6 py-8 text-center text-sm font-medium text-teal-200">
              Drop files anywhere to upload into {currentFolder ? `"${currentFolder.name}"` : "Unfiled documents"}
            </div>
          )}

          {/* Folders Section */}
          {showFoldersSection && (
            <section aria-label="Folders" className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
                  {currentFolder ? "SUBFOLDERS" : "FOLDERS"}
                </h2>
                <span className="inline-flex items-center rounded-full border border-[#1e3750] bg-[#0c1b2c] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-300">
                  {folders.length}
                </span>
              </div>

              {foldersQuery.isError ? (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-950/30 p-5 text-sm text-rose-200">
                  {parseErrorMessage(foldersQuery.error, "Unable to load folders.")}
                </div>
              ) : foldersQuery.isLoading ? (
                <div className="flex items-center gap-2 rounded-2xl border border-[#1a3147] bg-[#0c1a2a]/60 px-4 py-8 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-teal-400" /> Loading folders...
                </div>
              ) : folders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#1e3750] bg-[#0a1624]/70 px-6 py-10 text-center">
                  <p className="text-sm font-medium text-slate-300">
                    {currentFolder ? "No subfolders inside this folder yet." : "No folders found for this view."}
                  </p>
                  <button
                    type="button"
                    onClick={() => { setFolderNameInput(""); setFolderDialog({ mode: "create" }); }}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-teal-400/40 bg-teal-500/15 px-3.5 py-1.5 text-xs font-semibold text-teal-200 hover:bg-teal-500/25"
                  >
                    <FolderPlus className="h-3.5 w-3.5" /> Create folder
                  </button>
                </div>
              ) : viewMode === "grid" ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {folders.map((folder) => (
                    <div
                      key={folder.id}
                      onClick={() => setCurrentFolder({ id: folder.id, name: folder.name })}
                      className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-[#1b334a] bg-[#0c1a2b]/95 p-4 transition hover:border-teal-400/55 hover:bg-[#0f2136] shadow-[0_6px_20px_rgba(0,0,0,0.25)]"
                    >
                      <div className="flex flex-col items-center pt-1 text-center">
                        <FolderGlyph className="h-12 w-14 transition-transform group-hover:scale-105" />
                        <p className="mt-3 line-clamp-2 text-sm font-bold uppercase tracking-wide text-white">
                          {folder.name}
                        </p>
                        <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                          FOLDER{folder.subfolderCount ? ` · ${folder.subfolderCount} SUB` : ""}
                        </p>
                        {!activeClientId && folder.clientName && (
                          <p className="mt-1 max-w-full truncate rounded-full border border-teal-400/20 bg-teal-500/10 px-2 py-0.5 text-[10px] text-teal-200">
                            {folder.clientName}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 border-t border-[#172c41] pt-3">
                        <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                          <span>{folder.fileCount} {folder.fileCount === 1 ? "file" : "files"}</span>
                          <span>{formatBytes(folder.sizeBytes)}</span>
                        </div>
                        <div className="mt-2.5 flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {folder.canRename && (
                            <>
                              <button
                                type="button"
                                title="Rename folder"
                                aria-label={`Rename ${folder.name}`}
                                onClick={() => {
                                  setFolderNameInput(folder.name);
                                  setFolderDialog({ mode: "rename", folder });
                                }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 transition hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move folder"
                                aria-label={`Move ${folder.name}`}
                                onClick={() => setMoveFolderTarget(folder)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 transition hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Delete folder"
                                aria-label={`Delete ${folder.name}`}
                                onClick={() => setDeleteFolderTarget(folder)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 transition hover:border-rose-400/60 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-[#1b334a] bg-[#0c1a2b]/95">
                  <div className="divide-y divide-[#172c41]">
                    {folders.map((folder) => (
                      <div
                        key={folder.id}
                        onClick={() => setCurrentFolder({ id: folder.id, name: folder.name })}
                        className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition hover:bg-[#10243a]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <FolderGlyph className="h-7 w-8 shrink-0" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold uppercase tracking-wide text-white">{folder.name}</p>
                            <p className="text-[11px] text-slate-400">
                              {folder.fileCount} {folder.fileCount === 1 ? "file" : "files"} · {formatBytes(folder.sizeBytes)}
                              {folder.subfolderCount ? ` · ${folder.subfolderCount} subfolder(s)` : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {folder.canRename && (
                            <>
                              <button
                                type="button"
                                aria-label={`Rename ${folder.name}`}
                                onClick={() => { setFolderNameInput(folder.name); setFolderDialog({ mode: "rename", folder }); }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${folder.name}`}
                                onClick={() => setMoveFolderTarget(folder)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${folder.name}`}
                                onClick={() => setDeleteFolderTarget(folder)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-rose-400/60 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <ChevronRight className="h-4 w-4 text-slate-500" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {totalFolderPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
                  <span>Page {folderPage} of {totalFolderPages}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={folderPage <= 1}
                      onClick={() => setFolderPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-[#1d364f] bg-[#081320] px-3 py-1.5 text-slate-200 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={folderPage >= totalFolderPages}
                      onClick={() => setFolderPage((p) => Math.min(totalFolderPages, p + 1))}
                      className="rounded-lg border border-[#1d364f] bg-[#081320] px-3 py-1.5 text-slate-200 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Documents Section (inside a folder, Unfiled, or All documents search list) */}
          {showDocumentsList && (
            <section aria-label="Documents list" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
                    {currentFolder ? `FILES IN ${currentFolder.name}` : tab === "unfiled" ? "UNFILED DOCUMENTS" : "ALL DOCUMENTS"}
                  </h2>
                  <span className="inline-flex items-center rounded-full border border-[#1e3750] bg-[#0c1b2c] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-300">
                    {documentsQuery.data?.total ?? 0}
                  </span>
                </div>
                {currentFolder && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-300 hover:text-teal-200"
                  >
                    <Upload className="h-3.5 w-3.5" /> Upload file here
                  </button>
                )}
              </div>

              {documentsQuery.isError ? (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-950/30 p-5 text-sm text-rose-200">
                  {parseErrorMessage(documentsQuery.error, "Unable to load documents.")}
                </div>
              ) : documentsQuery.isLoading ? (
                <div className="flex items-center gap-2 rounded-2xl border border-[#1a3147] bg-[#0c1a2a]/60 px-4 py-8 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-teal-400" /> Loading documents...
                </div>
              ) : documents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#1e3750] bg-[#0a1624]/70 px-6 py-10 text-center">
                  <p className="text-sm font-medium text-slate-300">No documents in this view.</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {currentFolder ? "Drag and drop files here or click Upload to add documents." : "No matching documents found."}
                  </p>
                </div>
              ) : currentFolder && viewMode === "grid" ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {documents.map((doc) => {
                    const cls = documentClassificationLabel(documentClassification(doc));
                    return (
                      <div
                        key={doc.id}
                        className="flex flex-col justify-between rounded-2xl border border-[#1b334a] bg-[#0c1a2b]/95 p-4 transition hover:border-teal-400/50 shadow-[0_6px_20px_rgba(0,0,0,0.22)]"
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1f3b55] bg-[#081422]">
                            <FileTypeIcon mimeType={doc.mimeType} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              title={doc.originalName}
                              onClick={() => setPreviewDoc(doc)}
                              className="w-full text-left text-sm font-semibold text-white hover:text-teal-200 whitespace-normal break-all line-clamp-2"
                            >
                              {doc.originalName}
                            </button>
                            <p className="mt-1 text-[11px] text-slate-400">{cls}</p>
                          </div>
                        </div>

                        <div className="mt-4 space-y-2.5 border-t border-[#172c41] pt-3">
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span className="tabular-nums">{formatBytes(doc.compressedSize ?? doc.size)}</span>
                            <span>{formatDate(doc.createdAt)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <StatusPill status={doc.processingState || doc.status} />
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                title="Preview"
                                aria-label={`Preview ${doc.originalName}`}
                                onClick={() => setPreviewDoc(doc)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <a
                                href={`/api/documents/${doc.id}/download`}
                                title="Download"
                                aria-label={`Download ${doc.originalName}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                              <button
                                type="button"
                                title="Rename"
                                aria-label={`Rename ${doc.originalName}`}
                                onClick={() => { setRenameDocTarget(doc); setDocNameInput(doc.originalName); }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move"
                                aria-label={`Move ${doc.originalName}`}
                                onClick={() => setMoveDocTarget(doc)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Delete"
                                aria-label={`Delete ${doc.originalName}`}
                                onClick={() => setDeleteDocTarget(doc)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-rose-400/60 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-[#1b334a] bg-[#0c1a2b]/95">
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#182e44] text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                        <th className="px-4 py-3">File name</th>
                        {!currentFolder && <th className="px-3 py-3">Folder</th>}
                        <th className="px-3 py-3">Type</th>
                        <th className="px-3 py-3">Size</th>
                        <th className="px-3 py-3">Uploaded</th>
                        <th className="px-3 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#15293d]">
                      {documents.map((doc) => {
                        const cls = documentClassificationLabel(documentClassification(doc));
                        return (
                          <tr key={doc.id} className="transition hover:bg-[#10243a]">
                            <td className="max-w-[320px] px-4 py-3">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <FileTypeIcon mimeType={doc.mimeType} />
                                <div className="min-w-0 flex-1">
                                  <button
                                    type="button"
                                    title={doc.originalName}
                                    onClick={() => setPreviewDoc(doc)}
                                    className="whitespace-normal break-all text-left font-semibold text-white hover:text-teal-200"
                                  >
                                    {doc.originalName}
                                  </button>
                                  {doc.carrierName && (
                                    <p className="truncate text-[11px] text-slate-400">{doc.carrierName}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            {!currentFolder && (
                              <td className="px-3 py-3">
                                {doc.folderId && doc.folderName ? (
                                  <button
                                    type="button"
                                    onClick={() => { setTab("root"); setCurrentFolder({ id: doc.folderId!, name: doc.folderName! }); }}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-teal-400/30 bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-200 hover:bg-teal-500/20"
                                  >
                                    <FolderIcon className="h-3 w-3 shrink-0" />
                                    <span className="max-w-[140px] truncate">{doc.folderName}</span>
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center rounded-lg border border-slate-600/50 bg-slate-800/60 px-2 py-0.5 text-[11px] text-slate-400">
                                    Unfiled
                                  </span>
                                )}
                              </td>
                            )}
                            <td className="px-3 py-3 text-slate-300">{cls}</td>
                            <td className="px-3 py-3 tabular-nums text-slate-300">{formatBytes(doc.compressedSize ?? doc.size)}</td>
                            <td className="px-3 py-3 text-slate-300">{formatDate(doc.createdAt)}</td>
                            <td className="px-3 py-3"><StatusPill status={doc.processingState || doc.status} /></td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  title="Preview"
                                  onClick={() => setPreviewDoc(doc)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                <a
                                  href={`/api/documents/${doc.id}/download`}
                                  title="Download"
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                                <button
                                  type="button"
                                  title="Rename"
                                  onClick={() => { setRenameDocTarget(doc); setDocNameInput(doc.originalName); }}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Move"
                                  onClick={() => setMoveDocTarget(doc)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-teal-400/60 hover:text-teal-200"
                                >
                                  <FolderInput className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete"
                                  onClick={() => setDeleteDocTarget(doc)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#223d58] bg-[#0a1626] text-slate-300 hover:border-rose-400/60 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination */}
              {totalDocPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
                  <span>Page {docPage} of {totalDocPages}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={docPage <= 1}
                      onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-[#1d364f] bg-[#081320] px-3 py-1.5 text-slate-200 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={docPage >= totalDocPages}
                      onClick={() => setDocPage((p) => Math.min(totalDocPages, p + 1))}
                      className="rounded-lg border border-[#1d364f] bg-[#081320] px-3 py-1.5 text-slate-200 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
        </main>
      </div>

      {/* Create / Rename Folder Modal */}
      <Dialog open={Boolean(folderDialog)} onOpenChange={(open) => !open && setFolderDialog(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>{folderDialog?.mode === "rename" ? "Rename folder" : "New folder"}</DialogTitle>
            <DialogDescription className="text-slate-400">
              {folderDialog?.mode === "rename"
                ? "Update the display name of this folder."
                : currentFolder
                  ? `Create a subfolder inside "${currentFolder.name}".`
                  : "Create a top-level folder."}
            </DialogDescription>
          </DialogHeader>
          <input
            type="text"
            autoFocus
            value={folderNameInput}
            onChange={(e) => setFolderNameInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") saveFolderMutation.mutate(); }}
            placeholder="Folder name"
            className="h-10 w-full rounded-xl border border-[#24425e] bg-[#081320] px-3 text-sm text-white placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
          />
          <DialogFooter>
            <button
              type="button"
              onClick={() => setFolderDialog(null)}
              className="rounded-xl border border-[#24425e] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saveFolderMutation.isPending || !folderNameInput.trim()}
              onClick={() => saveFolderMutation.mutate()}
              className="rounded-xl bg-teal-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-400 disabled:opacity-50"
            >
              {saveFolderMutation.isPending ? "Saving..." : folderDialog?.mode === "rename" ? "Save name" : "Create folder"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Folder Confirmation Modal */}
      <Dialog open={Boolean(deleteFolderTarget)} onOpenChange={(open) => !open && setDeleteFolderTarget(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Delete folder "{deleteFolderTarget?.name}"?</DialogTitle>
            <DialogDescription className="text-slate-400">
              This will soft-delete the folder, any subfolders, and all documents inside it from the workspace. Files remain preserved in S3 storage.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setDeleteFolderTarget(null)}
              className="rounded-xl border border-[#24425e] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteFolderMutation.isPending}
              onClick={() => deleteFolderTarget && deleteFolderMutation.mutate(deleteFolderTarget)}
              className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
            >
              {deleteFolderMutation.isPending ? "Deleting..." : "Delete folder"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Move Folder Modal */}
      <Dialog open={Boolean(moveFolderTarget)} onOpenChange={(open) => !open && setMoveFolderTarget(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Move folder "{moveFolderTarget?.name}"</DialogTitle>
            <DialogDescription className="text-slate-400">Choose a destination folder or move back to Root.</DialogDescription>
          </DialogHeader>
          <div className="max-h-64 space-y-1.5 overflow-y-auto">
            <button
              type="button"
              onClick={() => moveFolderTarget && moveFolderMutation.mutate({ folderId: moveFolderTarget.id, parentId: null })}
              className="flex w-full items-center justify-between rounded-xl border border-[#1d364f] bg-[#081320] px-3 py-2 text-left text-xs font-semibold text-teal-200 hover:border-teal-400/60"
            >
              <span>Root (top level)</span>
            </button>
            {moveFolderOptions.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => moveFolderTarget && moveFolderMutation.mutate({ folderId: moveFolderTarget.id, parentId: f.id })}
                className="flex w-full items-center justify-between rounded-xl border border-[#1d364f] bg-[#081320] px-3 py-2 text-left text-xs text-slate-200 hover:border-teal-400/60"
              >
                <span className="truncate font-medium">{f.name}</span>
                <span className="text-[11px] text-slate-400">{f.fileCount} files</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Rename Document Modal */}
      <Dialog open={Boolean(renameDocTarget)} onOpenChange={(open) => !open && setRenameDocTarget(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Rename document</DialogTitle>
            <DialogDescription className="text-slate-400">Updates the display name only; the S3 key stays unchanged.</DialogDescription>
          </DialogHeader>
          <input
            type="text"
            autoFocus
            value={docNameInput}
            onChange={(e) => setDocNameInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") renameDocMutation.mutate(); }}
            className="h-10 w-full rounded-xl border border-[#24425e] bg-[#081320] px-3 text-sm text-white focus:border-teal-400 focus:outline-none"
          />
          <DialogFooter>
            <button
              type="button"
              onClick={() => setRenameDocTarget(null)}
              className="rounded-xl border border-[#24425e] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={renameDocMutation.isPending || !docNameInput.trim()}
              onClick={() => renameDocMutation.mutate()}
              className="rounded-xl bg-teal-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-400 disabled:opacity-50"
            >
              {renameDocMutation.isPending ? "Saving..." : "Save name"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Move Document Modal */}
      <Dialog open={Boolean(moveDocTarget)} onOpenChange={(open) => !open && setMoveDocTarget(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Move "{moveDocTarget?.originalName}"</DialogTitle>
            <DialogDescription className="text-slate-400">Select a destination folder or move to Unfiled.</DialogDescription>
          </DialogHeader>
          <div className="max-h-64 space-y-1.5 overflow-y-auto">
            <button
              type="button"
              onClick={() => moveDocTarget && moveDocMutation.mutate({ documentIds: [moveDocTarget.id], folderId: null })}
              className="flex w-full items-center justify-between rounded-xl border border-[#1d364f] bg-[#081320] px-3 py-2 text-left text-xs font-semibold text-slate-300 hover:border-teal-400/60"
            >
              <span>Unfiled</span>
            </button>
            {(allFoldersQuery.data?.folders ?? []).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => moveDocTarget && moveDocMutation.mutate({ documentIds: [moveDocTarget.id], folderId: f.id })}
                className="flex w-full items-center justify-between rounded-xl border border-[#1d364f] bg-[#081320] px-3 py-2 text-left text-xs text-slate-200 hover:border-teal-400/60"
              >
                <span className="truncate font-medium">{f.name}</span>
                <span className="text-[11px] text-slate-400">{f.fileCount} files</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Document Confirmation Modal */}
      <Dialog open={Boolean(deleteDocTarget)} onOpenChange={(open) => !open && setDeleteDocTarget(null)}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Delete "{deleteDocTarget?.originalName}"?</DialogTitle>
            <DialogDescription className="text-slate-400">
              This will soft-delete the document from folder views and mark it deleted in Postgres. The file will not be deleted from S3.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setDeleteDocTarget(null)}
              className="rounded-xl border border-[#24425e] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteDocMutation.isPending}
              onClick={() => deleteDocTarget && deleteDocMutation.mutate(deleteDocTarget)}
              className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
            >
              {deleteDocMutation.isPending ? "Deleting..." : "Delete document"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Attach Existing Documents Modal */}
      <Dialog open={attachModalOpen} onOpenChange={setAttachModalOpen}>
        <DialogContent className="border-[#1e3750] bg-[#0c1a2b] text-slate-100">
          <DialogHeader>
            <DialogTitle>Attach existing documents to "{currentFolder?.name}"</DialogTitle>
            <DialogDescription className="text-slate-400">Select unfiled documents to file into this folder.</DialogDescription>
          </DialogHeader>
          <input
            type="text"
            value={attachSearch}
            onChange={(e) => setAttachSearch(e.target.value)}
            placeholder="Search unfiled documents..."
            className="h-9 w-full rounded-xl border border-[#24425e] bg-[#081320] px-3 text-xs text-white placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
          />
          <div className="max-h-60 space-y-1 overflow-y-auto">
            {(attachCandidatesQuery.data ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No unfiled documents available.</p>
            ) : (attachCandidatesQuery.data ?? []).map((doc) => {
              const checked = selectedAttachIds.includes(doc.id);
              return (
                <label
                  key={doc.id}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
                    checked ? "border-teal-400/60 bg-teal-500/15 text-white" : "border-[#1d364f] bg-[#081320] text-slate-200",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedAttachIds((prev) =>
                          e.target.checked ? [...prev, doc.id] : prev.filter((id) => id !== doc.id),
                        )
                      }
                    />
                    <span className="truncate">{doc.originalName}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-slate-400">{formatBytes(doc.size)}</span>
                </label>
              );
            })}
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setAttachModalOpen(false)}
              className="rounded-xl border border-[#24425e] px-4 py-2 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!currentFolder || selectedAttachIds.length === 0 || moveDocMutation.isPending}
              onClick={() =>
                currentFolder && moveDocMutation.mutate({ documentIds: selectedAttachIds, folderId: currentFolder.id })
              }
              className="rounded-xl bg-teal-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-400 disabled:opacity-50"
            >
              Attach ({selectedAttachIds.length})
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Inline Document Preview Drawer */}
      <DocumentPreviewDrawer
        document={previewDoc}
        onClose={() => setPreviewDoc(null)}
        onDownload={(id) => {
          window.open(`/api/documents/${id}/download`, "_blank", "noopener,noreferrer");
        }}
        onRename={(doc) => {
          setPreviewDoc(null);
          const found = documents.find((d) => d.id === doc.id) ?? previewDoc;
          if (found) {
            setRenameDocTarget(found);
            setDocNameInput(found.originalName);
          }
        }}
        onMove={(id) => {
          setPreviewDoc(null);
          const found = documents.find((d) => d.id === id) ?? previewDoc;
          if (found) setMoveDocTarget(found);
        }}
      />
    </div>
  );
}
