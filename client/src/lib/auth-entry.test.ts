import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { QueryClient } from "@tanstack/react-query";
import { createStaffEntryGate } from "./staff-entry-readiness";
import { dashboardEntryQuery, prefetchDashboardEntry } from "./dashboard-entry";

test("entry deferral is session-local and stale cleanup cannot unlock a newer login", () => {
  const gate = createStaffEntryGate();
  assert.equal(gate.read(), true);
  const first = gate.begin();
  assert.equal(gate.read(), false);
  const second = gate.begin();
  gate.finish(first);
  assert.equal(gate.read(), false);
  gate.finish(second);
  assert.equal(gate.read(), true);
});

test("entry cancellation releases subscribers and logout invalidates old tokens", () => {
  const gate = createStaffEntryGate();
  let updates = 0;
  const unsubscribe = gate.subscribe(() => ++updates);
  const token = gate.begin();
  gate.reset();
  gate.finish(token);
  assert.equal(gate.read(), true);
  assert.equal(updates, 2);
  unsubscribe();
  gate.begin();
  assert.equal(updates, 2);
});

test("authorized prefetch and the mounted dashboard share one request per section", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  const viewer = { id: "entry-fixture", role: "admin" };
  const client = new QueryClient();
  globalThis.fetch = (async (url, options) => {
    calls.push(String(url));
    assert.equal(options?.credentials, "include");
    assert(options?.signal);
    return Response.json({ viewer });
  }) as typeof fetch;
  try {
    prefetchDashboardEntry(client, viewer, []);
    await Promise.all([
      client.fetchQuery(dashboardEntryQuery("followups", viewer)),
      client.fetchQuery(dashboardEntryQuery("financial", viewer)),
    ]);
    assert.deepEqual(calls.sort(), ["/api/agent-dashboard/financial", "/api/agent-dashboard/followups"]);
    assert(client.getQueryData(["/api/agent-dashboard/financial", viewer.id, viewer.role]));
    assert.equal(client.getQueryData(["/api/agent-dashboard/financial", "another-user", viewer.role]), undefined);
  } finally { client.clear(); globalThis.fetch = original; }
});

test("entry prefetch rejects a response for a different identity", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ viewer: { id: "other", role: "admin" } })) as typeof fetch;
  try {
    await assert.rejects(dashboardEntryQuery("financial", { id: "entry-fixture", role: "admin" })
      .queryFn({ signal: new AbortController().signal }), /signed-in account/);
  } finally { globalThis.fetch = original; }
});

test("login locks survive handoff, caches clear before prefetch, and verified access commits before navigation", () => {
  const login = readFileSync("client/src/pages/login.tsx", "utf8");
  const auth = readFileSync("client/src/hooks/useAuth.tsx", "utf8");
  const attempt = auth.slice(auth.indexOf("const login ="), auth.indexOf("const logout ="));
  assert.match(login, /if \(authenticationBusy\.current\) return/);
  assert.doesNotMatch(login, /authenticationBusy\.current = isLoading/);
  assert.match(login, /mounted\.current && !handingOff/);
  assert.match(attempt, /if \(loginPending\.current\) return false/);
  assert(attempt.indexOf("queryClient.clear()") < attempt.indexOf("prefetchDashboardEntry("));
  assert(attempt.indexOf("permissionsFromSession(result)") < attempt.indexOf("flushSync("));
  assert.match(auth, /window\.location\.pathname !== "\/login"/);
  assert.match(auth, /generation !== sessionGeneration\.current/);
  assert.match(auth, /const clearSession[\s\S]*?setIsLoading\(false\)/);
});

test("live summary placeholders reserve space before amounts arrive", () => {
  const summary = readFileSync("client/src/components/dashboard/FinancialOverview.tsx", "utf8");
  assert.match(summary, /inline-block min-w-\[3ch\] tabular-nums/);
  assert.match(summary, /inline-block min-w-\[12ch\] tabular-nums/);
});
