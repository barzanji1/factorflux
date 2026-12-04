import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const css = readFileSync(new URL("./dashboard-arctic.css", import.meta.url), "utf8");
const page = readFileSync(new URL("./dashboard.tsx", import.meta.url), "utf8");
const sheet = postcss.parse(css);

test("Arctic Glass is opt-in on the dashboard AppShell, not the permanent shared shell", () => {
  assert.match(page, /import ["']\.\/dashboard-arctic\.css["']/);
  assert.match(page, /<AppShell[\s\S]*?className="[^"]*\bff-arctic-dashboard\b/);
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /ff-arctic-dashboard|dashboard-arctic\.css/);
});

test("every style branch is rooted in the local dashboard marker", () => {
  let count = 0;
  sheet.walkRules(rule => {
    for (const selector of postcss.list.comma(rule.selector)) {
      if (selector.includes(":has(")) {
        assert.match(selector.trim(), /^:root \.ff-institutional-root:has\(\.ff-arctic-dashboard\) \.ff-neu-top-nav(?:[ :]|$)/,
          "Only the externally hosted toolbar may use a dashboard-presence guard");
      } else {
        assert.match(selector.trim(), /^(?::root\s+)?(?:\.ff-financial-dashboard-shell\s*)?\.ff-arctic-dashboard(?:[ .:#>[\]]|$)/, selector);
      }
      count++;
    }
  });
  assert(count > 10, "Expected a complete local surface treatment");
});

test("the material is lightweight and has no new animated lighting or persistent layers", () => {
  assert.match(css, /linear-gradient\(/);
  assert.match(css, /radial-gradient\(/);
  assert.match(css, /inset/);
  assert.doesNotMatch(css, /@keyframes|will-change|turbulence|url\(/i);
  sheet.walkDecls(decl => {
    if (/^animation/.test(decl.prop)) assert.match(decl.value, /^(none|0s)(?:\s*!important)?$/);
    if (/^(?:-webkit-)?backdrop-filter$/.test(decl.prop) && !/^none\b/.test(decl.value)) {
      assert.match(decl.parent?.type === "rule" ? decl.parent.selector : "", /ff-neu-top-search|ff-neu-dashboard-intro/);
    }
  });
});

test("glass has a no-blur fallback and remains responsive without changing dashboard data", () => {
  assert.match(css, /@supports/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /@media/);
  assert.match(page, /<FinancialSummary/);
  assert.match(page, /<FloatingActionGrid/);
  assert.match(page, /<ServiceTicketsWorkspace/);
  assert.match(page, /dashboardEntryQuery\("financial"/);
  assert.match(page, /dashboardEntryQuery\("followups"/);
});
