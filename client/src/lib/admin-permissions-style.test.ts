import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss from "postcss";

const controls = postcss.parse(readFileSync("client/src/styles/ff-backoffice-controls.css", "utf8"));
test("generic staff button paint excludes semantic permission switches", () => {
  let checked = 0;
  controls.walkRules(rule => {
    for (const selector of rule.selectors) {
      if (!selector.includes('button:not([role="checkbox"])') && !selector.includes('button:not([role="switch"])')) continue;
      if (!rule.nodes.some(node => node.type === "decl" && node.prop === "background")) continue;
      assert.ok(selector.includes(':not([role="switch"])'), selector);
      checked++;
    }
  });
  assert.ok(checked >= 4);
});
test("modal footer matching cannot mistake border-transparent switches for footers", () => {
  const source = controls.toString();
  assert.ok(source.includes('[class~="shrink-0"][class~="border-t"]'));
  assert.ok(!source.includes('[class*="shrink-0"][class*="border-t"]'));
});
test("permissions dialog no longer opts into retired pale section styles", () => {
  const page = readFileSync("client/src/pages/admin.tsx", "utf8");
  const dialog = page.slice(page.indexOf("{/* ── Permissions Dialog"));
  assert.ok(dialog.includes('data-testid="admin-permissions-dialog"'));
  assert.doesNotMatch(dialog, /ff-admin-permission-section|ff-admin-section-header|bg-white|bg-slate-/);
});
