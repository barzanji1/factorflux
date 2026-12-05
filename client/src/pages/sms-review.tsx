import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronLeft, ChevronRight, MessageSquare, RefreshCw } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import Sidebar from "@/components/layout/sidebar";
import TopNav from "@/components/layout/top-nav";
import { NeuButton, NeuCard, NeuPageShell } from "@/styles/neu/components";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Candidate = {
  entityType: "carrier" | "broker";
  entityId: number;
  entityName: string;
  contactKey: string;
  contactName: string;
  phone: string;
};
type ReviewItem = {
  id: string;
  body: string;
  phone: string;
  received_at?: string | null;
  created_at?: string | null;
  candidates: Candidate[];
};
type ReviewPage = { items: ReviewItem[]; total: number; page: number; pageSize: number };
type Association = { itemId: string; candidate: Candidate; note: string };

const formatTime = (value?: string | null) => value
  ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
  : "Time unavailable";
const errorText = (error: unknown) => {
  if (!(error instanceof Error)) return "The request could not be completed.";
  try {
    const parsed = JSON.parse(error.message);
    return parsed.message || parsed.error || error.message;
  } catch {
    return error.message;
  }
};

export default function SmsReviewPage() {
  const [page, setPage] = useState(1);
  const [selectedCandidates, setSelectedCandidates] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const query = useQuery<ReviewPage>({
    queryKey: ["/api/sms/review", page],
    queryFn: async () => {
      const response = await fetch(`/api/sms/review?page=${page}`, { credentials: "include" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || result.error || `Could not load inbound review (HTTP ${response.status}).`);
      return result as ReviewPage;
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const association = useMutation({
    mutationFn: async ({ itemId, candidate, note }: Association) => apiRequest("POST", `/api/sms/review/${itemId}/associate`, {
      entityType: candidate.entityType,
      entityId: candidate.entityId,
      contactKey: candidate.contactKey,
      note,
    }),
    onSuccess: (_result, variables) => {
      setNotes((current) => ({ ...current, [variables.itemId]: "" }));
      setSelectedCandidates((current) => {
        const next = { ...current };
        delete next[variables.itemId];
        return next;
      });
      void query.refetch();
    },
  });

  const items = query.data?.items ?? [];
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / (query.data?.pageSize || 15)));

  return <div className="flex h-full min-h-0 bg-[var(--ff-backoffice-bg)] text-[var(--ff-backoffice-ink)]">
    <Sidebar />
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <TopNav title="Inbound SMS review" subtitle="Resolve unmatched messages to verified carrier or broker contacts" group="Operations" neu />
      <NeuPageShell className="custom-scrollbar !min-h-0 flex-1 !bg-[var(--ff-backoffice-bg)] !text-[var(--ff-backoffice-ink)]">
        <main className="mx-auto w-full max-w-[1120px] space-y-5 p-4 md:p-6">
          <NeuCard className="flex flex-wrap items-center justify-between gap-3 border border-[var(--ff-backoffice-line)] !bg-[var(--ff-backoffice-panel)] p-4 md:p-5">
            <div className="flex min-w-0 items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] text-[var(--ff-backoffice-cyan)]">
                <MessageSquare className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-semibold tracking-tight">Unmatched inbound messages</h1>
                <p className="mt-1 text-xs text-[var(--ff-backoffice-muted)]">Associate an inbound message only when the candidate contact is verified. Association does not record SMS consent.</p>
              </div>
            </div>
            <NeuButton disabled={query.isFetching} onClick={() => void query.refetch()} className="min-h-9 px-3 text-xs" aria-label="Refresh inbound SMS review">
              <RefreshCw className="mr-2 h-3.5 w-3.5" />Refresh
            </NeuButton>
          </NeuCard>

          {query.error && <NeuCard role="alert" className="flex flex-wrap items-start justify-between gap-3 border border-[var(--ff-backoffice-danger)] !bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_9%,var(--ff-backoffice-panel))] p-4 text-sm text-[var(--ff-backoffice-danger)]">
            <div className="flex min-w-0 items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{errorText(query.error)}</span></div>
            <NeuButton onClick={() => void query.refetch()} className="min-h-8 px-3 text-xs">Retry</NeuButton>
          </NeuCard>}

          {query.isLoading ? <div className="space-y-3" role="status" aria-label="Loading inbound messages">
            {[0, 1, 2].map((skeleton) => <div key={skeleton} className="h-44 animate-pulse border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)]" />)}
          </div> : !query.error && items.length === 0 ? <NeuCard className="border border-[var(--ff-backoffice-line)] !bg-[var(--ff-backoffice-panel)] p-10 text-center">
            <MessageSquare className="mx-auto mb-3 h-7 w-7 text-[var(--ff-backoffice-muted)]" />
            <h2 className="text-sm font-semibold">No inbound messages need review</h2>
            <p className="mt-1 text-xs text-[var(--ff-backoffice-muted)]">Messages awaiting association will appear here.</p>
          </NeuCard> : !query.error && <section className="space-y-3" aria-label="Inbound message queue">
            {items.map((item) => {
              const selectedIndex = selectedCandidates[item.id];
              const selectedCandidate = selectedIndex === undefined ? undefined : item.candidates[selectedIndex];
              const note = notes[item.id] ?? "";
              const noCandidates = item.candidates.length === 0;
              return <NeuCard key={item.id} className="min-w-0 space-y-4 border border-[var(--ff-backoffice-line)] !bg-[var(--ff-backoffice-panel)] p-4 md:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">Inbound from</p>
                    <p className="mt-1 break-all text-sm font-semibold">{item.phone || "Unknown phone number"}</p>
                  </div>
                  <time className="shrink-0 text-[11px] text-[var(--ff-backoffice-muted)]">{formatTime(item.received_at || item.created_at)}</time>
                </div>
                <div className="border-l-2 border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-panel-raised)] px-3 py-3">
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{item.body}</p>
                </div>
                {noCandidates ? <div className="border border-[var(--ff-backoffice-warning)] bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_10%,var(--ff-backoffice-panel))] p-3 text-xs leading-relaxed text-[var(--ff-backoffice-warning)]">
                  No verified contact candidate is available. This message will remain unassigned pending contact verification. No SMS consent is created.
                </div> : <>
                  <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="space-y-1.5">
                      <Label htmlFor={`sms-review-candidate-${item.id}`}>Verified contact candidate</Label>
                      <Select value={selectedIndex === undefined ? "" : String(selectedIndex)} onValueChange={(value) => setSelectedCandidates((current) => ({ ...current, [item.id]: Number(value) }))}>
                        <SelectTrigger id={`sms-review-candidate-${item.id}`} aria-label="Verified contact candidate">
                          <SelectValue placeholder="Choose a candidate" />
                        </SelectTrigger>
                        <SelectContent>
                          {item.candidates.map((candidate, index) => <SelectItem key={`${candidate.entityType}-${candidate.entityId}-${candidate.contactKey}-${index}`} value={String(index)}>
                            {candidate.entityName} · {candidate.contactName} · {candidate.phone} ({candidate.entityType})
                          </SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`sms-review-note-${item.id}`}>Review note</Label>
                      <Input id={`sms-review-note-${item.id}`} value={note} maxLength={500} required aria-required="true" aria-describedby={`sms-review-note-help-${item.id}`} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="At least 10 characters" />
                      <p id={`sms-review-note-help-${item.id}`} className="text-[10px] text-[var(--ff-backoffice-muted)]">Required · 10 to 500 characters</p>
                    </div>
                  </div>
                  {association.error && association.variables?.itemId === item.id && <p role="alert" className="text-xs text-[var(--ff-backoffice-danger)]">{errorText(association.error)}</p>}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[10px] text-[var(--ff-backoffice-muted)]">Association links this message to the selected record only; consent remains unchanged.</p>
                    <NeuButton disabled={!selectedCandidate || note.trim().length < 10 || association.isPending} onClick={() => selectedCandidate && association.mutate({ itemId: item.id, candidate: selectedCandidate, note: note.trim() })} className="min-h-9 px-3 text-xs">
                      {association.isPending && association.variables?.itemId === item.id ? "Associating…" : "Associate message"}
                    </NeuButton>
                  </div>
                </>}
              </NeuCard>;
            })}
          </section>}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ff-backoffice-line)] pt-4">
            <span className="text-xs text-[var(--ff-backoffice-muted)]">Page {page} of {pageCount} · {query.data?.total ?? 0} messages</span>
            <div className="flex gap-2">
              <NeuButton disabled={page <= 1 || query.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} className="min-h-9 px-3 text-xs"><ChevronLeft className="mr-1 h-3.5 w-3.5" />Previous</NeuButton>
              <NeuButton disabled={page >= pageCount || query.isFetching} onClick={() => setPage((current) => Math.min(pageCount, current + 1))} className="min-h-9 px-3 text-xs">Next<ChevronRight className="ml-1 h-3.5 w-3.5" /></NeuButton>
            </div>
          </div>
        </main>
      </NeuPageShell>
    </div>
  </div>;
}
