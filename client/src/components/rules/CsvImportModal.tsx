import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { apiRequest } from "@/lib/queryClient";
import type { CsvImportPreviewResponse } from "@shared/rules-engine";

interface CsvImportModalProps {
  open: boolean;
  target: "carrier_categories" | "agent_categories" | "broker_categories";
  onClose: () => void;
  onImported: (result: { createdCategories: number; updatedCategories: number; assignmentsCreated: number }) => void;
}

export function CsvImportModal({ open, target, onClose, onImported }: CsvImportModalProps) {
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvImportPreviewResponse | null>(null);
  const [mapping, setMapping] = useState<{
    categoryName: string;
    description: string;
    active: string;
    memberIdentifier: string;
  }>({ categoryName: "", description: "", active: "", memberIdentifier: "" });
  const [skipInvalidRows, setSkipInvalidRows] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const labelTarget =
    target === "carrier_categories"
      ? "Carrier Categories"
      : target === "broker_categories"
        ? "Broker Categories"
        : "Agent Categories";
  const memberHint =
    target === "carrier_categories"
      ? "Carrier ID, MC Number, or Company Name"
      : target === "broker_categories"
        ? "Broker ID, MC Number, or Broker Name"
        : "Agent Email, User ID, or Full Name";

  const previewMut = useMutation({
    mutationFn: async (payload: { csvText: string; mapping?: typeof mapping }) => {
      const res = await apiRequest("POST", "/api/rules/csv-import/preview", {
        target,
        csvText: payload.csvText,
        ...(payload.mapping?.categoryName ? { mapping: payload.mapping } : {}),
      });
      return (await res.json()) as CsvImportPreviewResponse;
    },
    onSuccess: data => {
      setPreview(data);
      setMapping({
        categoryName: data.suggestedMapping.categoryName ?? "",
        description: data.suggestedMapping.description ?? "",
        active: data.suggestedMapping.active ?? "",
        memberIdentifier: data.suggestedMapping.memberIdentifier ?? "",
      });
      setErrorMsg(null);
    },
    onError: (err: any) => {
      setErrorMsg(err?.message || "Failed to preview CSV");
    },
  });

  const applyMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/rules/csv-import/apply", {
        target,
        csvText,
        mapping,
        skipInvalidRows,
      });
      return res.json();
    },
    onSuccess: data => {
      onImported(data);
      handleResetAndClose();
    },
    onError: (err: any) => {
      setErrorMsg(err?.message || "Failed to import CSV");
    },
  });

  const handleResetAndClose = () => {
    setCsvText("");
    setFileName(null);
    setPreview(null);
    setErrorMsg(null);
    onClose();
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    setCsvText(text);
    previewMut.mutate({ csvText: text });
  };

  const handleRemap = (field: keyof typeof mapping, value: string) => {
    const next = { ...mapping, [field]: value };
    setMapping(next);
    if (csvText.trim() && next.categoryName) {
      previewMut.mutate({ csvText, mapping: next });
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) handleResetAndClose(); }}>
      <DialogContent className="ff-rules-dialog max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
            <FileSpreadsheet className="h-5 w-5" style={{ color: "var(--ff-user-accent-text, #54D3D2)" }} />
            Import {labelTarget} via CSV
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-300">
            Upload or paste a CSV file, map columns, inspect validation and duplicate detection, then confirm import.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="flex flex-wrap items-center gap-3">
            <label className="ff-rules-btn-secondary cursor-pointer">
              <Upload className="h-4 w-4" />
              <span>{fileName ? `File: ${fileName}` : "Choose CSV File"}</span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={e => handleFile(e.target.files?.[0])}
              />
            </label>
            <button
              type="button"
              className="ff-rules-btn-secondary"
              disabled={!csvText.trim() || previewMut.isPending}
              onClick={() => previewMut.mutate({ csvText })}
            >
              {previewMut.isPending ? "Validating..." : "Validate & Preview"}
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="csv-paste-input" className="ff-rules-label">CSV Content</label>
            <textarea
              id="csv-paste-input"
              rows={4}
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              placeholder={`Category,Description,Status,${target === "carrier_categories" ? "MC Number" : "Email"}\n"High Priority","Expedited loads","Active",""`}
              className="ff-rules-input font-mono text-xs"
            />
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {preview && (
            <>
              {/* Field Mapping */}
              <div className="rounded-xl border border-slate-700/80 bg-[#0a1626] p-3.5 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-200">Column Mapping</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1">
                    <label className="ff-rules-label">Category Name *</label>
                    <select
                      className="ff-rules-select text-xs"
                      value={mapping.categoryName}
                      onChange={e => handleRemap("categoryName", e.target.value)}
                    >
                      <option value="">-- Select column --</option>
                      {preview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="ff-rules-label">Description (optional)</label>
                    <select
                      className="ff-rules-select text-xs"
                      value={mapping.description}
                      onChange={e => handleRemap("description", e.target.value)}
                    >
                      <option value="">-- None --</option>
                      {preview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="ff-rules-label">Active / Status (optional)</label>
                    <select
                      className="ff-rules-select text-xs"
                      value={mapping.active}
                      onChange={e => handleRemap("active", e.target.value)}
                    >
                      <option value="">-- Default Active --</option>
                      {preview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="ff-rules-label">Assign Member (optional)</label>
                    <select
                      className="ff-rules-select text-xs"
                      value={mapping.memberIdentifier}
                      onChange={e => handleRemap("memberIdentifier", e.target.value)}
                    >
                      <option value="">-- None --</option>
                      {preview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                    <p className="text-[11px] text-slate-400">{memberHint}</p>
                  </div>
                </div>
              </div>

              {/* Summary Strip */}
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="ff-rules-chip-neutral">Rows: {preview.summary.totalRows}</span>
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-300">
                  Valid: {preview.summary.validRows}
                </span>
                {preview.summary.invalidRows > 0 && (
                  <span className="rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 font-semibold text-red-300">
                    Invalid: {preview.summary.invalidRows}
                  </span>
                )}
                <span className="ff-rules-chip">New Categories: {preview.summary.newCategories}</span>
                <span className="ff-rules-chip-neutral">Existing Categories: {preview.summary.existingCategories}</span>
                {preview.summary.duplicateRowsInFile > 0 && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-300">
                    In-File Duplicates: {preview.summary.duplicateRowsInFile}
                  </span>
                )}
                {preview.summary.matchedMembers > 0 && (
                  <span className="ff-rules-chip">Matched Assignments: {preview.summary.matchedMembers}</span>
                )}
              </div>

              {/* Preview Table */}
              <div className="max-h-60 overflow-auto rounded-xl border border-slate-700/80">
                <table className="ff-rules-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Member</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, 100).map(row => (
                      <tr key={row.rowNumber}>
                        <td className="font-mono text-xs text-slate-300">#{row.rowNumber}</td>
                        <td>
                          <div className="font-semibold text-white">{row.categoryName || "—"}</div>
                          {row.duplicateCategory && (
                            <span className="text-[11px] text-amber-300">Updates existing category</span>
                          )}
                        </td>
                        <td>{row.active ? "Active" : "Inactive"}</td>
                        <td>
                          {row.matchedMemberName
                            ? <span className="text-emerald-300">{row.matchedMemberName}</span>
                            : row.memberIdentifier
                              ? <span className="text-red-300">{row.memberIdentifier}</span>
                              : <span className="text-slate-400">—</span>}
                        </td>
                        <td>
                          {row.valid ? (
                            row.duplicateInFile ? (
                              <span className="text-xs text-amber-300">Duplicate in CSV (skipped)</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                              </span>
                            )
                          ) : (
                            <span className="text-xs text-red-300">{row.errors.join("; ")}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {preview.summary.invalidRows > 0 && (
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-200">
                  <Switch checked={skipInvalidRows} onCheckedChange={setSkipInvalidRows} />
                  <span>Skip invalid rows and import only valid rows ({preview.summary.validRows})</span>
                </label>
              )}
            </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <button type="button" className="ff-rules-btn-secondary" onClick={handleResetAndClose}>
            Cancel
          </button>
          <button
            type="button"
            className="ff-rules-btn-primary"
            disabled={
              !preview ||
              preview.summary.validRows === 0 ||
              (!skipInvalidRows && preview.summary.invalidRows > 0) ||
              applyMut.isPending
            }
            onClick={() => applyMut.mutate()}
          >
            {applyMut.isPending ? "Importing..." : `Import ${preview?.summary.validRows ?? 0} Valid Row(s)`}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
