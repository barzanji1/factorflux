import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

const source = readFileSync("client/src/pages/audit-log.tsx", "utf8");
const start = source.indexOf('<Card className="ff-card ff-audit-surface ff-audit-detail');
const markup = source.slice(start, source.indexOf("</Card>", start) + "</Card>".length);
const helpers = source.slice(source.indexOf("function formatEventType("), source.indexOf("function detailPresentation("));

function renderDetails(rows: Array<{ label: string; value: unknown }>) {
  const exports: any = {};
  const code = ts.transpileModule(`${helpers}\nexport function AuditDetails({detailView}: any) { return (${markup}); }`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports, require: () => jsxRuntime,
    Card: (props: any) => React.createElement("div", props),
    RiskTable: (props: any) => React.createElement("table", props),
  });
  return renderToStaticMarkup(React.createElement(exports.AuditDetails, {
    detailView: { title: "Example event details", rows },
  }));
}

test("expanded audit rows preserve labels, values and safe formatting", () => {
  const html = renderDetails([
    { label: "Mode", value: "dry_run" }, { label: "Amount", value: 1250.5 },
    { label: "Enabled", value: true }, { label: "Reason", value: "<example>" },
    { label: "Reference", value: null }, { label: "Metadata", value: { was_sent: false } },
  ]);
  for (const value of ["Example event details", "Mode", "dry run", "$1,250.50", "Yes", "&lt;example&gt;", "—", "Was Sent: No"]) {
    assert(html.includes(value), value);
  }
  assert.equal((html.match(/<tr\b/g) ?? []).length, 6);
  assert.match(html, /ff-audit-detail-table/);
  assert.doesNotMatch(html, /#e0e0e0|#d4d4d4|#b8b8b8|shadow-\[inset/);
});

test("audit detail label, value and alternating-row surfaces stay within the shared navy theme", () => {
  const css = readFileSync("client/src/index.css", "utf8");
  const details = css.slice(css.indexOf(".ff-audit-detail {"), css.indexOf(".ff-followups-surface,"));
  assert.match(details, /background: var\(--ff-backoffice-panel,/);
  assert.match(details, /\.ff-audit-detail th\s*\{[^}]*--ff-backoffice-panel-raised/);
  assert.match(details, /\.ff-audit-detail td\s*\{[^}]*--ff-backoffice-ink/);
  assert.match(details, /tr:nth-child\(even\) td\s*\{[^}]*--ff-backoffice-panel-hover/);
  assert.match(details, /box-shadow: none/);
  assert.doesNotMatch(details, /#e0e0e0|#d9dddb|#fff\b|#c8c8c8/);
  assert(source.includes('colSpan={6} className="!bg-[var(--ff-backoffice-bg)]"'));
});
