// Browser-only fictional data for production-frontend rendering checks.
// Every /api request is intercepted; this never calls the application backend.
export function communicationsFixture() {
  const fallback = window.fetch.bind(window);
  const user = { id: "carrier-theme-fixture-admin", role: "admin", status: "active",
    firstName: "Fictional", lastName: "Reviewer", username: "fixture-reviewer" };
  const peer = { id: "communications-fixture-peer", name: "Test Colleague", firstName: "Test", lastName: "Colleague",
    username: "fixture-colleague", role: "agent", status: "active", profileImageUrl: null };
  const permissions = ["earl", "chat", "clients", "carriers", "invoices", "factoring", "reports", "documents", "tasks"];
  const channels = [
    { id: 701, name: "general", type: "public", unreadCount: 0, members: [{ ...user, name: "Fictional Reviewer" }, peer] },
    { id: 702, name: "operations", type: "public", unreadCount: 2, members: [peer] },
    { id: 703, name: "fixture-direct", type: "direct", directName: peer.name, directProfileImageUrl: null, unreadCount: 1, members: [peer] },
  ];
  const messages = Array.from({ length: 48 }, (_, i) => ({
    id: 801 + i, channelId: 701, senderId: i % 4 === 0 ? user.id : peer.id,
    senderName: i % 4 === 0 ? "Fictional Reviewer" : peer.name, senderProfileImageUrl: null,
    body: `Fictional operations update ${i + 1}. Verification data only — no customer information.`,
    createdAt: new Date(Date.now() - (48 - i) * 60000).toISOString(), parentMessageId: null, mentions: [],
    replyCount: i === 46 ? 1 : 0,
    latestReply: i === 46 ? { id: 900, senderId: peer.id, senderName: peer.name,
      body: "Fictional inline reply", createdAt: new Date().toISOString() } : null,
  }));
  window.__communicationsRequests = [];
  window.__communicationsWrites = [];
  window.__fixtureUser = user;
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    if (!url.pathname.startsWith("/api/")) return fallback(input, init);
    const method = init.method || (typeof input === "object" && input.method) || "GET";
    const pathname = url.pathname;
    window.__communicationsRequests.push({ path: pathname, method });
    if (!["GET", "HEAD"].includes(method)) window.__communicationsWrites.push({ path: pathname, method });
    const json = (data, headers = {}) => new Response(JSON.stringify(data), {
      status: 200, headers: { "Content-Type": "application/json", ...headers },
    });
    if (pathname === "/api/auth/session" || pathname === "/api/auth/verify")
      return json({ user, permissions, identity: { role: "staff" } });
    if (pathname === "/api/auth/permissions") return json({ permissions });
    if (pathname === "/api/announcements") return json({ items: [], total: 0, nextOffset: null });
    if (pathname === "/api/chat/channels") return json(channels, { "X-Chat-Message-Cursor": "848" });
    if (pathname === "/api/chat/users") return json([{ ...user, name: "Fictional Reviewer" }, peer]);
    if (/^\/api\/chat\/channels\/\d+\/messages$/.test(pathname)) {
      const channelId = Number(pathname.split("/")[4]);
      if (method === "POST") {
        const body = JSON.parse(init.body || "{}");
        const message = { ...messages[0], id: 1001 + messages.length, channelId, body: body.body,
          parentMessageId: body.parentMessageId ?? null, senderId: user.id, senderName: "Fictional Reviewer",
          createdAt: new Date().toISOString(), replyCount: 0, latestReply: null };
        messages.push(message);
        const parent = messages.find(m => m.id === message.parentMessageId);
        if (parent) { parent.replyCount++; parent.latestReply = message; }
        return json(message);
      }
      const cursor = Number(url.searchParams.get("afterId") || 0);
      return json(messages.filter(m => m.channelId === channelId && m.id > cursor &&
        (url.searchParams.has("afterId") || m.parentMessageId == null)));
    }
    if (/\/threads\/\d+$/.test(pathname)) {
      const parentId = Number(pathname.split("/").pop()), cursor = Number(url.searchParams.get("afterId") || 0);
      const replies = [{ ...messages[0], id: 900, body: "Fictional inline reply", parentMessageId: 847 },
        ...messages.filter(m => m.parentMessageId === parentId)].filter(m => m.parentMessageId === parentId && m.id > cursor);
      return json({ parent: messages.find(m => m.id === parentId), replies, hasMore: false, nextCursor: replies.at(-1)?.id || cursor });
    }
    if (/\/messages\/\d+$/.test(pathname) && method === "PATCH") {
      const message = messages.find(m => m.id === Number(pathname.split("/").pop()));
      if (message) { message.body = JSON.parse(init.body || "{}").body; message.editedAt = new Date().toISOString(); }
      return json(message);
    }
    if (/\/messages\/\d+$/.test(pathname) && method === "DELETE") {
      const index = messages.findIndex(m => m.id === Number(pathname.split("/").pop()));
      if (index !== -1) messages.splice(index, 1);
      return json({ ok: true });
    }
    if (/\/read$/.test(pathname)) return json({ ok: true });
    if (pathname === "/api/ai/chat") {
      const request = JSON.parse(init.body || "{}"), prompt = request.messages?.at(-1)?.content || "";
      await new Promise(resolve => setTimeout(resolve, 180));
      if (/hold.*fixture/i.test(prompt)) return json({
        message: "Fictional hold request prepared. Staff confirmation is required.",
        activities: [{ tool: "hold_invoice", label: "Hold invoice", status: "pending" }],
        cards: [], confirmation: { id: "fixture-confirmation-1", tool: "hold_invoice",
          title: "Confirm fictional hold", description: "Verification only; this cannot affect a real invoice.",
          expiresAt: new Date(Date.now() + 60000).toISOString() },
      });
      const table = Array.from({ length: 20 }, (_, i) => `| Fixture ${i + 1} | $${(i + 1) * 100}.00 | Verification only |`).join("\n");
      return json({ message: `Fictional verification response — no real financial data.\n\n| Record | Amount | Status |\n| --- | ---: | --- |\n${table}`,
        activities: [{ tool: "get_dashboard_stats", label: "Dashboard records", status: "completed", detail: "Fictional browser fixture" }],
        cards: [{ type: "invoice", id: "fixture-invoice", title: "Fictional invoice",
          fields: [{ label: "Amount", value: "$100.00 (fixture)" }], href: "/invoices" }], confirmation: null });
    }
    if (pathname === "/api/ai/actions/fixture-confirmation-1/confirm") {
      window.__fixtureConfirmedActions = (window.__fixtureConfirmedActions || 0) + 1;
      return json({ message: "Fictional action confirmed.", cards: [], confirmation: null,
        activities: [{ tool: "hold_invoice", label: "Hold invoice", status: "completed" }] });
    }
    return fallback(input, init);
  };
}
