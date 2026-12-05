import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Mail, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { NeuBadge, NeuCard, NeuButton } from "@/styles/neu";
import { NeuNotice } from "@/components/shared/NeuNotice";
import { useCarrierProfileTheme } from "@/components/carriers/carrier-profile-section";
import { StaffName } from "@/components/staff/AgentPresence";

export interface ClientEmailLogEntry {
  id: number;
  clientId: number;
  agentId: string | null;
  agentName: string;
  toEmail: string;
  ccEmails?: string[];
  fromEmail: string;
  replyTo: string;
  subject: string;
  body: string;
  status: "pending" | "sending" | "sent" | "failed" | "unconfirmed";
  providerMessageId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  sentAt?: string | null;
  updatedAt: string;
}

const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
export function ClientEmailLog({ clientId }: { clientId: number }) {
  const carrierProfile = useCarrierProfileTheme();
  const [expanded, setExpanded] = useState<number | null>(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery<ClientEmailLogEntry[]>({
    queryKey: ["/api/clients", clientId, "email-log"],
    queryFn: async () => {
      const response = await fetch(`/api/clients/${clientId}/email-log`, { credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load email history");
      if (!Array.isArray(result)) throw new Error("Email history response was invalid");
      return result;
    },
  });
  return <section className={`border ${carrierProfile ? "border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] text-[var(--ff-backoffice-ink)] shadow-none" : "border-[#9aa7a5] bg-[#edf2ef] shadow-[1px_1px_0_#fff]"}`}>
    <header className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 ${carrierProfile ? "border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)]" : "border-[#c4cfcb] bg-[#dfe8e4]"}`}>
      <div className="flex items-center gap-2"><Mail className={`h-4 w-4 ${carrierProfile ? "text-[var(--ff-backoffice-cyan)]" : "text-[#087f8e]"}`} /><div><h2 className={`text-sm font-bold ${carrierProfile ? "text-[var(--ff-backoffice-ink)]" : "text-[#263f48]"}`}>Client email history</h2><p className={`text-[10px] ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#697c7d]"}`}>Sent means accepted by Resend, not confirmed delivery. Replies go to the monitored inbox outside this app.</p></div></div>
      <NeuButton className="min-h-9 px-3 text-[10px]" onClick={() => void refetch()} disabled={isFetching}><RefreshCw className="h-3 w-3" />Refresh</NeuButton>
    </header>
    <div className="p-3">
      {isLoading ? <div className="space-y-2" aria-label="Loading email history"><div className={`h-12 animate-pulse ${carrierProfile ? "bg-[var(--ff-backoffice-panel-raised)]" : "bg-[#dce5e1]"}`} /><div className={`h-12 animate-pulse ${carrierProfile ? "bg-[var(--ff-backoffice-panel-raised)]" : "bg-[#dce5e1]"}`} /></div>
        : error ? <NeuNotice severity="block" role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>{(error as Error).message}</span><NeuButton className="min-h-9 px-3" onClick={() => void refetch()}>Retry</NeuButton></NeuNotice>
          : !data?.length ? <div className={`border border-dashed px-4 py-7 text-center ${carrierProfile ? "border-[var(--ff-backoffice-line-strong)] bg-[var(--ff-backoffice-panel-raised)]" : "border-[#bdc9c5] bg-[#f6f8f6]"}`}><Mail className={`mx-auto mb-2 h-5 w-5 ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#849794]"}`} /><p className={`text-xs font-semibold ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#536a6d]"}`}>No email activity yet</p><p className={`mt-1 text-[10px] ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7b8b89]"}`}>Messages sent to this client will appear here.</p></div>
            : <div className="space-y-2">{data.map((entry) => {
              const open = expanded === entry.id;
              return <NeuCard key={entry.id} pressed className={`overflow-hidden p-0 ${carrierProfile ? "!border !border-[var(--ff-backoffice-line)] !bg-[var(--ff-backoffice-panel)] !text-[var(--ff-backoffice-ink)] !shadow-none" : ""}`}>
                <NeuButton type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : entry.id)} className="w-full flex-wrap justify-start gap-x-3 gap-y-2 rounded-xl px-3 py-2.5 text-left">
                  {open ? <ChevronDown className={`h-3.5 w-3.5 shrink-0 ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#607674]"}`} /> : <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#607674]"}`} />}
                  <NeuBadge tone={entry.status === "sent" ? "success" : entry.status === "failed" ? "warning" : entry.status === "unconfirmed" ? "warning" : "accent"} className={cn("px-2 py-0.5 text-[9px] uppercase tracking-wide", entry.status === "failed" && "text-[#a3483e]")}>{entry.status}</NeuBadge>
                  <span className={`min-w-0 flex-1 truncate text-xs font-semibold ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#304a52]"}`}>{entry.subject || "(No subject)"}</span>
                  <span className={`text-[10px] ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#647876]"}`}>{dateTime(entry.sentAt || entry.createdAt)}</span>
                  <span className={`text-[10px] ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#73817f]"}`}><StaffName userId={entry.agentId}>{entry.agentName || "Staff"}</StaffName></span>
                </NeuButton>
                {open && <div className={`space-y-3 border-t p-3 text-xs ${carrierProfile ? "border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)]" : "border-[#d2dbd8] bg-white/70"}`}>
                  <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
                    <div><dt className={`text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>To</dt><dd className={`mt-0.5 break-all ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#344f54]"}`}>{entry.toEmail || "—"}</dd></div>
                    <div><dt className={`text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>From</dt><dd className={`mt-0.5 break-all ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#344f54]"}`}>{entry.fromEmail || "—"}</dd></div>
                    <div><dt className={`text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>Reply-to</dt><dd className={`mt-0.5 break-all ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#344f54]"}`}>{entry.replyTo || "—"}</dd></div>
                    {!!entry.ccEmails?.length && <div><dt className={`text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>CC</dt><dd className={`mt-0.5 break-all ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#344f54]"}`}>{entry.ccEmails.join(", ")}</dd></div>}
                    <div><dt className={`text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>Sent by</dt><dd className={`mt-0.5 ${carrierProfile ? "text-[var(--ff-backoffice-copy)]" : "text-[#344f54]"}`}><StaffName userId={entry.agentId}>{entry.agentName || "Staff"}</StaffName> · {dateTime(entry.sentAt || entry.createdAt)}</dd></div>
                  </dl>
                  {entry.errorMessage && <p className={`border p-2 text-[11px] ${carrierProfile ? "border-[color-mix(in_srgb,var(--ff-backoffice-danger)_32%,transparent)] bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_10%,var(--ff-backoffice-panel))] text-[var(--ff-backoffice-danger)]" : "border-[#d4a49d] bg-[#fff1ee] text-[#8d433a]"}`}>{entry.errorMessage}</p>}
                  <div><p className={`mb-1 text-[9px] font-bold uppercase tracking-wider ${carrierProfile ? "text-[var(--ff-backoffice-muted)]" : "text-[#7a8986]"}`}>Message</p><p className={`whitespace-pre-wrap border p-3 leading-relaxed ${carrierProfile ? "border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] text-[var(--ff-backoffice-copy)]" : "border-[#d6dfdc] bg-[#f7f9f7] text-[#34494c]"}`}>{entry.body || "No message body recorded."}</p></div>
                </div>}
              </NeuCard>;
            })}</div>}
    </div>
  </section>;
}