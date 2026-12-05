import { createContext, useContext, type HTMLAttributes, type ReactNode } from "react";
import { CompressionInfo } from "@/components/documents/compression-info";
import { FileText, Plus, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NeuButton, NeuCard } from "@/styles/neu/components";

const CarrierProfileThemeContext = createContext(false);

export function useCarrierProfileTheme() {
  return useContext(CarrierProfileThemeContext);
}

export function CarrierProfileSurface({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <CarrierProfileThemeContext.Provider value>
    <div className={cn("ff-carrier-profile-surface min-h-0 bg-[var(--ff-backoffice-bg)] text-[var(--ff-backoffice-ink)]", className)} {...props} />
  </CarrierProfileThemeContext.Provider>;
}

/** Let existing horizontally scrollable tables shrink inside profile columns. */
export function CarrierProfileColumns({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-2 [&>*]:min-w-0", className)} {...props} />;
}

export function ProfileSection({ title, eyebrow, action, children, className, neuStyle = false }: {
  title: string;
  eyebrow?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  neuStyle?: boolean;
}) {
  const carrierProfile = useCarrierProfileTheme();
  if (neuStyle) return (
    <NeuCard className={cn("ff-carrier-profile-section overflow-hidden", carrierProfile && "!rounded-md !border !border-[var(--ff-backoffice-line)] !bg-[var(--ff-backoffice-panel)] !text-[var(--ff-backoffice-ink)] !shadow-none", className)}>
      <div className={cn("flex items-center justify-between gap-3 border-b px-4 py-3", carrierProfile ? "border-[var(--ff-backoffice-line)]" : "border-[#c7c7c7]")}>
        <div>{eyebrow && <p className={cn("text-[9px] font-bold uppercase tracking-[0.18em]", carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#718187]")}>{eyebrow}</p>}<h2 className={cn("text-[12px] font-bold uppercase tracking-[0.12em]", carrierProfile ? "text-[var(--ff-backoffice-ink)]" : "text-[#354548]")}>{title}</h2></div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </NeuCard>
  );
  return (
    <section className={cn("border border-[#b7c2c7] bg-white shadow-[1px_1px_0_#7b8589]", className)}>
      <div className="flex items-center justify-between border-b border-[#c7d0d3] bg-[#e7edef] px-3 py-2">
        <div>
          {eyebrow && <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#5d7279]">{eyebrow}</p>}
          <h2 className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#223c47]">{title}</h2>
        </div>
        {action}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function ProfileField({ label, value, tone }: { label: string; value?: ReactNode; tone?: "danger" | "accent" }) {
  const carrierProfile = useCarrierProfileTheme();
  const present = value !== undefined && value !== null && String(value).trim() !== "";
  return (
    <div className={cn("ff-carrier-profile-field min-w-0 border-b border-dotted py-1.5 last:border-b-0", carrierProfile ? "border-[var(--ff-backoffice-line)]" : "border-[#d4dcde]")}>
      <p className={cn("text-[9px] font-bold uppercase tracking-[0.08em]", carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#718187]")}>{label}</p>
      <p className={cn("truncate text-[12px] font-semibold", carrierProfile ? (present ? "text-[var(--ff-backoffice-copy)]" : "text-[var(--ff-backoffice-muted)]") : (present ? "text-[#263b44]" : "text-[#9aa7ab]"), tone === "danger" && present && (carrierProfile ? "text-[var(--ff-backoffice-danger)]" : "text-[#a33131]"), tone === "accent" && present && (carrierProfile ? "text-[var(--ff-backoffice-cyan)]" : "text-[#087d8d]"))}>
        {present ? value : "Not recorded"}
      </p>
    </div>
  );
}

export function EmptyState({ label = "No records on file", actionLabel, onAction, neuStyle = false }: { label?: string; actionLabel?: string; onAction?: () => void; neuStyle?: boolean }) {
  const carrierProfile = useCarrierProfileTheme();
  if (neuStyle) return (
    <div className={cn("ff-carrier-profile-empty flex min-h-16 items-center justify-between gap-3 px-4 py-3 text-sm", carrierProfile ? "rounded-md border border-dashed border-[var(--ff-backoffice-line-strong)] bg-[var(--ff-backoffice-panel-raised)] text-[var(--ff-backoffice-muted)]" : "rounded-xl border border-dashed border-[#bfc4c4] bg-[#e0e0e0] text-[#718187]")}>
      <p>{label}</p>
      {actionLabel && onAction && <NeuButton onClick={onAction} className="min-h-9 px-3 text-xs"><Plus className="h-3 w-3" />{actionLabel}</NeuButton>}
    </div>
  );
  return (
    <div className="flex min-h-16 items-center justify-between border border-dashed border-[#c9d2d5] bg-[#f8faf9] px-3 py-3">
      <p className="text-[11px] text-[#7b8a8f]">{label}</p>
      {actionLabel && onAction && <Button type="button" variant="outline" size="sm" onClick={onAction} className="h-7 gap-1 rounded-sm border-[#9caeb3] px-2 text-[10px]"><Plus className="h-3 w-3" />{actionLabel}</Button>}
    </div>
  );
}

export function DocumentList({ title, docs, categories, onUpload, onDownload, neuStyle = false }: {
  title?: string;
  docs: any[];
  categories: string[];
  onUpload?: (category: string, file: File) => void;
  onDownload?: (doc: any) => void;
  neuStyle?: boolean;
}) {
  const carrierProfile = useCarrierProfileTheme();
  return (
    <div className="space-y-2">
      {title && <p className={cn("text-[10px] font-bold uppercase tracking-[0.12em]", carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#5d7279]")}>{title}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {categories.map((category) => {
          const matches = docs.filter((doc) => (doc.documentCategory || doc.documentType || "").toLowerCase() === category.toLowerCase());
          return (
            <div key={category} className={cn("ff-carrier-profile-document p-2", neuStyle ? (carrierProfile ? "rounded-md border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)]" : "rounded-xl bg-[#e0e0e0] shadow-[inset_3px_3px_7px_#b8b8b8,inset_-3px_-3px_7px_#ffffff]") : "border border-[#d0d9dc] bg-[#fbfcfb]")}>
              <div className="flex items-center gap-2">
                <FileText className={cn("h-4 w-4 shrink-0", matches.length ? (carrierProfile ? "text-[var(--ff-backoffice-cyan)]" : "text-[#078393]") : (carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#a7b2b5]"))} />
                <div className="min-w-0 flex-1">
                  <p className={cn("truncate text-[11px] font-semibold", carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#30474f]")}>{category}</p>
                  <p className={cn("text-[9px]", carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#809096]")}>{matches.length ? `${matches.length} on file` : "Not recorded"}</p>
                </div>
                {onUpload && (
                  <label className={cn("cursor-pointer", carrierProfile ? "text-[var(--ff-backoffice-cyan)] hover:opacity-80" : "text-[#087d8d] hover:text-[#075e6a]")} title={`Upload another ${category}`}>
                    <UploadCloud className="h-4 w-4" />
                    <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.heic,.heif" onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(category, file); event.currentTarget.value = ""; }} />
                  </label>
                )}
              </div>
              {matches.length > 0 && (
                <div className={cn("mt-2 space-y-1 border-t pt-1", carrierProfile ? "border-[var(--ff-backoffice-line)]" : "border-[#e1e6e7]")}>
                  {matches.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between gap-2">
                      <span className={cn("min-w-0 truncate text-[9px]", carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#667a80]")}>{doc.originalName || doc.filename}</span>
                      <CompressionInfo originalSize={doc.originalSize} compressedSize={doc.compressedSize} />
                      {onDownload && (neuStyle ? <NeuButton type="button" onClick={() => onDownload(doc)} className="min-h-8 shrink-0 rounded-lg px-2 text-[10px]">Download</NeuButton> : <Button type="button" variant="ghost" size="sm" onClick={() => onDownload(doc)} className="h-6 shrink-0 px-1.5 text-[10px] text-[#087d8d]">Download</Button>)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}