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
      if (selector.includes(".ff-arctic-toolbar")) {
        assert.match(selector.trim(), /^:root \.ff-neu-top-nav\.ff-arctic-toolbar(?:[ :]|$)/,
          "Only the externally hosted toolbar may use the local lifecycle marker");
      } else {
        assert.match(selector.trim(), /^(?::root\s+)?(?:\.ff-financial-dashboard-shell\s*)?\.ff-arctic-dashboard(?:[ .:#>[\]]|$)/, selector);
      }
      count++;
    }
  });
  assert(count > 10, "Expected a complete local surface treatment");
  assert.doesNotMatch(css, /:has\(/);
  assert.match(page, /toolbar\.classList\.add\("ff-arctic-toolbar"\)/);
  assert.match(page, /marked\.forEach\(toolbar => toolbar\.classList\.remove\("ff-arctic-toolbar"\)\)/);
  assert.match(page, /cancelAnimationFrame\(frame\)/);
});

test("the material is lightweight and has no new animated lighting or persistent layers", () => {
  assert.match(css, /linear-gradient\(/);
  assert.match(css, /radial-gradient\(/);
  assert.match(css, /inset/);
  assert.doesNotMatch(css, /@keyframes|turbulence|url\(/i);
  sheet.walkDecls(decl => {
    if (/^animation/.test(decl.prop)) assert.match(decl.value, /^(none|0s)(?:\s*!important)?$/);
    if (/^(?:-webkit-)?backdrop-filter$/.test(decl.prop)) assert.equal(decl.value, "none");
    if (decl.prop === "will-change") assert.equal(decl.value, "auto");
  });
});

test("glass is blur-free and remains responsive without changing dashboard data", () => {
  assert.doesNotMatch(css, /blur\(/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /@media/);
  assert.match(page, /<FinancialSummary/);
  assert.match(page, /<FloatingActionGrid/);
  assert.match(page, /<ServiceTicketsWorkspace/);
  assert.match(page, /dashboardEntryQuery\("financial"/);
  assert.match(page, /dashboardEntryQuery\("followups"/);
});

test("glass surfaces do not reintroduce blurred shadows or idle floating", () => {
  sheet.walkDecls("box-shadow", decl => {
    for (const shadow of postcss.list.comma(decl.value)) {
      // All nonzero lengths in this material are edge offsets, not blur radii.
      // Resolve only the RGB paint token; never mask variable shadow lengths.
      const resolvedPaint = shadow.replace(/var\(--ff-user-accent-rgb,\s*[\d.,\s]+\)/g, "84, 211, 210");
      const lengths = resolvedPaint.replace(/rgba?\([^)]*\)/g, "").match(/-?(?:\d*\.)?\d+(?:px)?\b/g) ?? [];
      if (lengths.length >= 3) assert.equal(Number.parseFloat(lengths[2]), 0, shadow);
    }
  });
  const idle = [];
  sheet.walkRules(rule => {
    if (rule.selector.includes(".ff-action-count.has-count")) rule.walkDecls("animation", decl => idle.push(decl.value));
  });
  assert.deepEqual(idle, ["none"]);
  assert.match(css, /linear-gradient\([^;]+#102d40 !important/);
});
