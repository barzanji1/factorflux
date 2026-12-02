import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import postcss, { type AtRule, type Node } from "postcss";

const read = (file: string) => readFileSync(path.resolve(file), "utf8");
const controls = postcss.parse(read("client/src/styles/ff-backoffice-controls.css"));
const shell = postcss.parse(read("client/src/styles/ff-financial-dashboard.css"));

test("staff material cannot alter printed documents", () => {
  for (const sheet of [controls, shell]) {
    let count = 0;
    sheet.walkRules(rule => {
      let parent: Node | undefined = rule.parent;
      let screenOnly = false;
      while (parent) {
        if (parent.type === "atrule") {
          const media = parent as AtRule;
          if (media.name === "media" && /(^|[,\s])screen([,\s]|$)/.test(media.params)) screenOnly = true;
        }
        parent = parent.parent;
      }
      assert.ok(screenOnly, `Staff-only paint escaped screen media: ${rule.selector}`);
      count++;
    });
    assert.ok(count > 0);
  }
});

test("shared control rules are staff-scoped, including portal descendants", () => {
  let count = 0;
  controls.walkRules(rule => {
    for (const selector of rule.selectors) {
      assert.ok(selector.includes(".ff-financial-dashboard-shell") || selector.includes(".ff-neu-sidebar"), selector);
      count++;
    }
  });
  assert.ok(count > 20);
});

test("control state styling includes keyboard focus, disabled and error states", () => {
  const css = controls.toString();
  assert.match(css, /focus-visible/);
  assert.match(css, /disabled/);
  assert.match(css, /aria-invalid/);
  assert.match(css, /data-highlighted|data-state|aria-pressed/);
  assert.match(css, /--ff-backoffice-cyan/);
});

test("shared primitives expose material markers without replacing Radix primitives", () => {
  for (const component of ["button", "input", "textarea", "dialog", "alert-dialog", "sheet", "popover", "select", "dropdown-menu", "toast", "tooltip", "card"]) {
    const source = read(`client/src/components/ui/${component}.tsx`);
    assert.match(source, /data-ff-(?:control|surface)/, component);
    assert.match(source, /\.\.\.props/, `${component} must preserve native props`);
    assert.match(source, /ref=\{ref\}/, `${component} must preserve refs`);
  }
  for (const component of ["dialog", "alert-dialog", "sheet", "popover", "select", "dropdown-menu", "tooltip"]) {
    assert.match(read(`client/src/components/ui/${component}.tsx`), /@radix-ui\//, component);
  }
});

test("invoice modal changes expose shared material and keep native business handlers", () => {
  const create = read("client/src/components/modals/create-invoice-modal.tsx");
  const edit = read("client/src/components/modals/invoice-modal.tsx");
  assert.match(create, /data-ff-surface="upload"/);
  assert.match(edit, /data-ff-surface="upload"/);
  assert.match(edit, /data-ff-control="segmented"/);
  assert.match(edit, /aria-pressed=\{active\}/);
  assert.match(create, /onSubmit/);
  assert.match(edit, /onSubmit/);
});

test("Time Clock consumes staff tokens instead of legacy light paint and glow", () => {
  const clock = read("client/src/components/time-tracking/time-clock.css");
  assert.match(clock, /--ff-backoffice-panel/);
  assert.match(clock, /--ff-backoffice-muted/);
  assert.doesNotMatch(clock, /#(?:fff(?:fff)?|e0e0e0|c8c8c8)\b/i);
  assert.doesNotMatch(clock, /ff-time-clock-breathe|--clock-convex/);
});

test("legacy badge and workflow-step states share semantic staff tokens", () => {
  const css = controls.toString();
  assert.match(css, /\.ff-badge-funded[^}]*--ff-backoffice-success/);
  assert.match(css, /\.ff-badge-rejected[^}]*--ff-backoffice-danger/);
  assert.match(css, /data-ff-surface="step"/);
  assert.match(css, /data-ff-state="active"/);
  assert.doesNotMatch(read("client/src/index.css"), /\.ff-workflow-stage-number\s*\{/);
});

test("email forms cannot restore a private important palette over shared controls", () => {
  const email = postcss.parse(read("client/src/components/client-email/email-neu.css"));
  email.walkDecls(declaration => {
    assert.ok(!/^(background(?:-color)?|box-shadow|color|text-shadow)$/.test(declaration.prop),
      `Email layout stylesheet must not own ${declaration.prop}`);
  });
});
