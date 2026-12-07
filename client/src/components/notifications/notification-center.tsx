import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { enableUnifiedPush, disableUnifiedPush, notificationRequest } from "@/lib/unified-push";

type Inbox = { items: { id: number; title: string; body: string; destination: string; read: boolean; acknowledgedAt: string | null }[]; unread: number; total: number };
/** Loads on interaction, not navigation. No polling or startup Firebase import. */
export function NotificationCenter({ showInbox = false, accountKey }: { showInbox?: boolean; accountKey: string }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState(showInbox || new URLSearchParams(window.location.search).has("notifications"));
  const inbox = useQuery<Inbox>({
    queryKey: ["unified-notifications", accountKey, page], enabled: opened,
    queryFn: () => notificationRequest(`/inbox?page=${page}`), retry: false, staleTime: 20000,
  });
  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ["unified-notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
    };
    window.addEventListener("factorflux:notification", refresh);
    return () => { window.removeEventListener("factorflux:notification", refresh); };
  }, [queryClient]);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true); setMessage("");
    try { const result = await action(); if (typeof result === "string") setMessage(result); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Notifications unavailable."); }
    finally { setBusy(false); }
  };
  return <section aria-label="Notification preferences" className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(() => enableUnifiedPush(navigate))}>Enable device notifications</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
        await disableUnifiedPush(); return "Notifications disabled on this device.";
      })}>Disable on this device</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpened(value => !value)}>Account inbox</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
        await notificationRequest("/preferences", { method: "POST", body: JSON.stringify({ pushEnabled: false }) });
        return "Push notifications paused on all devices. Your account inbox remains available.";
      })}>Pause account push</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => {
        await notificationRequest("/preferences", { method: "POST", body: JSON.stringify({ pushEnabled: true }) });
        return "Account push preference enabled. Enable each device separately.";
      })}>Resume account push</Button>
    </div>
    {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {opened && <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">{inbox.data?.unread ?? 0} unread</strong>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(async () => {
          await notificationRequest("/read-all", { method: "POST" }); await inbox.refetch();
        })}>Mark all read</Button>
        <Button size="sm" variant="ghost" onClick={() => void inbox.refetch()}>Refresh</Button>
      </div>
      {inbox.isError && <p role="alert" className="text-sm text-muted-foreground">Notification history is temporarily unavailable. Other workflows remain available.</p>}
      {inbox.data?.items.map(item => <article key={item.id} className="rounded border border-border p-3 text-sm">
        <strong>{!item.read && "• "}{item.title}</strong><p className="text-muted-foreground">{item.body}</p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => void act(async () => {
            navigate(item.destination);
            await notificationRequest(`/${item.id}/read`, { method: "POST" }); await inbox.refetch();
          })}>Open</Button>
          <Button size="sm" variant="ghost" disabled={!!item.acknowledgedAt || busy} onClick={() => void act(async () => {
            await notificationRequest(`/${item.id}/acknowledge`, { method: "POST" }); await inbox.refetch();
          })}>{item.acknowledgedAt ? "Acknowledged" : "Acknowledge"}</Button>
        </div>
      </article>)}
      {inbox.data?.total === 0 && <p className="text-sm text-muted-foreground">No notifications yet.</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
        <Button size="sm" variant="ghost" disabled={!inbox.data || page * 15 >= inbox.data.total} onClick={() => setPage(p => p + 1)}>Next</Button>
      </div>
    </div>}
  </section>;
}
