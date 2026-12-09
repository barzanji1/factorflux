import { Download, ExternalLink, FileText, FolderInput, Pencil, X } from "lucide-react";
import { NeuButton } from "@/styles/neu/components";

export interface PreviewableDocument {
  id: number;
  originalName: string;
  mimeType: string;
  size: number;
  docKind?: string | null;
  contentHtml?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
}

interface DocumentPreviewDrawerProps {
  document: PreviewableDocument | null;
  onClose: () => void;
  onEditText?: (doc: PreviewableDocument) => void;
  onRename?: (doc: PreviewableDocument) => void;
  onMove?: (id: number) => void;
  onDownload: (id: number) => void;
}

function formatDate(val: string | Date | null | undefined) {
  if (!val) return "—";
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

export function DocumentPreviewDrawer({
  document: doc,
  onClose,
  onEditText,
  onRename,
  onMove,
  onDownload,
}: DocumentPreviewDrawerProps) {
  if (!doc) return null;

  const isText = doc.docKind === "text" || doc.mimeType === "text/html";
  const isImage = doc.mimeType?.startsWith("image/");
  const isPdf = doc.mimeType === "application/pdf" || doc.originalName.toLowerCase().endsWith(".pdf");
  const viewUrl = `/api/documents/${doc.id}/view`;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${doc.originalName}`}
      data-testid="document-preview-drawer"
    >
      <aside
        className="flex h-full w-full max-w-2xl flex-col border-l border-[#2c445c] bg-[#0d1e30] text-[#e6eff7] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#253b52] px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 shrink-0 text-[#38bdf8]" />
              <h2 className="truncate text-base font-semibold text-white" title={doc.originalName}>
                {doc.originalName}
              </h2>
            </div>
            <p className="mt-1 text-[11px] text-[#90a6ba]">
              Created by {doc.createdByName || "Staff"} · {formatDate(doc.createdAt)}
              {doc.updatedAt ? ` · Updated ${formatDate(doc.updatedAt)}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#30465c] bg-[#14283d] text-[#b9c9d8] hover:bg-[#20374e] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[#253b52] bg-[#102438] px-5 py-2.5">
          {isText && onEditText && (
            <NeuButton
              variant="accent"
              onClick={() => onEditText(doc)}
              data-testid="btn-drawer-edit-text"
              className="min-h-8 px-3 text-xs"
            >
              <Pencil className="h-3.5 w-3.5" /> Edit Document
            </NeuButton>
          )}
          <NeuButton
            onClick={() => onDownload(doc.id)}
            data-testid="btn-drawer-download"
            className="min-h-8 px-3 text-xs"
          >
            <Download className="h-3.5 w-3.5" /> Download
          </NeuButton>
          {onRename && (
            <NeuButton onClick={() => onRename(doc)} className="min-h-8 px-3 text-xs">
              <Pencil className="h-3.5 w-3.5" /> Rename
            </NeuButton>
          )}
          {onMove && (
            <NeuButton onClick={() => onMove(doc.id)} className="min-h-8 px-3 text-xs">
              <FolderInput className="h-3.5 w-3.5" /> Move
            </NeuButton>
          )}
          {!isText && (
            <a
              href={viewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-[#30465c] bg-[#14283d] px-3 py-1.5 text-xs font-medium text-[#cfe0ee] hover:bg-[#20374e]"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open in new tab
            </a>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {isText ? (
            <article
              data-testid="preview-text-content"
              className="rounded-xl border border-[#2a4158] bg-[#0a1726] p-5 text-sm leading-6 text-[#e6eff7] [&_a]:text-[#38bdf8] [&_a]:underline [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-1.5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-base [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[#3c5670] [&_td]:p-2 [&_th]:border [&_th]:border-[#3c5670] [&_th]:bg-white/5 [&_th]:p-2 [&_ul]:list-disc [&_ul]:pl-5"
              dangerouslySetInnerHTML={{ __html: doc.contentHtml || "<p class='text-[#8aa1b5]'>This document has no content yet.</p>" }}
            />
          ) : isImage ? (
            <div className="flex items-center justify-center rounded-xl border border-[#2a4158] bg-[#091523] p-4">
              <img
                src={viewUrl}
                alt={doc.originalName}
                data-testid="preview-image"
                className="max-h-[70vh] max-w-full rounded-lg object-contain"
              />
            </div>
          ) : isPdf ? (
            <iframe
              src={viewUrl}
              title={doc.originalName}
              data-testid="preview-pdf-iframe"
              className="h-[72vh] w-full rounded-xl border border-[#2a4158] bg-white"
            />
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-[#2a4158] bg-[#0a1726] px-6 py-14 text-center">
              <FileText className="h-10 w-10 text-[#6e879e]" />
              <p className="mt-3 text-sm font-semibold text-white">{doc.originalName}</p>
              <p className="mt-1 text-xs text-[#91a7bb]">Inline preview is not available for {doc.mimeType || "this file type"}.</p>
              <NeuButton onClick={() => onDownload(doc.id)} className="mt-4 min-h-9 px-4 text-xs">
                <Download className="h-4 w-4" /> Download file
              </NeuButton>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
