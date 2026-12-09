import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DocumentFolder, DocumentFoldersResponse, DocumentFolderSelection } from "@shared/document-folders";
import { apiRequest } from "@/lib/queryClient";
import { NeuButton, NeuInput } from "@/styles/neu/components";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, ChevronLeft, ChevronRight, FilePlus2, FolderPlus, Grid2X2, List, Loader2, Pencil, RefreshCw, Search, Upload, X, MoveRight } from "lucide-react";

const PAGE_SIZE = 12;
const FOLDER_QUERY_KEY = ["/api/document-folders"] as const;

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function messageFor(error: Error) {
  try {
    const parsed = JSON.parse(error.message) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // The API client may return a plain-text error message.
  }
  return error.message;
}

function FolderGlyph({ className = "" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 48" aria-hidden="true" fill="none">
      <path d="M4 11.5c0-2.2 1.8-4 4-4h17l6 6h25c2.2 0 4 1.8 4 4v23c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4v-29Z" fill="#C75F1E" />
      <path d="M4 17c0-2.2 1.8-4 4-4h48c2.2 0 4 1.8 4 4v23c0 2.2-1.8 4-4 4H8c-2.2 0-4-1.8-4-4V17Z" fill="#F58232" />
      <path d="M8 19.5c0-1.1.9-2 2-2h44c1.1 0 2 .9 2 2v18c0 1.1-.9 2-2 2H10c-1.1 0-2-.9-2-2v-18Z" fill="#E96E22" />
      <path d="M9 18h44c1.1 0 2 .9 2 2v3H9v-5Z" fill="#FFB35E" />
      <path d="M10.5 27h40" stroke="#FF9A45" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9 41.5h45" stroke="#B84D16" strokeWidth="1.5" strokeLinecap="round" opacity=".7" />
      <path d="M7 14h16" stroke="#FFD08A" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

async function loadFolders(page: number, q: string, sort: string, signal?: AbortSignal, parentId: number | null = null, all = false) {
  const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), sort });
  if (parentId !== null) params.set("parentId", String(parentId));
  if (all) params.set("all", "true");
  if (q.trim()) params.set("q", q.trim());
  const response = await fetch(`/api/document-folders?${params}`, { credentials: "include", signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || `Folders could not be loaded (HTTP ${response.status}).`);
  }
  return response.json() as Promise<DocumentFoldersResponse>;
}

type UploadProgressState = {
  active: boolean;
  currentName?: string;
  completed: number;
  total: number;
  errors: string[];
};

type FolderBrowserProps = {
  selection: DocumentFolderSelection;
  onSelect: (selection: DocumentFolderSelection) => void;
  moveDocumentId: number | null;
  onMoveDialogChange: (id: number | null) => void;
  onNewDocument?: () => void;
  onUploadFiles?: (files: FileList | File[]) => void;
  uploadProgress?: UploadProgressState;
  onClearUploadErrors?: () => void;
  onBreadcrumbsLoaded?: (breadcrumbs: { id: number; name: string }[]) => void;
};

export function FolderBrowser({
  selection,
  onSelect,
  moveDocumentId,
  onMoveDialogChange,
  onNewDocument,
  onUploadFiles,
  uploadProgress,
  onClearUploadErrors,
}: FolderBrowserProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"name" | "newest">("name");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [formOpen, setFormOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<DocumentFolder | null>(null);
  const [folderName, setFolderName] = useState("");
  const [formError, setFormError] = useState("");
  const [moveSearch, setMoveSearch] = useState("");
  const [movePage, setMovePage] = useState(1);
  const [moveError, setMoveError] = useState("");
  const [moveFolderTarget, setMoveFolderTarget] = useState<DocumentFolder | null>(null);
  const parentId = selection.kind === "folder" ? selection.id : null;
  const showFolders = selection.kind === "root" || selection.kind === "folder";
  const moving = moveDocumentId !== null || moveFolderTarget !== null;

  const foldersQuery = useQuery({
    queryKey: [...FOLDER_QUERY_KEY, page, PAGE_SIZE, search.trim(), sort, parentId],
    queryFn: ({ signal }) => loadFolders(page, search, sort, signal, parentId),
    enabled: showFolders,
    staleTime: 15_000,
  });
  const moveChoicesQuery = useQuery({
    queryKey: [...FOLDER_QUERY_KEY, "move-targets", movePage, moveSearch.trim()],
    queryFn: ({ signal }) => loadFolders(movePage, moveSearch, "name", signal, null, true),
    enabled: moving,
  });
  const folderMutation = useMutation({
    mutationFn: async () => {
      const name = folderName.trim();
      if (!name || name.length > 100) throw new Error("Folder name must be between 1 and 100 characters.");
      const response = await apiRequest(renameTarget ? "PATCH" : "POST", renameTarget ? `/api/document-folders/${renameTarget.id}` : "/api/document-folders", renameTarget ? { name } : { name, parentId });
      return response.json() as Promise<DocumentFolder>;
    },
    onSuccess: async created => {
      if (!renameTarget) {
        const previous = foldersQuery.data;
        if (previous) queryClient.setQueryData([...FOLDER_QUERY_KEY, 1, PAGE_SIZE, "", "newest", parentId], {
          ...previous, page: 1, total: previous.total + 1, folders: [created, ...previous.folders.filter(f => f.id !== created.id)].slice(0, PAGE_SIZE),
        });
        setSort("newest");
      }
      setFormOpen(false);
      setRenameTarget(null);
      setFolderName("");
      setFormError("");
      setPage(1);
      setSearch("");
      await queryClient.invalidateQueries({ queryKey: FOLDER_QUERY_KEY });
    },
    onError: (error: Error) => setFormError(messageFor(error)),
  });
  const moveMutation = useMutation({
    mutationFn: async (folderId: number | null) => {
      if (moveFolderTarget) {
        await apiRequest("POST", `/api/document-folders/${moveFolderTarget.id}/move`, { parentId: folderId });
        return;
      }
      if (moveDocumentId === null) throw new Error("Choose a document to file.");
      await apiRequest("POST", "/api/document-folders/move", { documentIds: [moveDocumentId], folderId });
    },
    onSuccess: async () => {
      onMoveDialogChange(null);
      setMoveFolderTarget(null);
      setMoveError("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: FOLDER_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["/api/documents"] }),
      ]);
    },
    onError: (error: Error) => setMoveError(messageFor(error)),
  });

  const openCreate = () => {
    setRenameTarget(null);
    setFolderName("");
    setFormError("");
    setFormOpen(true);
  };
  const selectFolder = (value: DocumentFolderSelection) => { setPage(1); setSearch(""); onSelect(value); };
  const openRename = (folder: DocumentFolder) => {
    setRenameTarget(folder);
    setFolderName(folder.name);
    setFormError("");
    setFormOpen(true);
  };
  const totalPages = Math.max(1, Math.ceil((foldersQuery.data?.total ?? 0) / PAGE_SIZE));
  const moveTotalPages = Math.max(1, Math.ceil((moveChoicesQuery.data?.total ?? 0) / PAGE_SIZE));
  return (
    <section
      className={`relative overflow-hidden rounded-xl border bg-[#0d1d2e] text-[#e1eaf3] shadow-[0_16px_35px_rgba(7,19,32,.18)] transition-colors ${isDragging ? "border-[#38bdf8] ring-2 ring-[#38bdf8]/40" : "border-[#263d55]"}`}
      aria-label="Document folders"
      onDragOver={(e) => {
        if (!onUploadFiles) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (onUploadFiles && e.dataTransfer.files?.length) {
          onUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0a1b2e]/90 text-center">
          <Upload className="h-9 w-9 text-[#38bdf8]" />
          <p className="mt-2 text-sm font-semibold text-white">
            Drop files to upload{selection.kind === "folder" ? ` into ${selection.name}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-[#95b1ca]">PDF, images, spreadsheets, and documents up to 25 MB</p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#263d55] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2" aria-label="Document locations">
          {([
            { kind: "root", label: "Root" },
            { kind: "unfiled", label: "Unfiled" },
            { kind: "all", label: "All documents" },
          ] as const).map(item => (
            <button
              key={item.kind}
              type="button"
              onClick={() => selectFolder({ kind: item.kind })}
              aria-current={selection.kind === item.kind ? "page" : undefined}
              className={`min-h-9 rounded-md border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c] ${selection.kind === item.kind ? "border-[#52708e] bg-[#243c55] text-white" : "border-[#30465c] bg-[#14283d] text-[#b9c9d8] hover:bg-[#20374e]"}`}
            >{item.label}</button>
          ))}
          {selection.kind === "folder" && (foldersQuery.data?.breadcrumbs ?? [{ id: selection.id, name: selection.name }]).map(folder =>
            <button key={folder.id} type="button" onClick={() => selectFolder({ kind: "folder", id: folder.id, name: folder.name })} className="max-w-48 truncate border-l border-[#39516a] pl-3 text-xs font-medium text-[#d3dee8] hover:text-white" aria-current={folder.id === parentId ? "page" : undefined}>{folder.name}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showFolders && (
            <NeuButton onClick={openCreate} data-testid="btn-new-folder" className="min-h-9 rounded-lg border border-[#41576c] !bg-[#172b40] px-3 text-xs !text-[#eff5fa] shadow-none hover:!bg-[#243c53]">
              <FolderPlus className="h-4 w-4 text-[#f29a50]" />New Folder
            </NeuButton>
          )}
          {onNewDocument && (
            <NeuButton onClick={onNewDocument} data-testid="btn-new-document" className="min-h-9 rounded-lg border border-[#3a6882] !bg-[#12334a] px-3 text-xs !text-[#eff5fa] shadow-none hover:!bg-[#1b4664]">
              <FilePlus2 className="h-4 w-4 text-[#38bdf8]" />New Document
            </NeuButton>
          )}
          {onUploadFiles && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                data-testid="input-upload-files"
                className="hidden"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx"
                onChange={(e) => {
                  if (e.target.files?.length) onUploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <NeuButton
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadProgress?.active}
                data-testid="btn-upload-files"
                className="min-h-9 rounded-lg border border-[#2f6e68] !bg-[#113936] px-3 text-xs !text-[#eff5fa] shadow-none hover:!bg-[#184d49]"
              >
                {uploadProgress?.active ? <Loader2 className="h-4 w-4 animate-spin text-[#5eead4]" /> : <Upload className="h-4 w-4 text-[#5eead4]" />}
                {uploadProgress?.active ? `Uploading ${uploadProgress.completed + 1}/${uploadProgress.total}…` : "Upload Files"}
              </NeuButton>
            </>
          )}
        </div>
      </div>

      {uploadProgress && (uploadProgress.active || uploadProgress.errors.length > 0) && (
        <div className="border-b border-[#263d55] bg-[#102438] px-4 py-2.5 text-xs">
          {uploadProgress.active && (
            <div className="flex items-center gap-3">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38bdf8]" />
              <span className="text-[#d6e5f3]">
                Uploading {uploadProgress.currentName || "file"} ({uploadProgress.completed} of {uploadProgress.total} complete)…
              </span>
              <div className="ml-auto h-1.5 w-36 overflow-hidden rounded-full bg-[#1e354c]">
                <div
                  className="h-full bg-[#38bdf8] transition-all"
                  style={{ width: `${Math.round(((uploadProgress.completed + 0.3) / Math.max(1, uploadProgress.total)) * 100)}%` }}
                />
              </div>
            </div>
          )}
          {uploadProgress.errors.length > 0 && (
            <div className="mt-1 flex items-start justify-between gap-2 text-[#ffb38b]" role="alert">
              <ul className="space-y-0.5">
                {uploadProgress.errors.map((err, i) => <li key={i}>{err}</li>)}
              </ul>
              {onClearUploadErrors && (
                <button type="button" onClick={onClearUploadErrors} className="shrink-0 text-[#9db4c9] hover:text-white" aria-label="Dismiss upload errors">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showFolders && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-[#263d55] px-4 py-3">
            <label className="relative min-w-[180px] flex-1 sm:max-w-[260px]">
              <span className="sr-only">Search folder names</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8298ad]" />
              <NeuInput value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search folders…" className="!min-h-9 !rounded-lg !border !border-[#30465c] !bg-[#102238] !pl-9 !text-[#e1eaf3] placeholder:!text-[#8196aa] shadow-none" />
            </label>
            <label className="flex min-h-9 items-center gap-2 rounded-lg border border-[#30465c] bg-[#102238] px-3 text-xs text-[#a8bbcd]">
              <span>Sort</span>
              <select value={sort} onChange={event => { setSort(event.target.value as "name" | "newest"); setPage(1); }} aria-label="Sort folders" style={{ colorScheme: "dark" }} className="bg-transparent text-[#e1eaf3] outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c] [&>option]:bg-[#102238]">
                <option value="name">Name</option><option value="newest">Newest</option>
              </select>
            </label>
            <button type="button" aria-label="Refresh folders" onClick={() => void foldersQuery.refetch()} disabled={foldersQuery.isFetching} className="rounded-lg border border-[#30465c] bg-[#102238] p-2 text-[#9cb0c3] hover:text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c]"><RefreshCw className="h-4 w-4" /></button>
            <div className="ml-auto flex rounded-lg border border-[#30465c] bg-[#102238] p-0.5" role="group" aria-label="Folder layout">
              <button type="button" aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")} className={`rounded-md p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c] ${layout === "grid" ? "bg-[#2c4963] text-white" : "text-[#9cb0c3] hover:text-white"}`}><Grid2X2 className="h-4 w-4" /></button>
              <button type="button" aria-label="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")} className={`rounded-md p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c] ${layout === "list" ? "bg-[#2c4963] text-white" : "text-[#9cb0c3] hover:text-white"}`}><List className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="flex items-center justify-between border-b border-[#263d55] px-4 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#9fb1c3]">Folders <span className="ml-1 rounded bg-[#1a3046] px-1.5 py-0.5 font-mono tracking-normal text-[#c4d1dd]">{foldersQuery.data?.total ?? "—"}</span></p>
            {foldersQuery.isFetching && <span className="text-[11px] text-[#8fa4b7]" role="status">Refreshing folders…</span>}
          </div>
          {foldersQuery.isError ? (
            <div className="flex flex-col items-center px-4 py-12 text-center">
              <AlertTriangle className="h-7 w-7 text-[#f0a15e]" />
              <p className="mt-3 font-semibold text-white">Folders could not be loaded</p>
              <p className="mt-1 text-sm text-[#a7b8c8]">{messageFor(foldersQuery.error as Error)}</p>
              <NeuButton onClick={() => void foldersQuery.refetch()} className="mt-4 min-h-9 px-3 text-xs">Retry</NeuButton>
            </div>
          ) : foldersQuery.isLoading ? (
            <div className={`grid gap-3 p-4 ${layout === "grid" ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" : "grid-cols-1"}`} aria-label="Loading folders">
              {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-[146px] animate-pulse motion-reduce:animate-none rounded-lg border border-[#243b53] bg-[#14283d]" />)}
            </div>
          ) : foldersQuery.data?.folders.length ? (
            <div className={`grid gap-2 p-4 ${layout === "grid" ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" : "grid-cols-1"}`}>
              {foldersQuery.data.folders.map(folder => (
                <article key={folder.id} className={`group relative overflow-hidden rounded-lg border border-[#2b425a] bg-gradient-to-b from-[#172d43] to-[#102237] shadow-[0_5px_12px_rgba(3,12,22,.18)] transition-colors hover:border-[#4b6680] ${layout === "list" ? "flex flex-col items-stretch gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4" : ""}`}>
                  <button type="button" onClick={() => selectFolder({ kind: "folder", id: folder.id, name: folder.name })} className={`flex min-w-0 flex-1 items-center text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#f39a4c] ${layout === "grid" ? "flex-col w-full min-h-[106px] justify-center px-3 pt-3" : "flex-row justify-start gap-3 pr-20 text-left sm:pr-0"}`}>
                    <FolderGlyph className={layout === "grid" ? "mb-1 h-11 w-14 drop-shadow-[0_4px_3px_rgba(0,0,0,.28)]" : "h-9 w-12 shrink-0"} />
                    <span className={`max-w-full truncate text-xs font-bold tracking-[.015em] text-[#e1e9f1] ${layout === "grid" ? "w-full" : "flex-1"}`} title={folder.name}>{folder.name}</span>
                    {layout === "grid" && <span className="mt-1 text-[9px] uppercase tracking-[.14em] text-[#8499ad]">Folder</span>}
                  </button>
                  <div className={`flex items-center justify-between border-t border-[#2b425a] px-3 py-2 pr-20 font-mono text-[10px] text-[#9cb0c2] ${layout === "list" ? "w-full shrink-0 sm:w-56 sm:border-l sm:border-t-0 sm:py-0" : ""}`}>
                    <span>
                      {(folder.subfolderCount ?? 0) > 0 ? `${folder.subfolderCount} ${folder.subfolderCount === 1 ? "folder" : "folders"} · ` : ""}
                      {folder.fileCount} {folder.fileCount === 1 ? "file" : "files"}
                    </span>
                    <span>{formatSize(folder.sizeBytes)}</span>
                  </div>
                  {folder.canRename && <button type="button" aria-label={`Move folder ${folder.name}`} onClick={() => { setMoveFolderTarget(folder); setMoveError(""); setMoveSearch(""); setMovePage(1); }} className={`absolute right-11 flex h-8 w-8 items-center justify-center rounded-md border border-[#30465b] bg-[#12263a] text-[#b6c6d5] ${layout === "grid" ? "bottom-1" : "top-3 sm:top-1/2 sm:-translate-y-1/2"}`}><MoveRight className="h-3.5 w-3.5" /></button>}
                  {folder.canRename && <button type="button" onClick={() => openRename(folder)} aria-label={`Rename ${folder.name}`} className={`absolute right-2 flex h-8 w-8 items-center justify-center rounded-md border border-[#30465b] bg-[#12263a] text-[#b6c6d5] hover:bg-[#294159] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c] ${layout === "grid" ? "bottom-1" : "top-3 sm:top-1/2 sm:-translate-y-1/2"}`}><Pencil className="h-3.5 w-3.5" /></button>}
                </article>
              ))}
            </div>
          ) : selection.kind === "folder" && !search.trim() ? (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[#95adc2]">
              <span>No subfolders here yet. Drop files anywhere on this panel, click <strong className="text-white">New Document</strong>, or click <strong className="text-white">Upload Files</strong>.</span>
              <NeuButton onClick={openCreate} className="min-h-8 px-3 text-xs"><FolderPlus className="h-3.5 w-3.5 text-[#f29a50]" />New Subfolder</NeuButton>
            </div>
          ) : (
            <div className="flex flex-col items-center px-5 py-12 text-center">
              <FolderGlyph className="h-12 w-16 opacity-80" />
              <h3 className="mt-3 font-semibold text-white">{search.trim() ? "No matching folders" : "No folders yet"}</h3>
              <p className="mt-1 max-w-sm text-sm text-[#a0b2c3]">{search.trim() ? "Try another folder name." : "Create a folder to organize paperwork without changing its invoice or OCR history."}</p>
              {!search.trim() && <NeuButton onClick={openCreate} className="mt-4 min-h-9 px-3 text-xs"><FolderPlus className="h-4 w-4" />Create first folder</NeuButton>}
            </div>
          )}
          {foldersQuery.data && foldersQuery.data.total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-[#263d55] px-4 py-3 text-xs text-[#a6b7c6]">
              <span>Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1 || foldersQuery.isFetching} className="rounded-md border border-[#344b61] p-2 hover:bg-[#20374e] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c]" aria-label="Previous folder page"><ChevronLeft className="h-4 w-4" /></button>
                <button type="button" onClick={() => setPage(value => Math.min(totalPages, value + 1))} disabled={page >= totalPages || foldersQuery.isFetching} className="rounded-md border border-[#344b61] p-2 hover:bg-[#20374e] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c]" aria-label="Next folder page"><ChevronRight className="h-4 w-4" /></button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog open={formOpen} onOpenChange={open => { if (!open && !folderMutation.isPending) setFormOpen(false); }}>
        <DialogContent className="border border-[#344b61] !bg-[#12263a] text-[#e7eef5] sm:rounded-xl">
          <DialogHeader>
            <DialogTitle>{renameTarget ? "Rename folder" : "New folder"}</DialogTitle>
            <DialogDescription className="!text-[#a9bac9]">Foldering only changes filing metadata. Invoice links and OCR records stay in place.</DialogDescription>
          </DialogHeader>
          <form onSubmit={event => { event.preventDefault(); if (!folderMutation.isPending) folderMutation.mutate(); }} className="space-y-3">
            <label className="block text-xs font-semibold text-[#bdcbd7]">
              Folder name
              <NeuInput autoFocus maxLength={100} value={folderName} onChange={event => { setFolderName(event.target.value); setFormError(""); }} className="mt-1 !border !border-[#344b61] !bg-[#0d1d2e] !text-[#e7eef5]" aria-invalid={!!formError} />
            </label>
            {formError && <p role="alert" className="text-sm text-[#ffb38b]">{formError}</p>}
            <DialogFooter>
              <NeuButton type="button" onClick={() => setFormOpen(false)} disabled={folderMutation.isPending} className="min-h-10 px-4 text-xs">Cancel</NeuButton>
              <NeuButton type="submit" disabled={!folderName.trim() || folderMutation.isPending} className="min-h-10 px-4 text-xs">
                {folderMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{folderMutation.isPending ? "Saving…" : renameTarget ? "Save name" : "Create folder"}
              </NeuButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={moving} onOpenChange={open => { if (!open && !moveMutation.isPending) { onMoveDialogChange(null); setMoveFolderTarget(null); setMoveError(""); } }}>
        <DialogContent className="border border-[#344b61] !bg-[#12263a] text-[#e7eef5] sm:rounded-xl">
          <DialogHeader>
            <DialogTitle>{moveFolderTarget ? "Move folder" : "Move document"}</DialogTitle>
            <DialogDescription className="!text-[#a9bac9]">Choose a filing location. The document itself and its invoice link will not move.</DialogDescription>
          </DialogHeader>
          <label className="relative block">
            <span className="sr-only">Search target folders</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8298ad]" />
            <NeuInput value={moveSearch} onChange={event => { setMoveSearch(event.target.value); setMovePage(1); }} placeholder="Search folders…" className="!border !border-[#344b61] !bg-[#0d1d2e] !pl-9 !text-[#e7eef5]" />
          </label>
          {moveError && <p role="alert" className="text-sm text-[#ffb38b]">{moveError}</p>}
          <div className="max-h-64 space-y-1 overflow-y-auto" aria-label="Folder destinations">
            <button type="button" disabled={moveMutation.isPending} onClick={() => moveMutation.mutate(null)} className="flex min-h-10 w-full items-center justify-between rounded-lg border border-[#30465c] px-3 text-left text-sm hover:bg-[#20374e] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c]">
              <span className="flex items-center gap-2"><X className="h-4 w-4 text-[#f29a50]" />{moveFolderTarget ? "Root" : "Unfiled"}</span>{!moveFolderTarget && <span className="text-xs text-[#91a5b8]">{moveChoicesQuery.data?.summary.unfiled.fileCount ?? "—"} files</span>}
            </button>
            {moveChoicesQuery.isLoading ? <div className="space-y-2 p-2" aria-label="Loading destination folders">{[1, 2, 3].map(i => <div key={i} className="h-10 animate-pulse motion-reduce:animate-none rounded bg-[#1c334a]" />)}</div> :
              moveChoicesQuery.isError ? <div className="flex items-center justify-between p-2 text-sm text-[#ffb38b]"><span>Folder choices unavailable.</span><button type="button" onClick={() => void moveChoicesQuery.refetch()} className="underline">Retry</button></div> :
                moveChoicesQuery.data?.folders.map(folder => (
                  <button key={folder.id} type="button" disabled={moveMutation.isPending || folder.id === moveFolderTarget?.id} onClick={() => moveMutation.mutate(folder.id)} className="flex min-h-10 w-full items-center justify-between rounded-lg border border-[#30465c] px-3 text-left text-sm hover:bg-[#20374e] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f39a4c]">
                    <span className="truncate">{folder.name}</span><span className="ml-3 shrink-0 text-xs text-[#91a5b8]">{folder.fileCount} files</span>
                  </button>
                ))}
          </div>
          {moveChoicesQuery.data && moveChoicesQuery.data.total > PAGE_SIZE && <div className="flex items-center justify-between text-xs text-[#a6b7c6]"><span>Page {movePage} of {moveTotalPages}</span><div className="flex gap-2">
            <button type="button" aria-label="Previous destination page" disabled={movePage <= 1 || moveChoicesQuery.isFetching} onClick={() => setMovePage(value => Math.max(1, value - 1))} className="rounded border border-[#344b61] p-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-[#f39a4c]"><ChevronLeft className="h-4 w-4" /></button>
            <button type="button" aria-label="Next destination page" disabled={movePage >= moveTotalPages || moveChoicesQuery.isFetching} onClick={() => setMovePage(value => Math.min(moveTotalPages, value + 1))} className="rounded border border-[#344b61] p-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-[#f39a4c]"><ChevronRight className="h-4 w-4" /></button>
          </div></div>}
          {moveMutation.isPending && <p className="flex items-center gap-2 text-xs text-[#a6b7c6]" role="status"><Loader2 className="h-4 w-4 animate-spin" />Updating filing…</p>}
        </DialogContent>
      </Dialog>
    </section>
  );
}
