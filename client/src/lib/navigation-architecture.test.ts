import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");

test("route loading cannot own or replace session chrome", () => {
  const loading = read("client/src/components/layout/route-loading.tsx");
  assert.doesNotMatch(loading, /AppShell|Sidebar|TopNav|StartupSplash/);
  const host = read("client/src/components/layout/sidebar-host.tsx");
  assert.doesNotMatch(host, /slots\s*>\s*0/);
  assert.match(host, /enabled && Header && header/);
  const app = read("client/src/App.tsx");
  assert.doesNotMatch(app, /Suspense fallback={<StartupSplash\s*\/>}><Router/);
  assert.match(app, /className="ff-neu-root ff-financial-dashboard-shell ff-institutional-root/);
});

test("navigation announcement does not replace or make the source page inert", () => {
  const pending = read("client/src/components/loading/NavigationPending.tsx").replace(/\/\/[^\n]*/g, "");
  assert.doesNotMatch(pending, /createPortal|ResizeObserver|PageSkeleton|\.inert|setTimeout/);
  assert.match(pending, /role="status"/);
});

test("API caches are cleared on sign-out and successful identity establishment", () => {
  const auth = read("client/src/hooks/useAuth.tsx");
  assert.match(auth, /const clearSession[\s\S]*?queryClient\.clear\(\)/);
  const login = auth.slice(auth.indexOf("const login ="), auth.indexOf("const logout ="));
  assert.ok(login.indexOf("queryClient.clear()") < login.indexOf("flushSync("));
});

test("the chat workspace owns the channel timer and updates sidebar data", () => {
  const sidebar = read("client/src/components/layout/sidebar.tsx");
  assert.match(sidebar, /queryKey: \["\/api\/chat\/channels"\],[\s\S]*?refetchInterval: false/);
  assert.match(read("client/src/pages/chat.tsx"), /queryClient\.setQueryData\(\["\/api\/chat\/channels"\], result\)/);
});

test("shared financial series paint available data without mount-time draw delays", () => {
  for (const path of ["client/src/components/dashboard/FinancialCharts.tsx", "client/src/components/PageInsightsCharts.tsx"]) {
    const source = read(path);
    const seriesCount = (source.match(/<(?:Area|Bar|Pie)\s/g) ?? []).length;
    assert.ok(seriesCount > 0);
    assert.equal((source.match(/isAnimationActive=\{false\}/g) ?? []).length, seriesCount, path);
  }
});
