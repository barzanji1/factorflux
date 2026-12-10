import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Save,
  Table2,
  Underline,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { NeuButton, NeuInput } from "@/styles/neu/components";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export interface EditableTextDocument {
  id: number;
  originalName: string;
  contentHtml?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
}

interface TextDocumentEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderId: number | null;
  folderName?: string | null;
  document?: EditableTextDocument | null;
  onSaved?: (saved: any) => void;
}

function formatTimestamp(val: string | Date | null | undefined): string {
  if (!val) return "—";
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

export function TextDocumentEditor({
  open,
  onOpenChange,
  folderId,
  folderName,
  document: existingDoc,
  onSaved,
}: TextDocumentEditorProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [editorEl, setEditorEl] = useState<HTMLDivElement | null>(null);
  const [title, setTitle] = useState("");
  const [initialTitle, setInitialTitle] = useState("");
  const [initialHtml, setInitialHtml] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const attachEditorRef = (node: HTMLDivElement | null) => {
    editorRef.current = node;
    setEditorEl(node);
  };

  useEffect(() => {
    if (!open) return;
    const t = existingDoc?.originalName ?? "";
    const html = existingDoc?.contentHtml ?? "<p></p>";
    setTitle(t);
    setInitialTitle(t);
    setInitialHtml(html);
    setIsDirty(false);
    setErrorMsg("");
    setConfirmDiscardOpen(false);
  }, [open, existingDoc]);

  useEffect(() => {
    if (!open || !editorEl) return;
    const html = existingDoc?.contentHtml ?? "<p></p>";
    editorEl.innerHTML = html;
  }, [open, existingDoc, editorEl]);

  useEffect(() => {
    if (!open || !isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [open, isDirty]);

  const checkDirty = (nextTitle = title) => {
    const currentHtml = editorRef.current?.innerHTML ?? "";
    setIsDirty(nextTitle !== initialTitle || currentHtml !== initialHtml);
  };

  const exec = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    window.document.execCommand(cmd, false, value);
    checkDirty();
  };

  const insertTable = () => {
    editorRef.current?.focus();
    const tableHtml = `<table style="width:100%;border-collapse:collapse;margin:10px 0;"><thead><tr><th style="border:1px solid #3c5670;padding:6px 8px;text-align:left;background:rgba(255,255,255,0.06);">Column 1</th><th style="border:1px solid #3c5670;padding:6px 8px;text-align:left;background:rgba(255,255,255,0.06);">Column 2</th><th style="border:1px solid #3c5670;padding:6px 8px;text-align:left;background:rgba(255,255,255,0.06);">Column 3</th></tr></thead><tbody><tr><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td></tr><tr><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td><td style="border:1px solid #3c5670;padding:6px 8px;">&nbsp;</td></tr></tbody></table><p></p>`;
    window.document.execCommand("insertHTML", false, tableHtml);
    checkDirty();
  };

  const insertLink = () => {
    const url = window.prompt("Enter link URL (https://...):", "https://");
    if (!url || !/^https?:\/\//i.test(url.trim())) return;
    exec("createLink", url.trim());
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmedTitle = title.trim();
      if (!trimmedTitle) throw new Error("Document title is required.");
      const contentHtml = editorRef.current?.innerHTML ?? "";
      if (existingDoc) {
        const res = await apiRequest("PATCH", `/api/documents/${existingDoc.id}/content`, {
          title: trimmedTitle,
          contentHtml,
        });
        return res.json();
      }
      const res = await apiRequest("POST", "/api/documents/text", {
        title: trimmedTitle,
        contentHtml,
        folderId,
      });
      return res.json();
    },
    onSuccess: async (saved) => {
      setIsDirty(false);
      setErrorMsg("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["/api/documents"] }),
        qc.invalidateQueries({ queryKey: ["/api/documents", "stats"] }),
        qc.invalidateQueries({ queryKey: ["/api/document-folders"] }),
      ]);
      toast({
        title: existingDoc ? "Document saved" : "Document created",
        description: saved.originalName,
      });
      onSaved?.(saved);
      onOpenChange(false);
    },
    onError: (err: Error) => {
      setErrorMsg(err.message || "Could not save document.");
    },
  });

  const requestClose = () => {
    if (saveMutation.isPending) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) requestClose(); }}>
      <DialogContent
        className="max-w-3xl border border-[#344b61] !bg-[#0f2134] text-[#e7eef5] sm:rounded-xl"
        data-testid="text-document-editor-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-2 text-base font-semibold text-white">
            <span>{existingDoc ? "Edit Document" : "New Document"}</span>
            {folderName && !existingDoc && (
              <span className="rounded-md border border-[#30465c] bg-[#162d44] px-2.5 py-0.5 text-[11px] font-medium text-[#9ec4df]">
                Folder: {folderName}
              </span>
            )}
          </DialogTitle>
          <DialogDescription className="!text-xs !text-[#95abbe]">
            {existingDoc
              ? `Created by ${existingDoc.createdByName || "Staff"} (${formatTimestamp(existingDoc.createdAt)}) · Last modified by ${existingDoc.updatedByName || existingDoc.createdByName || "Staff"} (${formatTimestamp(existingDoc.updatedAt || existingDoc.createdAt)})`
              : "Create a persistent rich-text document with headings, lists, tables, and links."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9db2c6]">Document title</span>
            <NeuInput
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setErrorMsg("");
                checkDirty(e.target.value);
              }}
              placeholder="e.g. Carrier Onboarding SOP, Broker Rate Notes…"
              maxLength={200}
              data-testid="input-text-doc-title"
              className="mt-1 !border !border-[#344b61] !bg-[#0b1929] !text-white placeholder:!text-[#6d8499]"
            />
          </label>

          {/* Compact Rich-Text Toolbar */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#2d445b] bg-[#13283e] p-1.5" role="toolbar" aria-label="Formatting toolbar">
            {[
              { label: "Heading 1", icon: Heading1, action: () => exec("formatBlock", "H1") },
              { label: "Heading 2", icon: Heading2, action: () => exec("formatBlock", "H2") },
              { label: "Heading 3", icon: Heading3, action: () => exec("formatBlock", "H3") },
              { label: "Bold", icon: Bold, action: () => exec("bold") },
              { label: "Italic", icon: Italic, action: () => exec("italic") },
              { label: "Underline", icon: Underline, action: () => exec("underline") },
              { label: "Bullet list", icon: List, action: () => exec("insertUnorderedList") },
              { label: "Numbered list", icon: ListOrdered, action: () => exec("insertOrderedList") },
              { label: "Insert table", icon: Table2, action: insertTable },
              { label: "Insert link", icon: Link2, action: insertLink },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                title={btn.label}
                aria-label={btn.label}
                onClick={btn.action}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-[#c2d4e4] hover:border-[#3c5670] hover:bg-[#1e3852] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38bdf8]"
              >
                <btn.icon className="h-3.5 w-3.5" />
              </button>
            ))}
            {isDirty && (
              <span className="ml-auto pr-2 text-[11px] font-medium text-[#f5b064]" data-testid="editor-unsaved-indicator">
                Unsaved changes
              </span>
            )}
          </div>

          {/* Rich-Text Content Surface */}
          <div
            ref={attachEditorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={() => checkDirty()}
            data-testid="rich-text-editor-body"
            aria-label="Document content"
            className="min-h-[260px] max-h-[420px] overflow-y-auto rounded-lg border border-[#344b61] bg-[#0a1726] p-4 text-sm leading-6 text-[#e8f0f7] outline-none focus:border-[#38bdf8] [&_a]:text-[#38bdf8] [&_a]:underline [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-1.5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:text-base [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
          />

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-[#ffb38b]">
              {errorMsg}
            </p>
          )}

          {confirmDiscardOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#7a4b2a] bg-[#2a1d14] px-3 py-2 text-xs text-[#ffd2ad]">
              <span>You have unsaved changes. Discard them?</span>
              <div className="flex gap-2">
                <NeuButton type="button" onClick={() => setConfirmDiscardOpen(false)} className="min-h-8 px-3 text-xs">
                  Keep editing
                </NeuButton>
                <NeuButton
                  type="button"
                  onClick={() => {
                    setConfirmDiscardOpen(false);
                    setIsDirty(false);
                    onOpenChange(false);
                  }}
                  className="min-h-8 !bg-[#8b3529] px-3 text-xs !text-white"
                >
                  Discard changes
                </NeuButton>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2 pt-1">
              <NeuButton type="button" onClick={requestClose} disabled={saveMutation.isPending} className="min-h-9 px-3 text-xs">
                <X className="h-3.5 w-3.5" /> Cancel
              </NeuButton>
              <NeuButton
                type="button"
                variant="accent"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending || !title.trim()}
                data-testid="btn-save-text-doc"
                className="min-h-9 px-4 text-xs"
              >
                {saveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {saveMutation.isPending ? "Saving…" : existingDoc ? "Save Changes" : "Save Document"}
              </NeuButton>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
