const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const postcss = require("postcss");
const compactNeumorphicShadows = require("./compact-shadows.cjs");

async function compile(css, from) {
  const result = await postcss([compactNeumorphicShadows()]).process(css, { from });
  return result.root;
}

function rule(root, selector) {
  let found;
  root.walkRules(candidate => {
    if (!found && candidate.selector === selector) found = candidate;
  });
  return found;
}

function declaration(ruleNode, prop) {
  return ruleNode.nodes.find(node => node.type === "decl" && node.prop === prop);
}

function customProperty(ruleNode, name) {
  return declaration(ruleNode, name)?.value;
}

test("authenticated neutral tokens preserve exact light paint values", async () => {
  const root = await compile(
    ".ff-card { background-color: #e0e0e0; color: #333333; border-color: #c9c9c9; }",
    "/workspace/client/src/index.css",
  );
  const card = rule(root, ".ff-card");
  const lightTokens = rule(root, ":root");

  assert.match(declaration(card, "background-color").value, /^var\(--ff-darkable-surface-/);
  assert.match(declaration(card, "color").value, /^var\(--ff-darkable-text-/);
  assert.match(declaration(card, "border-color").value, /^var\(--ff-darkable-border-/);

  for (const declarationNode of card.nodes) {
    const token = declarationNode.value.match(/^var\((--ff-darkable-[^)]+)\)$/)?.[1];
    if (!token) continue;
    assert.equal(customProperty(lightTokens, token), ({
      "background-color": "#e0e0e0",
      color: "#333333",
      "border-color": "#c9c9c9",
    })[declarationNode.prop]);
  }
});

test("neumorphic shadows map dark-side neutrals to shadow black and highlights to white", async () => {
  const root = await compile(
    ".ff-neu-card { box-shadow: -4px -4px 8px #fff, 4px 4px 8px #c8c8c8, inset 2px 2px 4px #aeaeae; }",
    "/workspace/client/src/styles/neu/dashboard.css",
  );
  const card = rule(root, ".ff-neu-card");
  const shadow = declaration(card, "box-shadow");
  const lightTokens = rule(root, ":root");
  const darkTokens = rule(root, ':root[data-theme="dark"], .dark');
  const names = [...shadow.value.matchAll(/var\((--ff-darkable-shadow-[^)]+)\)/g)].map(match => match[1]);

  assert.equal(names.length, 3);
  assert.deepEqual(names.map(name => customProperty(lightTokens, name)), ["#fff", "#c8c8c8", "#aeaeae"]);
  assert.deepEqual(names.map(name => customProperty(darkTokens, name)), [
    "rgba(255,255,255,0.05)",
    "rgba(0,0,0,0.5)",
    "rgba(0,0,0,0.5)",
  ]);
});

test("authored rgba shadow opacity and neumorphic offsets remain unchanged", async () => {
  const original = "box-shadow: -3px -3px 6px rgba(255,255,255,.08), 3px 3px 6px rgba(0,0,0,.12)";
  const root = await compile(`.ff-card { ${original}; }`, "/workspace/client/src/index.css");
  const value = declaration(rule(root, ".ff-card"), "box-shadow").value;
  const names = [...value.matchAll(/var\((--ff-darkable-shadow-[^)]+)\)/g)].map(match => match[1]);
  const darkTokens = rule(root, ':root[data-theme="dark"], .dark');

  assert.match(value, /-3px -3px 6px var\(/);
  assert.match(value, /3px 3px 6px var\(/);
  assert.deepEqual(names.map(name => customProperty(darkTokens, name)), [
    "rgba(255,255,255,.08)",
    "rgba(0,0,0,.12)",
  ]);
});

test("dark-only declarations are not tokenized or remapped", async () => {
  const css = `
    .ff-card { background: #e0e0e0; }
    :root[data-theme="dark"] .ff-card { background: #0d0d0d; color: #1a1a1a; }
    .dark .ff-neu-app-shell { background: #0d0d0d; box-shadow: 4px 4px 8px #c8c8c8; }
  `;
  const root = await compile(css, "/workspace/client/src/index.css");

  assert.equal(declaration(rule(root, ":root[data-theme=\"dark\"] .ff-card"), "background").value, "#0d0d0d");
  assert.equal(declaration(rule(root, ":root[data-theme=\"dark\"] .ff-card"), "color").value, "#1a1a1a");
  assert.equal(declaration(rule(root, ".dark .ff-neu-app-shell"), "background").value, "#0d0d0d");
  assert.equal(declaration(rule(root, ".dark .ff-neu-app-shell"), "box-shadow").value, "4px 4px 8px #c8c8c8");
});

test("institutional neutral rules are covered while login and semantic styles remain authored", async () => {
  const root = await compile(
    [
      ".ff-institutional-root { background: rgba(255, 255, 255, .8); color: #333333; }",
      ".ff-institutional-root .ff-institutional-neu-badge { background: #f3f6f7; }",
      ".ff-login-glass { background: #ffffff; color: #333333; }",
    ].join("\n"),
    "/workspace/client/src/styles/ff-institutional-workspace.css",
  );

  const institutional = rule(root, ".ff-institutional-root");
  assert.match(declaration(institutional, "background").value, /^var\(--ff-darkable-surface-/);
  assert.match(declaration(institutional, "color").value, /^var\(--ff-darkable-text-/);
  assert.equal(declaration(rule(root, ".ff-institutional-root .ff-institutional-neu-badge"), "background").value, "#f3f6f7");
  assert.equal(declaration(rule(root, ".ff-login-glass"), "background").value, "#ffffff");
  assert.equal(declaration(rule(root, ".ff-login-glass"), "color").value, "#333333");
});

test("color token identifiers are collision-safe across hex and functional syntax", async () => {
  const root = await compile(
    ".ff-card { background: #a0b0a0; background-color: rgb(160, 176, 160); }",
    "/workspace/client/src/index.css",
  );
  const card = rule(root, ".ff-card");
  const first = declaration(card, "background").value;
  const second = declaration(card, "background-color").value;
  const lightTokens = rule(root, ":root");

  assert.notEqual(first, second);
  assert.equal(customProperty(lightTokens, first.match(/^var\(([^)]+)\)$/)[1]), "#a0b0a0");
  assert.equal(customProperty(lightTokens, second.match(/^var\(([^)]+)\)$/)[1]), "rgb(160, 176, 160)");
});

test("legacy neutral table text adapts only inside staff pages and portals, never accent text", async () => {
  const root = await compile(
    ".text-\\[\\#394541\\] { color: #394541; } .text-\\[\\#68746f\\] { color: #68746f; } .text-\\[\\#347d69\\] { color: #347d69; }",
    "/workspace/client/src/index.css",
  );
  assert.equal(declaration(rule(root, ".text-\\[\\#394541\\]"), "color").value, "#394541");
  const dark = [];
  root.walkRules(node => {
    if (node.selector.includes('data-theme="dark"')) dark.push(node);
  });
  assert.equal(dark.length, 2);
  assert.match(dark[0].selector, /\.ff-institutional-root/);
  assert.match(dark[0].selector, /role="dialog"/);
  assert.equal(declaration(dark[0], "color").value, "var(--ff-backoffice-ink, var(--ff-text-0))");
  assert.equal(declaration(dark[1], "color").value, "var(--ff-backoffice-muted, var(--ff-text-1))");
  assert.ok(dark.every(node => node.parent.name === "media" && node.parent.params === "screen"));
  assert.ok(dark.every(node => !node.selector.includes("347d69")));
});

test("staff BackOffice owns one navy material regardless of the saved consumer theme", async () => {
  const stylesheet = fs.readFileSync(
    path.join(__dirname, "../ff-financial-dashboard.css"),
    "utf8",
  );
  const root = await compile(stylesheet, "/workspace/client/src/styles/ff-financial-dashboard.css");
  let tokens;
  root.walkRules(candidate => {
    if (candidate.selectors.some(selector => selector.startsWith(":root .ff-financial-dashboard-shell.ff-institutional-root"))) tokens = candidate;
  });
  assert.ok(tokens, "Canonical scoped token rule is present");
  assert.equal(customProperty(tokens, "--ff-backoffice-bg"), "#081a2b");
  assert.equal(customProperty(tokens, "--ff-backoffice-panel"), "#10243a");
  assert.equal(customProperty(tokens, "--ff-backoffice-ink"), "#e5edf6");
  assert.equal(customProperty(tokens, "--ff-backoffice-cyan"), "#54d3d2");
  assert.doesNotMatch(stylesheet, /:root\[data-theme="light"\].*ff-financial-dashboard-shell/s);
  assert.match(stylesheet, /--ff-institutional-workspace:\s*var\(--ff-backoffice-bg\)/);
});

test("dashboard chart order, compact search, and action copy use the canonical staff tokens", async () => {
  const root = await compile(
    fs.readFileSync(path.join(__dirname, "../ff-financial-dashboard.css"), "utf8"),
    "/workspace/client/src/styles/ff-financial-dashboard.css",
  );
  const layout = rule(root, '.ff-financial-dashboard-shell [data-testid="financial-overview"] > .grid');
  // Search fields now inherit the same control contract as form/portal fields.
  const controls = postcss.parse(fs.readFileSync(path.join(process.cwd(), "client/src/styles/ff-backoffice-controls.css"), "utf8"));
  let field;
  controls.walkRules(candidate => {
    if (candidate.selector.includes('[data-ff-control="field"]') && candidate.nodes.some(node => node.prop === "background")) field = candidate;
  });
  let actionTitle;
  root.walkRules(candidate => {
    if (candidate.selectors.includes(".ff-financial-dashboard-shell .ff-action-title")) actionTitle = candidate;
  });
  assert.equal(declaration(layout, "grid-template-columns").value, "repeat(2, minmax(0, 1fr))");
  assert.match(declaration(field, "background").value, /var\(--ff-control-field/);
  assert.equal(declaration(actionTitle, "color").value, "var(--ff-backoffice-ink)");
});

test("legacy dark inks remain readable in either staff theme without recoloring accents or print", async () => {
  const root = await compile(String.raw`
    .text-\[\#263f48\] { color: #263f48; }
    .text-\[\#087f8e\] { color: #087f8e; }
  `, "/workspace/client/src/index.css");
  const staffRules = [];
  root.walkRules(candidate => {
    if (candidate.selector?.includes(":root:has(.ff-neu-sidebar)")) staffRules.push(candidate);
  });
  assert.equal(staffRules.length, 1);
  assert.equal(staffRules[0].parent.name, "media");
  assert.equal(staffRules[0].parent.params, "screen");
  assert.match(declaration(staffRules[0], "color").value, /--ff-backoffice-ink/);
  assert.doesNotMatch(staffRules[0].selector, /087f8e/);
});
