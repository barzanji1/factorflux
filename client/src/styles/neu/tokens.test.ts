import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createRequire } from "node:module";
import { neuTokenClasses } from "./tokens";

test("native selects leave room for selected text in compact follow-up controls", () => {
  const source = readFileSync("client/src/styles/neu/components.tsx", "utf8");
  const select = source.slice(source.indexOf("export const NeuSelect ="), source.indexOf('NeuSelect.displayName ='));
  assert.match(select, /\bpy-0\b/);
  assert.doesNotMatch(select, /\bpy-2\.5\b/);
  assert.match(select, /data-ff-control="select"/);
});

test("admin account-removal surfaces use navy tokens without legacy gray fill or white glow", () => {
  const css = readFileSync("client/src/index.css", "utf8");
  const rule = css.match(/\.ff-admin-surface,\s*\.ff-admin-page \.ff-card\s*\{([^}]+)\}/)?.[1];
  assert(rule);
  assert.match(rule, /background:\s*var\(--ff-backoffice-panel-raised/);
  assert.match(rule, /border:\s*1px solid var\(--ff-backoffice-line/);
  assert.match(rule, /box-shadow:\s*none !important/);
  assert.doesNotMatch(rule, /#e0e0e0|#fff\b|#c8c8c8/);
  const admin = readFileSync("client/src/pages/admin.tsx", "utf8");
  const removal = admin.slice(admin.indexOf("{/* ── Delete Confirm"), admin.indexOf("{/* ── Notify User"));
  assert.match(removal, /ff-admin-surface px-4 py-3/);
  assert.doesNotMatch(removal, /bg-slate-50|text-slate-400|text-slate-500/);
});

test("sidebar brand centers the full logo row and both subtitles without changing collapsed content", () => {
  const sidebar = readFileSync("client/src/components/layout/sidebar.tsx", "utf8");
  const brand = sidebar.slice(sidebar.indexOf("{/* Brand */}"), sidebar.indexOf("{/* User */}"));
  assert.match(brand, /showWordmark=\{expanded\}/);
  assert.match(brand, /\{expanded && <div className="min-w-0 w-full text-center">/);
  assert.doesNotMatch(brand, /\bpl-11\b/);
  assert.match(brand, /Freight Factoring OS/);
  assert.match(brand, /Trucking Pros Financial/);
  const css = readFileSync("client/src/styles/neu/dashboard.css", "utf8");
  assert.match(css, /\.ff-neu-sidebar-brand > a\s*\{\s*margin:\s*0 auto;/);
  assert.doesNotMatch(css, /\.ff-neu-sidebar-expanded \.ff-neu-sidebar-brand > a\s*\{\s*margin:\s*0;/);
});
const { compactShadow } = createRequire(import.meta.url)("./compact-shadows.cjs") as { compactShadow: (value: string) => string };

test("neumorphic depth stays compact for cards, pressed surfaces and controls", () => {
  assert.equal(neuTokenClasses.convex, "shadow-[4px_4px_8px_#c8c8c8,-4px_-4px_8px_#ffffff]");
  assert.equal(neuTokenClasses.concave, "shadow-[inset_3px_3px_6px_#c8c8c8,inset_-3px_-3px_6px_#ffffff]");
  assert.equal(neuTokenClasses.flat, "shadow-[2px_2px_4px_#c8c8c8,-2px_-2px_4px_#ffffff]");
  assert.equal(neuTokenClasses.button, "shadow-[3px_3px_6px_#c8c8c8,-3px_-3px_6px_#ffffff]");
  const inputFallback = "inset_2px_2px_4px_#c8c8c8,inset_-2px_-2px_4px_#ffffff";
  assert.equal(neuTokenClasses.input, `!shadow-[var(--ff-control-shadow,${inputFallback})]`,
    "Preserve the exact compact inset fallback while allowing the staff theme override");
  const theme = readFileSync("client/src/styles/ff-backoffice-controls.css", "utf8");
  assert.match(theme, /@media screen\s*\{[\s\S]*?:root:has\(\.ff-neu-sidebar\)\s*\{[^}]*--ff-control-shadow:\s*none;/);
  assert.match(neuTokenClasses.buttonPressed, /^active:shadow-\[inset_3px_3px_6px/);
});

test("all shared inputs use the same reduced inset token and keep forwarded props/ref", () => {
  const source = readFileSync(new URL("./components.tsx", import.meta.url), "utf8");
  for (const name of ["NeuInput", "NeuTextarea", "NeuSelect"]) {
    const start = source.indexOf(`export const ${name} =`);
    const end = source.indexOf(`${name}.displayName`, start);
    const component = source.slice(start, end);
    assert.ok(component.includes("neuTokenClasses.input"), name);
    assert.ok(component.includes("ref={ref}"), `${name} forwards ref`);
    assert.ok(component.includes("{...props}"), `${name} forwards form handlers and value`);
  }
  assert.ok(!source.includes("#b8b8b8"), "no old heavy shared-component shadows");
  assert.match(source, /neuTokenClasses\.buttonPressed/);
  assert.match(source, /neuTokenClasses\.focus/);
});

test("legacy arbitrary shadows compile at reduced depth without changing states or rings", () => {
  assert.equal(compactShadow("-7px -7px 16px #fff,7px 7px 16px #b8b8b8"),
    "-3.5px -3.5px 8px #fff,3.5px 3.5px 8px #c8c8c8");
  assert.equal(compactShadow("inset 5px 5px 10px #b8b8b8,inset -5px -5px 10px #ffffff"),
    "inset 2.5px 2.5px 5px #c8c8c8,inset -2.5px -2.5px 5px #ffffff");
  const withRing = "inset 4px 4px 8px #b8b8b8,inset -4px -4px 8px #fff,0 0 0 2px #27aab8";
  assert.ok(compactShadow(withRing).endsWith(",0 0 0 2px #27aab8"));
  for (const unchanged of [
    "4px 4px 8px #c8c8c8,-4px -4px 8px #fff",
    "2px 2px 0 #808080,-1px -1px 0 #fff",
    "0 0 12px rgba(39,170,184,.3)",
    "inset 4px 4px 8px #c8aaa7,inset -4px -4px 8px #fff",
    "0 5px 20px rgba(0,0,0,.2)",
  ]) assert.equal(compactShadow(unchanged), unchanged);
  const once = compactShadow(withRing);
  assert.equal(compactShadow(once), once, "build transform is idempotent");
});

test("Tailwind pipeline compacts legacy utilities in normal, focus and active states", async () => {
  const require = createRequire(import.meta.url);
  const postcss = require("postcss");
  const tailwind = require("tailwindcss");
  const plugin = require("./compact-shadows.cjs");
  const result = await postcss([
    tailwind({ content: [{ raw: '<button class="shadow-[7px_7px_16px_#b8b8b8,-7px_-7px_16px_#ffffff] active:shadow-[inset_5px_5px_10px_#b8b8b8,inset_-5px_-5px_10px_#ffffff] focus:shadow-[4px_4px_9px_#c1c1c1,-4px_-4px_9px_#fff]"></button>' }], corePlugins: { preflight: false } }),
    plugin(),
  ]).process("@tailwind utilities;", { from: undefined });
  assert.match(result.css, /--tw-shadow: 3.5px 3.5px 8px #c8c8c8/);
  assert.match(result.css, /--tw-shadow: inset 2.5px 2.5px 5px #c8c8c8/);
  assert.match(result.css, /:focus/);
  assert.match(result.css, /:active/);
  assert.ok(!result.css.includes("16px #b8b8b8"));
});
