import { memo, useState, useRef, useEffect, useLayoutEffect, type KeyboardEvent, type Ref } from "react";
import { AdminPageShell, Card, Button, AlertDialogContent, useAdminToast } from "@/components/admin-neu/adapters";
import "@/components/admin-neu/admin-neu-page.css";
import { useMutation } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import Sidebar from "@/components/layout/sidebar";
import { TopNav } from "@/components/admin-neu/adapters";
import { NeuTextarea as Textarea } from "@/styles/neu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { apiRequest } from "@/lib/queryClient";
import {
  AlertCircle,
  Check,
  CircleDot,
  ChevronDown,
  ClipboardList,
  FileText,
  Landmark,
  Loader2,
  RotateCcw,
  Shield,
  Send,
  Smile,
  TrendingUp,
  Truck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { FactorFluxLogo } from "@/components/brand/factorflux-logo";
import { EarlDiamond } from "@/components/brand/earl-diamond";
import { archiveEarlMessages, earlResponseBlocks } from "@/lib/earl-response-blocks";
import { NeuBadge, NeuCard } from "@/styles/neu/components";
import "./earl-arctic.css";

type Activity = {
  tool: string;
  label: string;
  status: "completed" | "failed" | "pending";
  detail?: string;
};

type DataCard = {
  type: "carrier" | "invoice" | "broker";
  id: string;
  title: string;
  fields: Array<{ label: string; value: string }>;
  href?: string;
  badge?: { label: string; tone?: string };
};

type Confirmation = {
  id: string;
  tool: string;
  title: string;
  description: string;
  expiresAt: string;
};

interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp?: string;
  activities?: Activity[];
  cards?: DataCard[];
  confirmation?: Confirmation | null;
}

type AssistantEnvelope = {
  message: string;
  activities?: Activity[];
  cards?: DataCard[];
  confirmation?: Confirmation | null;
};

const STARTERS = [
  { title: "Portfolio intelligence", description: "Review current exposure and aging.", prompt: "Show current dashboard statistics and the aging report for invoices at least 30 days past due.", icon: TrendingUp },
  { title: "Funding readiness", description: "Inspect invoices awaiting approval.", prompt: "Show the current funding queue and summarize the statuses of invoices pending approval.", icon: Landmark },
  { title: "Risk assessment", description: "Check a named carrier or invoice.", prompt: "I want to review a specific carrier or invoice for risk. Ask me for the identifier you need, then explain only what the available record supports.", icon: Shield },
  { title: "Operational priorities", description: "Find the work currently needing attention.", prompt: "Show current dashboard statistics and the funding queue so I can review operational priorities.", icon: ClipboardList },
];

function ActivityList({ activities }: { activities: Activity[] }) {
  if (!activities.length) return null;
  return (
    <div className="mt-3 space-y-1.5 border-t border-slate-300/70 pt-3" aria-label="Earl activity">
      {activities.map((activity, index) => {
        const StatusIcon = activity.status === "failed"
          ? AlertCircle
          : activity.status === "pending"
            ? CircleDot
            : Check;
        return (
          <div key={`${activity.tool}-${index}`} className="flex items-start gap-2 text-xs text-slate-600">
            <StatusIcon className={cn(
              "mt-0.5 h-3.5 w-3.5 flex-shrink-0",
              activity.status === "failed" ? "text-red-700" : activity.status === "pending" ? "text-amber-700" : "text-emerald-700",
            )} aria-hidden="true" />
            <span>
              <span className="font-medium text-slate-700">{activity.label}</span>
              {activity.detail && <span className="text-slate-500"> — {activity.detail}</span>}
              <span className="sr-only"> ({activity.status})</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function StructuredCard({ card, cardRef }: { card: DataCard; cardRef?: Ref<HTMLDivElement> }) {
  const Icon = card.type === "carrier" ? Truck : card.type === "invoice" ? FileText : Landmark;
  return (
    <NeuCard
      ref={cardRef}
      data-type="structured-card"
      className="mt-3 scroll-mt-3 p-3"
      aria-label={`${card.type} details`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-4 w-4 flex-shrink-0 text-slate-600" aria-hidden="true" />
          <h3 className="truncate text-xs font-bold uppercase tracking-wide text-slate-700">{card.title}</h3>
        </div>
        {card.badge && (
          <NeuBadge tone={card.badge.tone === "warning" ? "warning" : card.badge.tone === "success" ? "success" : "neutral"} className="flex-shrink-0 px-1.5 py-0.5 text-[10px]">
            {card.badge.label}
          </NeuBadge>
        )}
      </div>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {card.fields.map((field) => (
          <div key={`${card.id}-${field.label}`} className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{field.label}</dt>
            <dd className="break-words text-xs text-slate-800">{field.value}</dd>
          </div>
        ))}
      </dl>
    </NeuCard>
  );
}

function MessageBubble({
  msg,
  userInitials,
  onReview,
  structuredCardRef,
  messageRef,
}: {
  msg: Message;
  userInitials: string;
  onReview: (confirmation: Confirmation) => void;
  structuredCardRef?: Ref<HTMLDivElement>;
  messageRef?: Ref<HTMLDivElement>;
}) {
  const isUser = msg.role === "user";
  return (
    <div ref={messageRef} className={cn("mb-4 flex items-end gap-2", isUser ? "flex-row-reverse" : "flex-row")}>
      <div className={cn(
        "ff-earl-avatar flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full",
        isUser ? "ff-earl-user-avatar" : "ff-earl-assistant-avatar overflow-hidden",
      )}>
        {isUser
          ? <span className="text-[10px] font-extrabold">{userInitials}</span>
          : <FactorFluxLogo showWordmark={false} markClassName="h-6 w-6" />}
      </div>
      <div className={cn(
        "ff-earl-message max-w-[75%] rounded-xl px-4 py-3 text-sm leading-relaxed",
        isUser
          ? "ff-earl-message-user whitespace-pre-wrap rounded-br-sm"
          : "ff-earl-message-assistant rounded-bl-sm",
      )}>
        {isUser ? <div className="whitespace-pre-wrap">{msg.content}</div> :
          <div className="ff-earl-prose">{earlResponseBlocks(msg.content).map((block, index) => block.type === "table" ?
            <div key={index} className="ff-earl-table-scroll" role="region" aria-label="Response financial table" tabIndex={0}>
              <table><thead><tr>{block.headers.map((heading, cell) => <th key={cell} scope="col">{heading}</th>)}</tr></thead>
                <tbody>{block.rows.map((row, item) => <tr key={item}>{row.map((value, cell) => <td key={cell}>{value}</td>)}</tr>)}</tbody>
              </table>
            </div> : <div key={index} className="whitespace-pre-wrap">{block.content}</div>)}</div>}
        {!isUser && msg.activities && <ActivityList activities={msg.activities} />}
        {!isUser && msg.cards?.map((card, index) => (
          <StructuredCard
            key={card.id || `${card.type}-${index}`}
            card={card}
            cardRef={index === 0 ? structuredCardRef : undefined}
          />
        ))}
        {!isUser && msg.confirmation && (
          <div className="mt-3 border-t border-slate-300/70 pt-3">
            <p className="text-xs font-semibold text-slate-700">{msg.confirmation.title}</p>
            <p className="mt-1 text-xs text-slate-600">{msg.confirmation.description}</p>
            <Button type="button" size="sm" className="mt-3 h-8 text-xs" onClick={() => onReview(msg.confirmation!)}>
              Review action
            </Button>
          </div>
        )}
        {msg.timestamp && (
          <div className={cn("ff-earl-timestamp mt-1.5 text-[11px]", isUser ? "text-right text-white/75" : "text-slate-500")}>
            {new Date(msg.timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </div>
        )}
      </div>
    </div>
  );
}

const WorkspaceMessageBubble = memo(MessageBubble);

function EarlWorkspace() {
  const { toast } = useAdminToast();
  const [, setLocation] = useLocation();
  const routeSearch = useSearch();
  const { permissions, user } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [visitHistory, setVisitHistory] = useState<Array<{ id: number; label: string; messages: Message[]; draft: string }>>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeConversation, setActiveConversation] = useState(0);
  const historySequence = useRef(0);
  const identityRef = useRef<string | number | undefined>(user?.id);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const messageThreadRef = useRef<HTMLDivElement>(null);
  const latestStructuredCardRef = useRef<HTMLDivElement>(null);
  const latestAssistantMessageRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (identityRef.current === user?.id) return;
    identityRef.current = user?.id;
    setMessages([]);
    setInput("");
    setVisitHistory([]);
    setActiveConversation(0);
    setConfirmation(null);
    historySequence.current = 0;
  }, [user?.id]);

  useEffect(() => {
    const draft = new URLSearchParams(routeSearch).get("draft");
    if (draft) setInput(draft);
  }, [routeSearch]);

  useEffect(() => {
    if (permissions.length > 0 && !permissions.includes("earl")) {
      toast({ title: "Access denied", description: "You don't have permission to use Earl.", variant: "destructive" });
      setLocation("/");
    }
  }, [permissions, setLocation, toast]);

  useLayoutEffect(() => {
    const thread = messageThreadRef.current;
    if (!thread) return;
    const scrollTargetToTop = (target: HTMLElement) => {
      const threadRect = thread.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      thread.scrollTo({
        top: thread.scrollTop + targetRect.top - threadRect.top,
        behavior: "smooth",
      });
    };
    const latestMessage = messages[messages.length - 1];
    const latestStructuredCard = latestStructuredCardRef.current;
    if (latestMessage?.role === "assistant" && latestMessage.cards?.length && latestStructuredCard) {
      scrollTargetToTop(latestStructuredCard);
      return;
    }
    const latestAssistantMessage = latestAssistantMessageRef.current;
    if (
      latestMessage?.role === "assistant"
      && latestAssistantMessage
      && latestAssistantMessage.offsetHeight > thread.clientHeight
    ) {
      scrollTargetToTop(latestAssistantMessage);
      return;
    }
    thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const appendEnvelope = (data: AssistantEnvelope) => {
    setMessages((prev) => [...prev, {
      role: "assistant",
      content: data.message,
      activities: data.activities,
      cards: data.cards,
      confirmation: data.confirmation ?? null,
      timestamp: new Date().toISOString(),
    }]);
  };

  const chatMutation = useMutation({
    mutationFn: async (msgs: Message[]) => {
      const res = await apiRequest("POST", "/api/ai/chat", {
        messages: msgs.map(({ role, content }) => ({ role, content })),
      });
      return res.json() as Promise<AssistantEnvelope>;
    },
    onSuccess: appendEnvelope,
    onError: (e: unknown) => {
      let msg = "Failed to get a response";
      try {
        const raw = e instanceof Error ? e.message : "";
        const parsed = JSON.parse(raw.replace(/^\d+:\s*/, ""));
        if (parsed?.message) msg = parsed.message;
      } catch { /* retain the concise fallback */ }
      toast({ title: msg, variant: "destructive" });
    },
  });

  const confirmMutation = useMutation({
    mutationFn: async (actionId: string) => {
      const res = await apiRequest("POST", `/api/ai/actions/${encodeURIComponent(actionId)}/confirm`);
      return res.json() as Promise<AssistantEnvelope>;
    },
    onSuccess: (data, actionId) => {
      setConfirmation(null);
      setMessages((prev) => prev.map((message) => (
        message.confirmation?.id === actionId ? { ...message, confirmation: null } : message
      )));
      appendEnvelope(data);
    },
    onError: () => toast({ title: "Action could not be completed", description: "Try again if the action is still available.", variant: "destructive" }),
  });

  function send(text?: string) {
    const content = (text ?? input).trim();
    if (!content || chatMutation.isPending || confirmMutation.isPending) return;
    if (!activeConversation) setActiveConversation(++historySequence.current);
    const updated: Message[] = [...messages, { role: "user", content, timestamp: new Date().toISOString() }];
    setMessages(updated);
    setInput("");
    chatMutation.mutate(updated);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      send();
    }
  }

  function reset() {
    if (chatMutation.isPending || confirmMutation.isPending) return;
    const currentId = activeConversation || ++historySequence.current;
    if (messages.length || input.trim()) setVisitHistory((current) => [
      ...current.filter((item) => item.id !== currentId),
      { id: currentId, label: messages.find((item) => item.role === "user")?.content.slice(0, 42) || "Draft conversation", messages: archiveEarlMessages(messages), draft: input },
    ]);
    setMessages([]);
    setInput("");
    setActiveConversation(0);
  }

  function openVisitConversation(id: number) {
    if (isBusy || id === activeConversation) return;
    const currentId = activeConversation || ((messages.length || input.trim()) ? ++historySequence.current : 0);
    setVisitHistory((current) => {
      const next = current.filter((item) => item.id !== currentId);
      if (currentId && (messages.length || input.trim())) next.push({
        id: currentId,
        label: messages.find((item) => item.role === "user")?.content.slice(0, 42) || "Draft conversation",
        messages: archiveEarlMessages(messages),
        draft: input,
      });
      return next;
    });
    const target = visitHistory.find((item) => item.id === id);
    if (!target) return;
    setMessages(target.messages.map((item) => ({ ...item, confirmation: null })));
    setInput(target.draft);
    setActiveConversation(id);
    setConfirmation(null);
  }

  const isEmpty = messages.length === 0;
  const isBusy = chatMutation.isPending || confirmMutation.isPending;
  const userInitials = `${user?.firstName?.[0] ?? ""}${user?.lastName?.[0] ?? ""}`.toUpperCase() || "U";

  return (
    <div id="ff-arctic-intelligence" className="ff-earl-page ff-arctic-intelligence flex h-full min-h-0 overflow-hidden">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopNav title="Earl" />
        <AdminPageShell className="flex min-h-0 flex-1 overflow-hidden !p-0">
        <Card className="ff-earl-chat m-3 flex min-h-0 flex-1 flex-col overflow-hidden md:m-5">
          <div className="ff-earl-header flex flex-shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="ff-earl-assistant-avatar flex h-10 w-10 items-center justify-center rounded-full">
                <FactorFluxLogo showWordmark={false} markClassName="h-7 w-7" />
              </div>
              <div>
                <h1 className="text-lg font-bold tracking-tight">Arctic Intelligence</h1>
                <p className="text-xs text-muted-foreground">Earl · Claude-powered operations assistant</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setHistoryOpen((open) => !open)} aria-label="Conversation history for this visit" aria-expanded={historyOpen} className="ff-earl-history-toggle gap-1.5">
                <span className="ff-earl-history-label">Visit history</span><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", historyOpen && "rotate-180")} />
              </Button>
              <Button variant="outline" size="sm" onClick={reset} disabled={isBusy} className="gap-2">
                <RotateCcw className="h-4 w-4" /> New conversation
              </Button>
            </div>
          </div>

          <div className="ff-earl-workspace relative flex min-h-0 flex-1">
          {historyOpen && <aside className="ff-earl-history px-4 py-4" aria-label="Conversation history for this visit">
            <div className="flex items-center justify-between gap-2">
              <div><p className="text-[10px] font-bold uppercase tracking-[.16em]">This visit only</p><p className="text-[11px]">Conversation history stays in memory and clears when you leave or change account.</p></div>
              {visitHistory.length > 0 && <span className="ff-earl-history-count">{visitHistory.length}</span>}
            </div>
            {visitHistory.length === 0 && <p className="mt-5 text-xs">Previous conversations appear here when you start a new one.</p>}
            {visitHistory.length > 0 && <div className="mt-4 flex flex-col gap-2">
              {visitHistory.map((item) => <button key={item.id} type="button" onClick={() => openVisitConversation(item.id)} disabled={isBusy || item.id === activeConversation} className={cn("ff-earl-history-item", item.id === activeConversation && "is-active")}>{item.label}</button>)}
            </div>}
          </aside>}
          <div ref={messageThreadRef} className="min-h-0 flex-1 overscroll-contain overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
            {isEmpty ? (
              <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center gap-6 text-center">
                <div className="flex flex-col items-center gap-3">
                  <div className="ff-earl-identity flex h-20 w-20 items-center justify-center">
                    <EarlDiamond className="h-16 w-16" />
                  </div>
                  <div>
                    <p className="ff-earl-kicker">FactorFlux intelligence</p>
                    <h2 className="text-xl font-semibold">Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, {user?.firstName || "there"}.</h2>
                    <p className="mt-1 text-sm text-muted-foreground">What would you like to accomplish today?</p>
                  </div>
                </div>
                <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                  {STARTERS.map(({ title, description, prompt, icon: Icon }) => (
                    <Button key={title} onClick={() => send(prompt)} disabled={isBusy} className="ff-earl-starter w-full justify-start gap-3 px-4 py-4 text-left">
                      <Icon className="h-5 w-5 shrink-0" /><span><strong className="block text-sm font-semibold">{title}</strong><span className="mt-1 block text-xs font-normal opacity-75">{description}</span></span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-2xl">
                {messages.map((msg, i) => (
                  <WorkspaceMessageBubble
                    key={i}
                    msg={msg}
                    userInitials={userInitials}
                    onReview={setConfirmation}
                    structuredCardRef={i === messages.length - 1 ? latestStructuredCardRef : undefined}
                    messageRef={i === messages.length - 1 && msg.role === "assistant" ? latestAssistantMessageRef : undefined}
                  />
                ))}
                {chatMutation.isPending && (
                  <div className="mb-4 flex items-end gap-2">
                    <div className="ff-earl-avatar ff-earl-assistant-avatar flex h-8 w-8 flex-shrink-0 items-center justify-center overflow-hidden rounded-full">
                      <FactorFluxLogo showWordmark={false} markClassName="h-6 w-6" />
                    </div>
                    <div className="ff-earl-message ff-earl-message-assistant rounded-xl rounded-bl-sm px-4 py-3">
                      <div role="status" className="text-xs">Processing your request</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          </div>
          <div className="flex-shrink-0 border-t border-border px-4 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4">
            <div className="mx-auto flex max-w-2xl items-end gap-2">
              <Textarea ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} aria-label="Message Earl" placeholder="Ask Earl about your operations…" className="ff-earl-input min-h-[52px] max-h-[160px] resize-none text-sm" rows={2} disabled={isBusy} />
              <div className="relative">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Choose emoji"
                  className="ff-earl-icon-button h-11 w-11"
                  onClick={() => setEmojiOpen((open) => !open)}
                  disabled={isBusy}
                >
                  <Smile className="h-4 w-4" />
                </Button>
                {emojiOpen && (
                  <div className="ff-earl-emoji-picker absolute bottom-[calc(100%+8px)] right-0 z-20 grid grid-cols-5 gap-1 p-2">
                    {["👍", "✅", "🙂", "🎉", "🚚", "💵", "📄", "⚠️", "🙏", "👋"].map((emoji) => (
                      <Button
                        key={emoji}
                        type="button"
                        aria-label={`Insert ${emoji}`}
                        className="ff-earl-emoji-option !min-h-9 !w-9 !rounded-full !p-0"
                        onClick={() => {
                          setInput((value) => value + emoji);
                          setEmojiOpen(false);
                          textareaRef.current?.focus();
                        }}
                      >
                        {emoji}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <Button variant="accent" onClick={() => send()} disabled={!input.trim() || isBusy} size="icon" className="h-11 w-11 flex-shrink-0" aria-label="Send message">
                <Send className="h-4 w-4" />
              </Button>
            </div>
            <p className="mx-auto mt-2 max-w-2xl text-center text-[11px] text-muted-foreground">AI responses are guidance. Verify critical information before acting.</p>
          </div>
        </Card>
        </AdminPageShell>
      </div>

      <AlertDialog open={Boolean(confirmation)} onOpenChange={(open) => !open && !confirmMutation.isPending && setConfirmation(null)}>
        <AlertDialogContent id="ff-earl-confirmation" className="ff-earl-confirmation">
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.title ?? "Confirm action"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation?.description}
              {confirmation?.expiresAt && <span className="mt-2 block text-xs">This confirmation expires {new Date(confirmation.expiresAt).toLocaleString()}.</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmMutation.isPending || !confirmation}
              onClick={(event) => {
                event.preventDefault();
                if (confirmation && !confirmMutation.isPending) confirmMutation.mutate(confirmation.id);
              }}
            >
              {confirmMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function AIAssistant() {
  const { user } = useAuth();
  return <EarlWorkspace key={user?.id ?? "signed-out"} />;
}