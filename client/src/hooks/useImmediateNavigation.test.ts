import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss, { type Rule } from "postcss";
import { accentThemes } from "../../../shared/accent-theme";

test("shell navigation commits Wouter's update without timers or changing history semantics", () => {
  const hook = readFileSync("client/src/hooks/useImmediateNavigation.ts", "utf8");
  assert.match(hook, /flushSync\(\(\) => navigate\(\.\.\.args\)\)/);
  assert.doesNotMatch(hook, /setTimeout|startTransition|window\.location/);
  for (const file of ["sidebar", "top-nav"]) {
    const source = readFileSync(`client/src/components/layout/${file}.tsx`, "utf8");
    assert.match(source, /useImmediateNavigation as useLocation/);
  }
});

test("clock actions have explicit semantic states and high-contrast scoped colors", () => {
  const source = readFileSync("client/src/components/time-tracking/time-clock.tsx", "utf8");
  const controls = postcss.parse(readFileSync("client/src/styles/ff-backoffice-controls.css", "utf8"));
  const rule = (selector: string, property: string) => {
    let match: { node: Rule; value: string } | undefined;
    controls.walkRules(node => {
      if (node.selector.includes(selector) && !node.selector.includes(":hover")) node.walkDecls(property, declaration => {
        match = { node, value: declaration.value };
      });
    });
    assert(match, `Missing shared ${selector} ${property} rule`);
    assert.equal(match.node.parent?.type, "atrule");
    assert.equal((match.node.parent as postcss.AtRule).params, "screen", "Staff colors must not change print");
    return match.value;
  };
  const token = (name: string) => {
    const raw = rule(":root:has(.ff-neu-sidebar)", name);
    const value = raw.startsWith("var(--ff-user-accent-text,") ? accentThemes[0].text : raw;
    assert.match(value, /^#[0-9a-f]{6}$/i);
    return [1, 3, 5].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255);
  };
  const contrast = (a: number[], b: number[]) => {
    const luminance = (rgb: number[]) => rgb.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  };
  const cyan = token("--ff-backoffice-cyan"), panel = token("--ff-backoffice-panel");
  const accentBackground = (property: string, theme: typeof accentThemes[number] = accentThemes[0]) => {
    const value = rule('[data-ff-neu-variant="accent"]', property);
    const mix = /^color-mix\(in srgb, var\(--ff-user-accent\) ([\d.]+)%, var\(--ff-backoffice-panel\)\)$/.exec(value);
    assert(mix, "Accent states must use the centralized personal accent/panel mix");
    const weight = Number(mix[1]) / 100;
    assert(weight > 0 && weight < 1);
    return [1, 3, 5].map(offset => parseInt(theme.hex.slice(offset, offset + 2), 16) / 255)
      .map((channel, index) => channel * weight + panel[index] * (1 - weight));
  };
  assert.match(source, /data-clock-action=\{isClockedIn \? "clock-out" : "clock-in"\}/);
  assert.match(source, /disabled=\{!userId \|\| isLoading \|\| isError \|\| isSubmitting\}/);
  assert.match(source, /NeuButton as Button/);
  assert.match(source, /variant=\{isClockedIn \? "secondary" : "accent"\}/);
  const button = readFileSync("client/src/styles/neu/components.tsx", "utf8");
  assert.match(button, /data-ff-neu-variant=\{variant\}/);
  assert.match(button, /disabled=\{disabled\}/);
  assert.match(button, /data-ff-control="button"/);
  assert.equal(rule('[data-ff-neu-variant="accent"]', "--ff-button-ink"), "var(--ff-backoffice-cyan)");
  assert(contrast(cyan, accentBackground("--ff-button-bg")) >= 4.5, "Clock In text contrast");
  assert(contrast(cyan, accentBackground("--ff-button-hover")) >= 4.5, "Clock In hover contrast");
  for (const theme of accentThemes) {
    const text = [1, 3, 5].map(offset => parseInt(theme.text.slice(offset, offset + 2), 16) / 255);
    for (const property of ["--ff-button-bg", "--ff-button-hover"])
      assert(contrast(text, accentBackground(property, theme)) >= 4.5, `${theme.id} clock contrast`);
  }
  assert.equal(rule('[data-ff-control="button"]', "background"), "var(--ff-button-bg, var(--ff-backoffice-panel-raised))");
  assert.equal(rule('[data-ff-control="button"]', "color"), "var(--ff-button-ink, var(--ff-backoffice-copy))");
  assert(contrast(token("--ff-backoffice-copy"), token("--ff-backoffice-panel-raised")) >= 4.5, "Clock Out text contrast");
  assert.equal(rule('[role="dialog"] button:disabled', "background"), "var(--ff-backoffice-panel-raised)");
  assert.equal(rule('[role="dialog"] button:disabled', "color"), "var(--ff-backoffice-muted)");
  assert.equal(rule('[role="dialog"] button:disabled', "opacity"), "1");
  assert(contrast(token("--ff-backoffice-muted"), token("--ff-backoffice-panel-raised")) >= 4.5, "Disabled text stays readable");
});
