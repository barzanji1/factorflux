import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

const source = readFileSync("client/src/components/reports/chargeback-report.tsx", "utf8");
const table = source.slice(source.indexOf("function ChargebackReportTable("), source.indexOf("export default function ChargebackReport("));
const money = source.match(/^const money = .+$/m)![0];
const labels = source.match(/^const sectionLabels:.+$/m)![0];

function renderTable(section: string, totals: Record<string, unknown>) {
  const exports: any = {};
  const element = (tag: string) => (props: any) => React.createElement(tag, props);
  const code = ts.transpileModule(`${money}\n${labels}\nexport ${table}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports, require: () => jsxRuntime, useState: () => [null, () => {}], useQuery: () => ({}),
    RecoveryCard: element("div"), RecoveryTable: element("table"), NeuBadge: element("span"),
  });
  return renderToStaticMarkup(React.createElement(exports.ChargebackReportTable, {
    section, rows: [], totals, columns: [], visible: [], onResolve() {},
  }));
}

test("chargeback totals keep their exact amounts while the footer uses navy theme tokens", () => {
  const html = renderTable("chargebacks", {
    count: 3, unknownAmounts: 1, amount: 100, refunded: 20, collected: 15, writtenOff: 5, netOutstanding: 60,
  });
  assert.match(html, /1 unknown amount\(s\) excluded/);
  assert.match(html, /Chargebacks \$100\.00 · Refunded \$20\.00 · Collected \$15\.00 · Written off \$5\.00 · Net \$60\.00/);
  assert.match(html, /<footer[^>]*--ff-backoffice-panel-raised/);
  assert.match(html, /<footer[^>]*--ff-backoffice-copy/);
  assert.doesNotMatch(html, /#d5d5d5|#aaa\b/);
});

test("the shared footer preserves short-pay and signed-deduction totals", () => {
  const short = renderTable("shortPays", { count: 0, unknownAmounts: 0, amount: 80, recovered: 30, writtenOff: 10, netOutstanding: 40 });
  assert.match(short, /Short paid \$80\.00 · Recovered \$30\.00 · Written off \$10\.00 · Outstanding \$40\.00/);
  const deductions = renderTable("deductions", { count: 0, unknownAmounts: 0, amount: -12, byType: { fee_adjustment: -12 } });
  assert.match(deductions, /Net signed \$-12\.00 · By type fee adjustment \$-12\.00/);
});

test("report chips, accounting notes and loading states do not reintroduce light surfaces", () => {
  const report = source.slice(source.indexOf("export default function ChargebackReport("));
  assert.match(report, /reportQuery\.isLoading \? <div role="status"[^>]*data-content-pending/);
  assert.match(report, /report && reportQuery\.isFetching && <span role="status"/);
  assert.doesNotMatch(report, /<Skeleton\b|reportQuery\.isLoading \|\| reportQuery\.isFetching/);
  assert.match(report, /<aside[^>]*--ff-backoffice-panel-raised/);
  assert.match(report, /<strong className="text-\[var\(--ff-backoffice-warning\)\]">Accounting notes:/);
  assert.match(report, /bg-\[var\(--ff-backoffice-cyan-soft\)\]/);
  assert.doesNotMatch(report, /bg-\[#(?:e0e0e0|fff8dc|d0d0d0|cde5e5)\]|shadow-\[inset/);
});
