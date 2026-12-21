import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronDown, ChevronUp, MessageSquare, RefreshCw, Send, ShieldCheck } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { smsSegments, smsTemplates } from "@shared/sms";
import "./sms-dialog.css";
import { applySmsHistoryPage, mergeSmsHistory } from "./sms-conversation-state";
import {
  consentSourceLabel,
  pickDefaultSmsContact,
  resolveConsentStatus,
  shouldShowManualConsentEntry,
  shouldShowManualRevokeAction,
  smsStatusLabel,
  type SmsContactView,
} from "./sms-consent-status";

type SmsDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; entityType: "carrier" | "broker"; entityId: number };
type SmsContact = SmsContactView;
type SmsItem = { id: string; body: string; direction: string; status: string; contact_name: string | null; phone: string; actor_id: string | null; created_at: string };
type SmsTemplate = { id: string; name: string; body: string; disabled?: boolean; reason?: string };
type SmsPayout = { id: number; invoiceId: number; invoiceNumber: string };
type ReadinessItem = { state?: string; label?: string };
type SmsReadiness = { connection?: ReadinessItem; sender?: ReadinessItem; approval?: ReadinessItem; webhooksEnabled?: boolean; deliveryState?: string; deliveryLabel?: string; blockers?: string[] };
type SmsPage = { contacts: SmsContact[]; items: SmsItem[]; total: number; page: number; pageSize: number; config: { liveEnabled: boolean; message: string; readiness?: SmsReadiness }; templates?: SmsTemplate[]; completedPayouts?: SmsPayout[]; canManageConsent?: boolean };
type PreparedMessage = { confirmationToken: string; recipient: { name: string; phone: string }; body: string; segments: { encoding: string; segments: number; units: number }; expiresAt: string };
type ReviewPage = { items: Array<{ id: string; body: string; phone: string; from?: string; received_at?: string; created_at?: string }>; total: number; page: number; pageSize: number };
type SendSmsResponse = { message?: { id?: string; status?: string } };
type DraftSnapshot = { context: string; contactKey: string; body: string; templateId: string; payoutId: string };

const panel = "border border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)]";
const muted = "text-[var(--ff-backoffice-muted)]";
const errorClass = "border border-[var(--ff-backoffice-danger)] bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_10%,var(--ff-backoffice-panel))] p-3 text-xs text-[var(--ff-backoffice-danger)]";
const dateTime = (value: string) => {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Date unavailable";
};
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
const draftMatches = (a: DraftSnapshot, b: DraftSnapshot) =>
  a.context === b.context && a.contactKey === b.contactKey && a.body === b.body && a.templateId === b.templateId && a.payoutId === b.payoutId;
const statusTone = (status: string) => {
  const value = status.toLowerCase();
  if (["delivered", "sent"].includes(value)) return "sms-status-success";
  if (["failed", "undelivered", "rejected"].includes(value)) return "sms-status-failed";
  if (["queued", "accepted", "sending", "acceptance_unknown"].includes(value)) return "sms-status-pending";
  return "sms-status-neutral";
};
const directionIn = (direction: string) => ["inbound", "incoming", "received"].includes(direction.toLowerCase());
const readinessLabel = (item?: ReadinessItem) => item?.label || item?.state || "Unknown / unverified";

export function SmsDialog({ open, onOpenChange, entityType, entityId }: SmsDialogProps) {
  // Remount before paint when the company/open session changes. Passive resets
  // alone can briefly expose the previous company's history or confirmation.
  return <SmsConversation key={`${entityType}:${entityId}:${open}`} open={open} onOpenChange={onOpenChange} entityType={entityType} entityId={entityId} />;
}

function SmsConversation({ open, onOpenChange, entityType, entityId }: SmsDialogProps) {
  const queryClient = useQueryClient();
  const context = `${entityType}:${entityId}`;
  const base = `/api/sms/${entityType}/${entityId}`;
  const [page, setPage] = useState(1);
  const [historyPages, setHistoryPages] = useState<Record<number, SmsItem[]>>({});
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
  const [mutationError, setMutationError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dialogElement, setDialogElement] = useState<HTMLDivElement | null>(null);
  const pendingScrollHeight = useRef<number | null>(null);
  const firstHistoryPaint = useRef(true);
  const followLatest = useRef(true);
  const contextRef = useRef(context);
  const draftRef = useRef<DraftSnapshot>({ context, contactKey, body, templateId, payoutId });
  contextRef.current = context;
  draftRef.current = { context, contactKey, body, templateId, payoutId };

  const { data, isLoading, error, refetch, isFetching } = useQuery<SmsPage>({
    queryKey: [base, page],
    enabled: open,
    queryFn: () => responseJson<SmsPage>(`${base}?page=${page}`),
    staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const contacts = data?.contacts ?? [];
  const selectedContact = contacts.find((contact) => contact.key === contactKey);
  const templates: readonly SmsTemplate[] = (data?.templates ?? smsTemplates).map((template) => template.id === "payment_reminder"
    ? { ...template, disabled: true, reason: template.reason || "Unavailable for this restricted messaging use case." }
    : template);
  const currentTemplate = templates.find((template) => template.id === templateId);
  const primaryContact = pickDefaultSmsContact(contacts);
  const completedPayouts = data?.completedPayouts ?? [];
  const draftSegments = useMemo(() => smsSegments(body), [body]);
  const canManageConsent = data?.canManageConsent === true;
  const liveDisabled = data ? !data.config.liveEnabled : true;
  const selectedConsentStatus = resolveConsentStatus(selectedContact);
  const showManualConsent = shouldShowManualConsentEntry(selectedContact, canManageConsent);
  const showManualRevoke = shouldShowManualRevokeAction(selectedContact, canManageConsent);
  const historyItems = useMemo(() => mergeSmsHistory(historyPages), [historyPages]);
  const lastLoadedPage = Math.max(1, ...Object.keys(historyPages).map(Number));
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize || 15)));
  const draftSignature = { context, contactKey, body, templateId, payoutId };

  useEffect(() => {
    setPage(1);
    setHistoryPages({});
    setContactKey("");
    setTemplateId("general");
    setPayoutId("");
    setBody("");
    setPrepared(null);
    setSendKey("");
    setSentMessage("");
    setMutationError("");
    setConsentOpen(false);
    setConsentSource("");
    setConsentEvidence("");
    setDisclosureVersion("");
    setAffirmed(false);
    setReviewOpen(false);
    setReviewPage(1);
    setReviewContact("");
    setReviewNote("");
    firstHistoryPaint.current = true;
    pendingScrollHeight.current = null;
  }, [context, open]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = dialogElement;
    if (!open || !viewport || !element) return;
    const syncVisualHeight = () => {
      element.style.setProperty("--sms-visual-height", `${viewport.height}px`);
      element.style.setProperty("--sms-visual-top", `${viewport.offsetTop}px`);
    };
    syncVisualHeight();
    viewport.addEventListener("resize", syncVisualHeight);
    viewport.addEventListener("scroll", syncVisualHeight);
    return () => {
      viewport.removeEventListener("resize", syncVisualHeight);
      viewport.removeEventListener("scroll", syncVisualHeight);
      element.style.removeProperty("--sms-visual-height");
      element.style.removeProperty("--sms-visual-top");
    };
  }, [open, dialogElement]);

  useEffect(() => {
    if (!data) return;
    setHistoryPages((current) => applySmsHistoryPage(current, data.page, data.items, data.total));
  }, [data]);
  useEffect(() => {
    if (!contactKey && primaryContact?.key) {
      setContactKey(primaryContact.key);
      setReviewContact(primaryContact.key);
    }
  }, [contactKey, primaryContact?.key]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !historyItems.length) return;
    if (pendingScrollHeight.current !== null) {
      el.scrollTop += el.scrollHeight - pendingScrollHeight.current;
      pendingScrollHeight.current = null;
    } else if (firstHistoryPaint.current || followLatest.current) {
      el.scrollTop = el.scrollHeight;
      firstHistoryPaint.current = false;
    }
  }, [historyItems, prepared]);

  const prepareMutation = useMutation({
    mutationFn: async (snapshot: DraftSnapshot) => {
      const contact = contacts.find((entry) => entry.key === snapshot.contactKey);
      if (!contact) throw new Error("Choose a contact before preparing a message.");
      if (contact.consent !== "granted" || contact.suppressed) throw new Error("This contact is not currently eligible for messaging.");
      if (snapshot.templateId === "funding_completed" && !snapshot.payoutId) throw new Error("Choose a completed payout before preparing this message.");
      return postJson<PreparedMessage>(`${base}/prepare`, {
        contactKey: snapshot.contactKey, body: snapshot.body.trim(), template: snapshot.templateId,
        ...(snapshot.templateId === "funding_completed" ? { payoutId: Number(snapshot.payoutId) } : {}),
      });
    },
    onMutate: () => setMutationError(""),
    onSuccess: (result, snapshot) => {
      if (!draftMatches(draftRef.current, snapshot)) return;
      followLatest.current = true;
      setPrepared(result);
      setSendKey(crypto.randomUUID());
      setSentMessage("");
    },
    onError: (err, snapshot) => {
      if (draftMatches(draftRef.current, snapshot)) setMutationError(errorMessage(err));
    },
  });
  const sendMutation = useMutation({
    mutationFn: async (args: { context: string; prepared: PreparedMessage; key: string; draft: DraftSnapshot }) => {
      if (args.context !== contextRef.current) throw new Error("This message context changed. Review the current conversation.");
      return postJson<SendSmsResponse>(`${base}/send`, { confirmationToken: args.prepared.confirmationToken, idempotencyKey: args.key });
    },
    onMutate: () => setMutationError(""),
    onSuccess: (result, args) => {
      if (args.context !== contextRef.current || !draftMatches(draftRef.current, args.draft)) return;
      const status = result?.message?.status;
      setSentMessage(status === "queued" ? "Message queued. Delivery is not confirmed."
        : status === "accepted" ? "Provider accepted the message. Delivery is not confirmed."
          : status ? `SMS status: ${status}. Delivery is not confirmed.` : "The SMS request response was received. Delivery is not confirmed.");
      setPrepared(null);
      setSendKey("");
      setBody("");
      setTemplateId("general");
      setPayoutId("");
      followLatest.current = true;
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: [base] });
    },
    onError: (err, args) => { if (args.context === contextRef.current) setMutationError(errorMessage(err)); },
  });
  const consentMutation = useMutation({
    mutationFn: async (args: { context: string; contactKey: string; state: "granted" | "revoked"; source: string; evidence: string; disclosureVersion: string }) => {
      return postJson(`${base}/consent`, {
        contactKey: args.contactKey, state: args.state, source: args.source, evidence: args.evidence,
        disclosureVersion: args.disclosureVersion, affirmed: true,
      });
    },
    onMutate: () => setMutationError(""),
    onSuccess: (_result, args) => {
      if (args.context !== contextRef.current) return;
      setConsentOpen(false); setConsentEvidence(""); setConsentSource(""); setDisclosureVersion(""); setAffirmed(false);
      void queryClient.invalidateQueries({ queryKey: [base] });
    },
    onError: (err, args) => { if (args.context === contextRef.current) setMutationError(errorMessage(err)); },
  });

  const reviewQuery = useQuery<ReviewPage>({
    queryKey: ["/api/sms/review", reviewPage],
    enabled: open && reviewOpen && canManageConsent,
    queryFn: () => responseJson<ReviewPage>(`/api/sms/review?page=${reviewPage}`),
    staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const reviewPages = Math.max(1, Math.ceil((reviewQuery.data?.total ?? 0) / (reviewQuery.data?.pageSize || 15)));
  const associateMutation = useMutation({
    mutationFn: async (args: { id: string; context: string }) => postJson(`/api/sms/review/${args.id}/associate`, {
      entityType, entityId, contactKey: reviewContact, note: reviewNote.trim(),
    }),
    onMutate: () => setMutationError(""),
    onSuccess: (_result, args) => {
      if (args.context !== contextRef.current) return;
      setReviewNote(""); void reviewQuery.refetch(); void queryClient.invalidateQueries({ queryKey: [base] });
    },
    onError: (err, args) => { if (args.context === contextRef.current) setMutationError(errorMessage(err)); },
  });

  const editBody = (value: string) => { setBody(value); setPrepared(null); setSendKey(""); setSentMessage(""); };
  const chooseContact = (key: string) => {
    setContactKey(key); setPrepared(null); setSendKey(""); setSentMessage("");
    setReviewContact(key); setConsentOpen(false);
  };
  const chooseTemplate = (id: string) => {
    setTemplateId(id); setPrepared(null); setSendKey(""); setSentMessage("");
    const template = templates.find((entry) => entry.id === id);
    if (template && !template.disabled) setBody(template.body);
    setPayoutId("");
  };
  const readiness = data?.config.readiness;
  const deliveryBadgeLabel = readiness?.deliveryLabel || smsStatusLabel("delivery_unavailable");
  const contextualWarning = selectedContact && selectedConsentStatus === "opted_out"
    ? "Opted Out: This recipient has opted out or been suppressed. Older consent records cannot override an opt-out."
    : selectedContact && selectedConsentStatus === "consent_required"
      ? selectedContact.key.startsWith("portal:")
        ? "Consent Required: This representative has not opted into operational SMS in their customer portal."
        : "Consent Required: No qualifying SMS consent is on file for this number. Directory membership is not permission to message."
      : !data?.config.liveEnabled
        ? `${deliveryBadgeLabel}: ${data?.config.message || "Live SMS sending is disabled until authorized. Qualifying consent and conversation history remain available."}`
        : currentTemplate?.disabled ? currentTemplate.reason || "This template is unavailable."
          : !selectedContact ? "Choose a listed contact. Messaging remains subject to documented permission." : "";
  const loadOlder = () => {
    if (lastLoadedPage >= pageCount || isFetching) return;
    if (scrollRef.current) pendingScrollHeight.current = scrollRef.current.scrollHeight;
    setPage(Math.min(pageCount, lastLoadedPage + 1));
  };
  const requestClose = (next: boolean) => {
    if (!prepareMutation.isPending && !sendMutation.isPending && !consentMutation.isPending && !associateMutation.isPending) onOpenChange(next);
  };
  const disabledDraft = prepareMutation.isPending || sendMutation.isPending || !!prepared;
  const mayPrepare = !!selectedContact && selectedContact.consent === "granted" && !selectedContact.suppressed && !!body.trim()
    && !currentTemplate?.disabled && !(templateId === "funding_completed" && !payoutId) && !liveDisabled && !disabledDraft;
  const historyError = error ? errorMessage(error) : "";

  return <Dialog open={open} onOpenChange={requestClose}>
    <DialogContent ref={setDialogElement} className="sms-dialog flex max-h-[94dvh] flex-col gap-0 overflow-hidden border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel)] p-0 text-[var(--ff-backoffice-ink)] sm:max-w-3xl">
      <DialogHeader className="shrink-0 border-b border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-4 py-3 sm:px-5">
        <div className="flex items-start justify-between gap-3 pr-8">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-base"><MessageSquare className="h-4 w-4 text-[var(--ff-backoffice-cyan)]" />SMS conversation</DialogTitle>
            <DialogDescription className={`mt-1 truncate text-xs ${muted}`}>{selectedContact ? `${selectedContact.name} · ${selectedContact.phone}` : `Carrier and broker communication history`}</DialogDescription>
          </div>
          {canManageConsent && <Button variant="outline" size="sm" className="shrink-0" onClick={() => { setReviewOpen((v) => !v); setReviewPage(1); }}>
            <ShieldCheck className="h-3.5 w-3.5 sm:mr-1.5" /><span className="sr-only sm:not-sr-only">{reviewOpen ? "Close review" : "Inbound review"}</span>
          </Button>}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px]">
          <div className="flex items-center gap-1.5"><Label htmlFor="sms-contact" className="sr-only">Recipient contact</Label>
            <Select value={contactKey} onValueChange={chooseContact} disabled={disabledDraft}>
              <SelectTrigger id="sms-contact" aria-label="Recipient contact" className="h-8 w-[min(100%,310px)] text-xs"><SelectValue placeholder="Select recipient" /></SelectTrigger>
              <SelectContent>{contacts.map((contact) => {
                const status = resolveConsentStatus(contact);
                return <SelectItem key={contact.key} value={contact.key}>{contact.name} · {contact.phone} · {smsStatusLabel(status)}</SelectItem>;
              })}</SelectContent>
            </Select>
          </div>
          {selectedContact && (
            <span
              data-sms-consent-status={selectedConsentStatus}
              className={
                selectedConsentStatus === "consent_verified"
                  ? "inline-flex items-center gap-1 rounded-full border border-[var(--ff-backoffice-success)]/40 bg-[color-mix(in_srgb,var(--ff-backoffice-success)_12%,transparent)] px-2 py-0.5 font-semibold text-[var(--ff-backoffice-success)]"
                  : selectedConsentStatus === "opted_out"
                    ? "inline-flex items-center gap-1 rounded-full border border-[var(--ff-backoffice-danger)]/40 bg-[color-mix(in_srgb,var(--ff-backoffice-danger)_12%,transparent)] px-2 py-0.5 font-semibold text-[var(--ff-backoffice-danger)]"
                    : "inline-flex items-center gap-1 rounded-full border border-[var(--ff-backoffice-warning)]/40 bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_12%,transparent)] px-2 py-0.5 font-semibold text-[var(--ff-backoffice-warning)]"
              }
            >
              {smsStatusLabel(selectedConsentStatus)}
            </span>
          )}
          {data && liveDisabled && (
            <span
              data-sms-delivery-status={readiness?.deliveryState || "delivery_unavailable"}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--ff-backoffice-warning)]/40 bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_12%,transparent)] px-2 py-0.5 font-semibold text-[var(--ff-backoffice-warning)]"
            >
              {deliveryBadgeLabel}
            </span>
          )}
          {showManualConsent && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[10px]" onClick={() => { setConsentState("granted"); setConsentOpen((v) => !v); }} aria-expanded={consentOpen}>
              {consentOpen ? "Close consent form" : "Record consent evidence"} {consentOpen ? <ChevronUp className="ml-1 h-3 w-3" /> : <ChevronDown className="ml-1 h-3 w-3" />}
            </Button>
          )}
          {showManualRevoke && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[10px]" onClick={() => { setConsentState("revoked"); setConsentOpen((v) => !v); }} aria-expanded={consentOpen}>
              {consentOpen ? "Close opt-out form" : "Record opt-out"} {consentOpen ? <ChevronUp className="ml-1 h-3 w-3" /> : <ChevronDown className="ml-1 h-3 w-3" />}
            </Button>
          )}
        </div>
        {selectedContact && selectedConsentStatus === "consent_verified" && (
          <p className={`mt-1.5 text-[10px] ${muted}`} data-sms-consent-provenance>
            {consentSourceLabel(selectedContact.consentSource, selectedContact.consentOrigin)}
            {selectedContact.verifiedByRepresentative ? ` (${selectedContact.verifiedByRepresentative})` : ""}
            {selectedContact.disclosureVersion ? ` · ${selectedContact.disclosureVersion}` : ""}
            {selectedContact.consentedAt ? ` · ${dateTime(selectedContact.consentedAt)}` : ""}
          </p>
        )}
        {readiness && <details className="sms-readiness mt-2 text-[10px] text-[var(--ff-backoffice-muted)]" aria-label="Runtime readiness configuration">
          <summary className="cursor-pointer">Connection &amp; availability details</summary>
          <div className="mt-1 grid gap-1">
          <span>Connection: {readinessLabel(readiness.connection)}</span>
          <span>Sender: {readinessLabel(readiness.sender)}</span>
          <span>Approval: {readinessLabel(readiness.approval)}</span>
          <span>Webhook configuration: {typeof readiness.webhooksEnabled === "boolean" ? readiness.webhooksEnabled ? "Enabled" : "Disabled" : "Unknown / unverified"}</span>
          {Array.isArray(readiness.blockers) && readiness.blockers.length > 0 && (
            <span>Remaining blocker{readiness.blockers.length === 1 ? "" : "s"}: {readiness.blockers.join(" ")}</span>
          )}
          <span>Configuration is not a live provider check. No connectivity or campaign approval is implied.</span>
          </div>
        </details>}
      </DialogHeader>

      {contextualWarning && <div className="mx-4 mt-3 shrink-0 border border-[var(--ff-backoffice-warning)] bg-[color-mix(in_srgb,var(--ff-backoffice-warning)_10%,var(--ff-backoffice-panel))] px-3 py-2 text-[11px] leading-relaxed text-[var(--ff-backoffice-warning)]" role="status">{contextualWarning}</div>}
      {(historyError || mutationError) && <div className={`${errorClass} mx-4 mt-2 shrink-0`} role="alert">
        <p>{historyError || mutationError}</p>{historyError && <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Retry loading history</Button>}
      </div>}
      {sentMessage && <div role="status" className="mx-4 mt-2 shrink-0 border border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)] px-3 py-2 text-xs">{sentMessage}</div>}

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-2 pt-3 sm:px-5" aria-label="SMS message history">
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
          <div><h3 className="text-xs font-semibold">Conversation history</h3><p className={`text-[10px] ${muted}`}>{data?.total ?? 0} recorded messages · all profile contacts</p></div>
          <Button variant="outline" size="sm" className="h-8" disabled={isFetching} onClick={() => { if (page === 1) void refetch(); else setPage(1); }}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />Refresh
          </Button>
        </div>
        <div ref={scrollRef} data-sms-history onScroll={event => { const el = event.currentTarget; followLatest.current = el.scrollHeight - el.clientHeight - el.scrollTop < 72; }} className="sms-history min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain border-y border-[var(--ff-backoffice-line)] py-2" aria-live="polite">
          {lastLoadedPage < pageCount && <div className="flex justify-center pb-1">
            <Button variant="outline" size="sm" className="h-8" disabled={isFetching} onClick={loadOlder}>Load older messages</Button>
          </div>}
          {isLoading && !historyItems.length ? <div className="space-y-2 p-1" aria-label="Loading SMS history">{[1, 2, 3].map((n) => <div key={n} className="h-14 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" />)}</div>
            : historyItems.length ? historyItems.map((item) => {
              const incoming = directionIn(item.direction);
              const failed = ["failed", "undelivered", "rejected"].includes(item.status.toLowerCase());
              const staffLabel = item.actor_id ? `Staff / Staff ID ${item.actor_id}` : "Staff";
              return <article key={item.id} data-direction={incoming ? "inbound" : "outbound"} data-status={item.status} className={`sms-bubble-row flex ${incoming ? "justify-start" : "justify-end"}`}>
                <div data-direction={incoming ? "inbound" : "outbound"} data-status={item.status} className={`sms-bubble ${incoming ? "sms-bubble-in" : "sms-bubble-out"} ${failed ? "sms-bubble-failed" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <span className="text-[10px] font-semibold">{incoming ? item.contact_name || item.phone || "Contact" : staffLabel}</span>
                    <time className={`text-[9px] ${muted}`}>{dateTime(item.created_at)}</time>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed">{item.body}</p>
                  <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[9px]">
                    {!incoming && <span className={`mr-auto min-w-0 truncate ${muted}`} title={item.phone}>To {item.contact_name || item.phone}</span>}
                    <span className={`sms-status ${statusTone(item.status)}`}>{failed && <AlertCircle className="h-3 w-3" />}{item.status}</span>
                  </div>
                </div>
              </article>;
            }) : <div className="flex h-full min-h-28 flex-col items-center justify-center text-center">
              <MessageSquare className="mb-2 h-5 w-5 text-[var(--ff-backoffice-muted)]" /><p className="text-xs font-semibold">No SMS history yet</p>
              <p className={`mt-1 text-[10px] ${muted}`}>Recorded messages for this profile appear here.</p>
            </div>}
          {prepared && <section className="sms-final-review my-2 rounded-lg border border-[var(--ff-backoffice-cyan)] bg-[var(--ff-backoffice-cyan-soft)] p-3" aria-label="Final SMS review">
            <div className="flex items-center gap-2 text-xs font-bold"><AlertCircle className="h-4 w-4 text-[var(--ff-backoffice-cyan)]" />Final review</div>
            <p className={`mt-1 text-[10px] ${muted}`}>Confirm the exact recipient and message text.</p>
            <dl className="mt-2 grid gap-x-2 gap-y-1 text-[10px] sm:grid-cols-[70px_minmax(0,1fr)]">
              <dt className={muted}>Recipient</dt><dd className="break-words font-semibold">{prepared.recipient.name} · {prepared.recipient.phone}</dd>
              <dt className={muted}>Message</dt><dd className="whitespace-pre-wrap break-words">{prepared.body}</dd>
              <dt className={muted}>Estimate</dt><dd>{prepared.segments.encoding} · {prepared.segments.units} units · {prepared.segments.segments} segment{prepared.segments.segments === 1 ? "" : "s"}</dd>
              <dt className={muted}>Expires</dt><dd>{dateTime(prepared.expiresAt)}</dd>
            </dl>
          </section>}
        </div>
      </section>

      <section data-sms-composer className="sms-composer shrink-0 border-t border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-4 py-3 sm:px-5" aria-label="SMS message composer">
        {templateId === "funding_completed" && <div className="mb-2 flex items-center gap-2">
          <Label htmlFor="sms-completed-payout" className="text-[10px]">Completed payout</Label>
          <Select value={payoutId} onValueChange={setPayoutId} disabled={disabledDraft}>
            <SelectTrigger id="sms-completed-payout" className="h-8 flex-1 text-xs"><SelectValue placeholder="Select a completed payout" /></SelectTrigger>
            <SelectContent>{completedPayouts.map((payout) => <SelectItem key={payout.id} value={String(payout.id)}>{payout.invoiceNumber} · payout {payout.id}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        <Label htmlFor="sms-body" className="sr-only">Message body</Label>
        <Textarea id="sms-body" className="sms-body-field min-h-[68px] max-h-32 resize-y text-xs" value={body} maxLength={1200} rows={2}
          onChange={(event) => editBody(event.target.value)} disabled={disabledDraft || !!prepared} placeholder="Write a concise message. Confirm consent before preparing." aria-describedby="sms-segment-help" />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Label htmlFor="sms-template" className="sr-only">Message template</Label>
            <Select value={templateId} onValueChange={chooseTemplate} disabled={disabledDraft || !!prepared}>
              <SelectTrigger id="sms-template" className="h-8 min-w-[145px] max-w-[220px] text-[10px]"><SelectValue /></SelectTrigger>
              <SelectContent>{templates.map((template) => <SelectItem key={template.id} value={template.id} disabled={template.disabled}>{template.name}{template.disabled ? " · unavailable" : ""}</SelectItem>)}</SelectContent>
            </Select>
            <p id="sms-segment-help" className={`truncate text-[9px] ${muted}`} title={`${body.length}/1200 characters · ${draftSegments.segments} SMS segments · ${draftSegments.encoding}`}>{body.length}/1200 · {draftSegments.segments} SMS</p>
          </div>
          {prepared ? <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setPrepared(null); setSendKey(""); }}>Edit message</Button>
            <Button size="sm" disabled={sendMutation.isPending || liveDisabled || selectedContact?.consent !== "granted" || selectedContact.suppressed} onClick={() => sendMutation.mutate({ context, prepared, key: sendKey, draft: draftSignature })}>
              <Send className="mr-1.5 h-3.5 w-3.5" />{sendMutation.isPending ? "Sending…" : "Confirm and send"}
            </Button>
          </div> : <Button size="sm" className="shrink-0" disabled={!mayPrepare || prepareMutation.isPending || isLoading} onClick={() => prepareMutation.mutate(draftSignature)}>
            <Send className="mr-1.5 h-3.5 w-3.5" />{prepareMutation.isPending ? "Preparing…" : "Send Message"}
          </Button>}
        </div>
      </section>

      {(consentOpen || reviewOpen) && <div className="max-h-[34dvh] shrink-0 space-y-3 overflow-y-auto border-t border-[var(--ff-backoffice-line)] px-4 py-3 sm:px-5">
        {consentOpen && canManageConsent && (showManualConsent || showManualRevoke) && <section className={`${panel} space-y-2 p-3`} aria-label="Consent evidence form">
          <div>
            <h3 className="text-xs font-semibold">{consentState === "granted" ? "Record external consent evidence" : "Record SMS opt-out / revocation"}</h3>
            <p className={`mt-1 text-[10px] ${muted}`}>
              {consentState === "granted"
                ? "Use only for contacts who explicitly consented through another documented channel (such as a signed form or recorded call). Portal opt-in syncs automatically."
                : "Recording an opt-out immediately suppresses outbound SMS to this phone number."}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="sms-consent-source">Source of {consentState === "granted" ? "consent" : "opt-out"}</Label><Input id="sms-consent-source" value={consentSource} onChange={(e) => setConsentSource(e.target.value)} placeholder={consentState === "granted" ? "Signed form or recorded call" : "Customer request or phone call"} /></div>
            <div className="space-y-1"><Label htmlFor="sms-disclosure-version">Disclosure version</Label><Input id="sms-disclosure-version" value={disclosureVersion} onChange={(e) => setDisclosureVersion(e.target.value)} placeholder="Version or date shown" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="sms-consent-evidence">Evidence details</Label><Textarea id="sms-consent-evidence" value={consentEvidence} onChange={(e) => setConsentEvidence(e.target.value)} rows={2} placeholder="What the contact explicitly agreed to or requested." /></div>
          <label className="flex items-start gap-2 text-[10px]"><input type="checkbox" checked={affirmed} onChange={(e) => setAffirmed(e.target.checked)} className="mt-0.5 accent-[var(--ff-backoffice-cyan)]" />I confirm this evidence reflects explicit {consentState === "granted" ? "SMS consent" : "opt-out / revocation"}.</label>
          <Button size="sm" disabled={!contactKey || !consentSource.trim() || !consentEvidence.trim() || !disclosureVersion.trim() || !affirmed || consentMutation.isPending} onClick={() => consentMutation.mutate({ context, contactKey, state: consentState, source: consentSource.trim(), evidence: consentEvidence.trim(), disclosureVersion: disclosureVersion.trim() })}>{consentMutation.isPending ? "Saving…" : consentState === "granted" ? "Save consent evidence" : "Save opt-out"}</Button>
        </section>}
        {reviewOpen && canManageConsent && <section className="space-y-2" aria-label="Restricted inbound SMS review">
          <div><h3 className="text-xs font-semibold">Inbound review</h3><p className={`text-[10px] ${muted}`}>Restricted to managers and administrators. Association does not create or change consent.</p></div>
          {reviewQuery.isLoading ? <div className="h-12 animate-pulse bg-[var(--ff-backoffice-panel-raised)]" /> : reviewQuery.error
            ? <div role="alert" className={errorClass}>{errorMessage(reviewQuery.error)} <Button variant="outline" size="sm" onClick={() => void reviewQuery.refetch()}>Retry</Button></div>
            : <div className="space-y-2">
              {(reviewQuery.data?.items.length ?? 0) === 0 ? <p className={`${panel} p-3 text-xs ${muted}`}>No unassociated inbound messages are available.</p> : reviewQuery.data?.items.map((item) => <article key={item.id} className={`${panel} space-y-2 p-3`}>
                <div className="flex justify-between gap-2 text-[10px]"><span>{item.phone || item.from || "Unknown sender"}</span><time className={muted}>{dateTime(item.received_at || item.created_at || "")}</time></div>
                <p className="whitespace-pre-wrap break-words text-xs">{item.body}</p>
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="space-y-1"><Label htmlFor={`review-contact-${item.id}`}>Associate to contact</Label><Select value={reviewContact} onValueChange={setReviewContact}><SelectTrigger id={`review-contact-${item.id}`}><SelectValue placeholder="Select contact" /></SelectTrigger><SelectContent>{contacts.map((contact) => <SelectItem key={contact.key} value={contact.key}>{contact.name} · {contact.phone}</SelectItem>)}</SelectContent></Select></div>
                  <div className="space-y-1"><Label htmlFor={`review-note-${item.id}`}>Review note</Label><Input id={`review-note-${item.id}`} value={reviewNote} maxLength={500} onChange={(e) => setReviewNote(e.target.value)} placeholder="At least 10 characters" /></div>
                  <Button className="self-end" disabled={!reviewContact || reviewNote.trim().length < 10 || associateMutation.isPending} onClick={() => associateMutation.mutate({ id: item.id, context })}>Associate</Button>
                </div>
              </article>)}
              <div className="flex items-center justify-between text-[10px]"><span className={muted}>Page {reviewPage} of {reviewPages}</span>
                <div className="flex gap-2"><Button variant="outline" size="sm" disabled={reviewPage <= 1} onClick={() => setReviewPage((v) => Math.max(1, v - 1))}>Previous</Button><Button variant="outline" size="sm" disabled={reviewPage >= reviewPages} onClick={() => setReviewPage((v) => Math.min(reviewPages, v + 1))}>Next</Button></div>
              </div>
            </div>}
        </section>}
      </div>}
      <DialogFooter className="shrink-0 border-t border-[var(--ff-backoffice-line)] bg-[var(--ff-backoffice-panel-raised)] px-4 py-2 sm:px-5">
        <Button variant="outline" size="sm" onClick={() => requestClose(false)}><Check className="mr-1.5 h-3.5 w-3.5" />Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export default SmsDialog;
