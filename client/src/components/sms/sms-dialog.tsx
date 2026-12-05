import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronLeft, ChevronRight, MessageSquare, RefreshCw, ShieldCheck, Send } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { smsSegments, smsTemplates } from "@shared/sms";

type SmsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityType: "carrier" | "broker";
  entityId: number;
};

type SmsContact = { key: string; name: string; phone: string; consent: "granted" | "revoked" | "none"; suppressed: boolean; primary?: boolean; isPrimary?: boolean; is_primary?: boolean };
type SmsItem = { id: string; body: string; direction: string; status: string; contact_name: string | null; phone: string; actor_id: string | null; created_at: string };
type SmsTemplate = { id: string; name: string; body: string; disabled?: boolean; reason?: string };
type SmsPayout = { id: number; invoiceId: number; invoiceNumber: string };
type SmsPage = { contacts: SmsContact[]; items: SmsItem[]; total: number; page: number; pageSize: number; config: { liveEnabled: boolean; message: string }; templates?: SmsTemplate[]; completedPayouts?: SmsPayout[]; canManageConsent?: boolean };
type PreparedMessage = { confirmationToken: string; recipient: { name: string; phone: string }; body: string; segments: { encoding: string; segments: number; units: number }; expiresAt: string };
type ReviewPage = { items: Array<{ id: string; body: string; phone: string; from?: string; received_at?: string; created_at?: string }>; total: number; page: number; pageSize: number };
type SendSmsResponse = { message?: { id?: string; status?: string } };

const panel = "border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)]";
const muted = "text-[var(--ff-backoffice-muted)]";
const errorText = "border border-[var(--ff-backoffice-danger)] bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_10%,var(--ff-backoffice-panel))] p-3 text-xs text-[var(--ff-backoffice-danger)]";
const dateTime = (value: string) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Date unavailable";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const responseJson = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || `Request failed (HTTP ${response.status}).`);
  return data as T;
};
const postJson = async <T,>(url: string, body: unknown): Promise<T> => {
  const response = await apiRequest("POST", url, body);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || result.error || `Request failed (HTTP ${response.status}).`);
  return result as T;
};

export function SmsDialog({ open, onOpenChange, entityType, entityId }: SmsDialogProps) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [contactKey, setContactKey] = useState("");
  const [templateId, setTemplateId] = useState("general");
  const [payoutId, setPayoutId] = useState("");
  const [body, setBody] = useState("");
  const [prepared, setPrepared] = useState<PreparedMessage | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentState, setConsentState] = useState<"granted" | "revoked">("granted");
  const [consentSource, setConsentSource] = useState("");
  const [consentEvidence, setConsentEvidence] = useState("");
  const [disclosureVersion, setDisclosureVersion] = useState("");
  const [affirmed, setAffirmed] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewPage, setReviewPage] = useState(1);
  const [reviewContact, setReviewContact] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [sentMessage, setSentMessage] = useState("");
  const [sendKey, setSendKey] = useState("");
  const base = `/api/sms/${entityType}/${entityId}`;
  const queryKey = [base, page] as const;
  const { data, isLoading, error, refetch, isFetching } = useQuery<SmsPage>({
    queryKey,
    enabled: open,
    queryFn: () => responseJson<SmsPage>(`${base}?page=${page}`),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const contacts = data?.contacts ?? [];
  const selectedContact = contacts.find((contact) => contact.key === contactKey);
  const templates: readonly SmsTemplate[] = (data?.templates ?? smsTemplates).map((template) => template.id === "payment_reminder"
    ? { ...template, disabled: true, reason: template.reason || "Unavailable pending provider approval for this use case." }
    : template);
  const currentTemplate = templates.find((template) => template.id === templateId);
  const primaryContact = contacts.find((contact) => contact.primary || contact.isPrimary || contact.is_primary) ?? contacts[0];
  const completedPayouts = data?.completedPayouts ?? [];
  const currentSegments = useMemo(() => smsSegments(body), [body]);
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / 15));
  const canManageConsent = data?.canManageConsent === true;
  const baseCostEstimate = (currentSegments.segments * 0.0083).toFixed(4);

  useEffect(() => {
    if (!contactKey && primaryContact?.key) {
      setContactKey(primaryContact.key);
      setReviewContact(primaryContact.key);
    }
  }, [contactKey, primaryContact?.key]);

  const prepareMutation = useMutation({
    mutationFn: async () => {
      if (!selectedContact) throw new Error("Choose a contact before preparing a message.");
      if (selectedContact.consent !== "granted" || selectedContact.suppressed) throw new Error("This contact is not currently eligible for messaging.");
      if (templateId === "funding_completed" && !payoutId) throw new Error("Choose a completed payout before preparing this message.");
      return postJson<PreparedMessage>(`${base}/prepare`, {
        contactKey, body: body.trim(), template: templateId,
        ...(templateId === "funding_completed" ? { payoutId: Number(payoutId) } : {}),
      });
    },
    onSuccess: (result: PreparedMessage) => { setPrepared(result); setSendKey(crypto.randomUUID()); setSentMessage(""); },
  });
  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!prepared || !sendKey) throw new Error("Prepare and review the message before confirming.");
      return postJson<SendSmsResponse>(`${base}/send`, { confirmationToken: prepared.confirmationToken, idempotencyKey: sendKey });
    },
    onSuccess: (result: SendSmsResponse) => {
      const status = result?.message?.status;
      setSentMessage(status === "queued"
        ? "Message queued. Delivery is not confirmed."
        : status === "accepted"
          ? "Provider accepted the message. Delivery is not confirmed."
          : status
            ? `SMS status: ${status}. Delivery is not confirmed.`
            : "The SMS request response was received. Delivery is not confirmed.");
      setPrepared(null);
      setBody("");
      setTemplateId("general");
      setPayoutId("");
      void queryClient.invalidateQueries({ queryKey: [base] });
    },
  });
  const consentMutation = useMutation({
    mutationFn: async () => postJson(`${base}/consent`, {
      contactKey, state: consentState, source: consentSource.trim(), evidence: consentEvidence.trim(),
      disclosureVersion: disclosureVersion.trim(), affirmed: true,
    }),
    onSuccess: () => {
      setConsentOpen(false);
      setConsentEvidence("");
      setConsentSource("");
      setDisclosureVersion("");
      setAffirmed(false);
      void queryClient.invalidateQueries({ queryKey: [base] });
    },
  });

  const reviewQuery = useQuery<ReviewPage>({
    queryKey: ["/api/sms/review", reviewPage],
    enabled: open && reviewOpen && canManageConsent,
    queryFn: () => responseJson<ReviewPage>(`/api/sms/review?page=${reviewPage}`),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const reviewPages = Math.max(1, Math.ceil((reviewQuery.data?.total ?? 0) / (reviewQuery.data?.pageSize || 15)));
  const associateMutation = useMutation({
    mutationFn: async (id: string) => postJson(`/api/sms/review/${id}/associate`, {
      entityType, entityId, contactKey: reviewContact, note: reviewNote.trim(),
    }),
    onSuccess: () => {
      setReviewNote("");
      void reviewQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: [base] });
    },
  });

  const chooseContact = (key: string) => {
    setContactKey(key);
    setPrepared(null);
    setSentMessage("");
    const contact = contacts.find((entry) => entry.key === key);
    if (contact) setReviewContact(key);
  };
  const editBody = (value: string) => { setBody(value); setPrepared(null); setSentMessage(""); };
  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    setPrepared(null);
    setSentMessage("");
    const template = templates.find((entry) => entry.id === id);
    if (template && !template.disabled) setBody(template.body);
    setPayoutId("");
  };
  const choosePayout = (value: string) => {
    setPayoutId(value);
    setPrepared(null);
    setSentMessage("");
  };
  const liveDisabled = data ? !data.config.liveEnabled : false;
  const hasError = prepareMutation.error || sendMutation.error || consentMutation.error || associateMutation.error;

  return <Dialog open={open} onOpenChange={(next) => { if (!prepareMutation.isPending && !sendMutation.isPending && !consentMutation.isPending) onOpenChange(next); }}>
    <DialogContent className="max-h-[94dvh] max-w-3xl overflow-y-auto border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] p-0 text-[var(--ff-backoffice-ink)]">
      <DialogHeader className="border-b border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-5 py-4">
        <DialogTitle className="flex items-center gap-2 text-base"><MessageSquare className="h-4 w-4 text-[var(--ff-backoffice-cyan)]" />SMS communications</DialogTitle>
        <DialogDescription className={muted}>Review consent, prepare an exact message, and inspect the communication history for this {entityType}.</DialogDescription>
      </DialogHeader>
      <div className="space-y-5 px-4 py-4 sm:px-5">
        {error && <div className={errorText} role="alert"><p>{errorMessage(error)}</p><Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Retry loading SMS</Button></div>}
        {hasError && <div className={errorText} role="alert">{errorMessage(hasError)}</div>}
        {sentMessage && <div role="status" className="border border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)] p-3 text-xs text-[var(--ff-backoffice-ink)]">{sentMessage}</div>}
        {liveDisabled && <div className="border border-[var(--ff-backoffice-warning)] bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_12%,var(--ff-backoffice-panel))] p-3 text-xs text-[var(--ff-backoffice-warning)]" role="status">
          <strong>Live SMS is disabled.</strong> {data?.config.message || "Sending is unavailable; history remains available."}
        </div>}

        <section className="space-y-3" aria-label="SMS message composer">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--ff-backoffice-muted)]">Compose</h3>
            {canManageConsent && <Button variant="outline" size="sm" className="min-h-9" onClick={() => { setReviewOpen((value) => !value); setReviewPage(1); }}>
              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />{reviewOpen ? "Close inbound review" : "Inbound review"}
            </Button>}
          </div>
          {isLoading ? <div className="space-y-2" aria-label="Loading SMS contacts"><div className="h-10 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" /><div className="h-24 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" /></div> : <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sms-contact">Recipient contact</Label>
                <Select value={contactKey} onValueChange={chooseContact}>
                  <SelectTrigger id="sms-contact" aria-label="Recipient contact"><SelectValue placeholder="Select a contact" /></SelectTrigger>
                  <SelectContent>{contacts.map((contact) => <SelectItem key={contact.key} value={contact.key}>{contact.name} · {contact.phone}</SelectItem>)}</SelectContent>
                </Select>
                {selectedContact && <p className={`text-[11px] ${selectedContact.consent === "granted" && !selectedContact.suppressed ? "text-[var(--ff-backoffice-success)]" : "text-[var(--ff-backoffice-warning)]"}`}>
                  Consent: {selectedContact.consent}{selectedContact.suppressed ? " · suppressed" : ""}
                </p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sms-template">Message template</Label>
                <Select value={templateId} onValueChange={chooseTemplate}>
                  <SelectTrigger id="sms-template" aria-label="Message template"><SelectValue /></SelectTrigger>
                  <SelectContent>{templates.map((template) => <SelectItem key={template.id} value={template.id} disabled={template.disabled}>
                    {template.name}{template.disabled ? " · unavailable" : ""}
                  </SelectItem>)}</SelectContent>
                </Select>
                {templates.some((template) => template.disabled) && <ul className="space-y-1 text-[10px] text-[var(--ff-backoffice-warning)]">
                  {templates.filter((template) => template.disabled).map((template) => <li key={template.id}><strong>{template.name}:</strong> {template.reason}</li>)}
                </ul>}
              </div>
            </div>
            {templateId === "funding_completed" && <div className="space-y-1.5">
              <Label htmlFor="sms-completed-payout">Completed payout</Label>
              <Select value={payoutId} onValueChange={choosePayout}>
                <SelectTrigger id="sms-completed-payout" aria-label="Completed payout"><SelectValue placeholder="Select a completed payout" /></SelectTrigger>
                <SelectContent>{completedPayouts.map((payout) => <SelectItem key={payout.id} value={String(payout.id)}>
                  {payout.invoiceNumber} · payout {payout.id}
                </SelectItem>)}</SelectContent>
              </Select>
              {completedPayouts.length === 0 && <p className="text-[11px] text-[var(--ff-backoffice-warning)]">No completed payouts are available for this profile.</p>}
            </div>}
            {selectedContact && selectedContact.consent !== "granted" && <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--ff-backoffice-warning)] p-3 text-xs text-[var(--ff-backoffice-warning)]">
              <span>{selectedContact.consent === "revoked" ? "Consent is revoked. Do not contact this person." : "Consent has not been recorded for this contact."}</span>
              {selectedContact?.key.startsWith("portal:") ? <p className={muted}>This representative manages SMS consent in their customer portal.</p> : canManageConsent && <Button variant="outline" size="sm" onClick={() => { setConsentState("granted"); setConsentOpen(true); }}>Record consent</Button>}
            </div>}
            {selectedContact?.consent === "granted" && canManageConsent && <Button variant="outline" size="sm" onClick={() => { setConsentState("revoked"); setConsentOpen(true); }}>Record revocation</Button>}
            <p className="border border-[var(--ff-backoffice-warning)] bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_10%,var(--ff-backoffice-panel))] p-2.5 text-[11px] leading-relaxed text-[var(--ff-backoffice-warning)]">
              A contact appearing in the directory is not evidence of SMS consent. Confirm documented permission before messaging.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="sms-body">Message body</Label>
              <Textarea id="sms-body" value={body} maxLength={1200} rows={4} onChange={(event) => editBody(event.target.value)} placeholder="Review and edit the message text before preparing." aria-describedby="sms-segment-help" />
              <p id="sms-segment-help" className={`text-[11px] ${muted}`}>{currentSegments.encoding} · {currentSegments.units} units · {currentSegments.segments} segment{currentSegments.segments === 1 ? "" : "s"} · {body.length}/1200 characters</p>
              <p className={`text-[11px] ${muted}`}>Illustrative base estimate: ${baseCostEstimate} at $0.0083 per segment. Excludes carrier, number, and campaign fees; this is not a quote.</p>
            </div>
            {prepared ? <div className="space-y-3 border border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)] p-3" aria-label="Final SMS review">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--ff-backoffice-ink)]"><AlertCircle className="h-4 w-4 text-[var(--ff-backoffice-cyan)]" />Final review — confirm exact recipient and text</div>
              <dl className="grid gap-2 text-xs sm:grid-cols-[100px_minmax(0,1fr)]">
                <dt className={muted}>Recipient</dt><dd className="min-w-0 break-words font-semibold">{prepared.recipient.name} · {prepared.recipient.phone}</dd>
                <dt className={muted}>Message</dt><dd className="whitespace-pre-wrap break-words">{prepared.body}</dd>
                <dt className={muted}>Estimate</dt><dd>{prepared.segments.encoding} · {prepared.segments.units} units · {prepared.segments.segments} segment{prepared.segments.segments === 1 ? "" : "s"}</dd>
                <dt className={muted}>Expires</dt><dd>{dateTime(prepared.expiresAt)}</dd>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => { setPrepared(null); setSendKey(""); }}>Edit message</Button>
                <Button disabled={sendMutation.isPending || liveDisabled} onClick={() => sendMutation.mutate()}><Send className="mr-2 h-3.5 w-3.5" />{sendMutation.isPending ? "Sending…" : "Confirm and send"}</Button>
              </div>
            </div> : <Button disabled={!selectedContact || selectedContact.consent !== "granted" || selectedContact.suppressed || !body.trim() || !!currentTemplate?.disabled || (templateId === "funding_completed" && !payoutId) || prepareMutation.isPending || liveDisabled} onClick={() => prepareMutation.mutate()}>
              {prepareMutation.isPending ? "Preparing…" : "Prepare for review"}
            </Button>}
          </>}
        </section>

        {consentOpen && <section className={`${panel} space-y-3 p-3`} aria-label="Consent evidence form">
          <div><h3 className="text-sm font-semibold">Record {consentState === "granted" ? "SMS consent" : "consent revocation"}</h3><p className={`mt-1 text-[11px] ${muted}`}>Only an authorized manager can record consent. Directory membership alone is not consent.</p></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="sms-consent-source">Source of {consentState === "granted" ? "consent" : "revocation"}</Label><Input id="sms-consent-source" value={consentSource} onChange={(event) => setConsentSource(event.target.value)} placeholder="For example, signed form or recorded call" /></div>
            <div className="space-y-1"><Label htmlFor="sms-disclosure-version">Disclosure version</Label><Input id="sms-disclosure-version" value={disclosureVersion} onChange={(event) => setDisclosureVersion(event.target.value)} placeholder="Version or date shown to contact" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="sms-consent-evidence">Evidence details</Label><Textarea id="sms-consent-evidence" value={consentEvidence} onChange={(event) => setConsentEvidence(event.target.value)} rows={3} placeholder="Describe what the contact explicitly agreed to or requested." /></div>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={affirmed} onChange={(event) => setAffirmed(event.target.checked)} className="mt-0.5 accent-[var(--ff-backoffice-cyan)]" />I confirm this evidence reflects the contact’s explicit {consentState === "granted" ? "SMS consent" : "revocation"}.</label>
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setConsentOpen(false)}>Cancel</Button><Button disabled={!contactKey || !consentSource.trim() || !consentEvidence.trim() || !disclosureVersion.trim() || !affirmed || consentMutation.isPending} onClick={() => consentMutation.mutate()}>{consentMutation.isPending ? "Saving…" : "Save evidence"}</Button></div>
        </section>}

        {reviewOpen && canManageConsent && <section className="space-y-3 border-t border-[var(--ff-backoffice-line)] pt-4" aria-label="Restricted inbound SMS review">
          <div><h3 className="text-sm font-semibold">Inbound review</h3><p className={`mt-1 text-[11px] ${muted}`}>Restricted to managers and administrators. Associating a message does not create or change consent.</p></div>
          {!canManageConsent ? <p className={muted}>Inbound review is unavailable for this account.</p> : reviewQuery.isLoading ? <div className="h-20 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" /> :
            reviewQuery.error ? <div role="alert" className={errorText}>{errorMessage(reviewQuery.error)} <Button variant="outline" size="sm" onClick={() => void reviewQuery.refetch()}>Retry</Button></div> :
              <div className="space-y-3">
                {(reviewQuery.data?.items.length ?? 0) === 0 ? <p className={`${panel} p-4 text-xs ${muted}`}>No unassociated inbound messages are available.</p> :
                  reviewQuery.data?.items.map((item) => <article key={item.id} className={`${panel} space-y-2 p-3`}>
                    <div className="flex flex-wrap justify-between gap-2 text-[11px]"><span className="font-semibold">{item.phone || item.from || "Unknown sender"}</span><time className={muted}>{dateTime(item.received_at || item.created_at || "")}</time></div>
                    <p className="whitespace-pre-wrap break-words text-xs">{item.body}</p>
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                      <div className="space-y-1"><Label htmlFor={`review-contact-${item.id}`}>Associate to contact</Label><Select value={reviewContact} onValueChange={setReviewContact}><SelectTrigger id={`review-contact-${item.id}`}><SelectValue placeholder="Select contact" /></SelectTrigger><SelectContent>{contacts.map((contact) => <SelectItem key={contact.key} value={contact.key}>{contact.name} · {contact.phone}</SelectItem>)}</SelectContent></Select></div>
                      <div className="space-y-1"><Label htmlFor={`review-note-${item.id}`}>Review note</Label><Input id={`review-note-${item.id}`} value={reviewNote} maxLength={500} required aria-required="true" aria-describedby={`review-note-help-${item.id}`} onChange={(event) => setReviewNote(event.target.value)} placeholder="At least 10 characters" /><p id={`review-note-help-${item.id}`} className={`text-[10px] ${muted}`}>Required · 10 to 500 characters</p></div>
                      <Button className="self-end" disabled={!reviewContact || reviewNote.trim().length < 10 || associateMutation.isPending} onClick={() => associateMutation.mutate(item.id)}>Associate</Button>
                    </div>
                  </article>)}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-[11px] ${muted}`}>Page {reviewPage} of {reviewPages}</span>
                  <div className="flex gap-2"><Button variant="outline" size="sm" disabled={reviewPage <= 1} onClick={() => setReviewPage((value) => Math.max(1, value - 1))}><ChevronLeft className="mr-1 h-3.5 w-3.5" />Previous</Button><Button variant="outline" size="sm" disabled={reviewPage >= reviewPages} onClick={() => setReviewPage((value) => Math.min(reviewPages, value + 1))}>Next<ChevronRight className="ml-1 h-3.5 w-3.5" /></Button></div>
                </div>
              </div>}
        </section>}

        <section className="space-y-3 border-t border-[var(--ff-backoffice-line)] pt-4" aria-label="SMS message history">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h3 className="text-sm font-semibold">Message history</h3><p className={`text-[11px] ${muted}`}>{data?.total ?? 0} recorded messages · newest first</p></div>
            <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}><RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />Refresh</Button>
          </div>
          {isLoading ? <div className="space-y-2" aria-label="Loading SMS history">{[1, 2].map((item) => <div key={item} className="h-16 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" />)}</div> :
            data?.items.length ? <div className="space-y-2">{data.items.map((item) => <article key={item.id} className={`${panel} min-w-0 p-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-[10px]">
                  <span className="font-bold uppercase tracking-wide">{item.direction}</span><span className="border border-[var(--ff-backoffice-line-strong)] px-1.5 py-0.5">{item.status}</span>
                  <span className={muted}>{item.contact_name || item.phone}</span>
                </div><time className={`shrink-0 text-[10px] ${muted}`}>{dateTime(item.created_at)}</time>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed">{item.body}</p>
              <p className={`mt-2 text-[10px] ${muted}`}>By {item.actor_id ? `staff ID ${item.actor_id}` : "system"}</p>
            </article>)}</div> : <div className={`${panel} p-5 text-center`}><MessageSquare className="mx-auto mb-2 h-5 w-5 text-[var(--ff-backoffice-muted)]" /><p className="text-xs font-semibold">No SMS history yet</p><p className={`mt-1 text-[11px] ${muted}`}>Recorded messages for this profile will appear here.</p></div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`text-[11px] ${muted}`}>Page {page} of {pageCount}</span>
            <div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1 || isFetching} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft className="mr-1 h-3.5 w-3.5" />Previous</Button><Button variant="outline" size="sm" disabled={page >= pageCount || isFetching} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next<ChevronRight className="ml-1 h-3.5 w-3.5" /></Button></div>
          </div>
        </section>
      </div>
      <DialogFooter className="border-t border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-5 py-3">
        <Button variant="outline" onClick={() => onOpenChange(false)}><Check className="mr-1.5 h-3.5 w-3.5" />Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export default SmsDialog;
