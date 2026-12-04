import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

const source = readFileSync("client/src/pages/documents.tsx", "utf8");
const details = source.slice(source.indexOf("function ExtractionDetails("), source.indexOf("function DocumentRow("));
const cn = (...values: unknown[]) => values.filter(Boolean).join(" ");
const transpile = (text: string) => ts.transpileModule(text, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

test("long document filenames wrap inside their column without covering classification labels", () => {
  const row = source.slice(source.indexOf("function DocumentRow("));
  const start = row.indexOf("<NeuTableCell");
  const cell = row.slice(start, row.indexOf("</NeuTableCell>", start) + "</NeuTableCell>".length);
  const result: any = {};
  const element = (tag: string) => (props: any) => React.createElement(tag, props);
  vm.runInNewContext(transpile(`export function Filename({doc}) { return (${cell}); }`), {
    exports: result, require: () => jsxRuntime, expanded: false,
    NeuTableCell: element("td"), NeuButton: element("button"),
    FileText: element("svg"), ChevronDown: element("svg"), ChevronRight: element("svg"),
    CompressionInfo: () => null,
  });
  const filename = `NOA-${"LONG-CARRIER-NAME-".repeat(12)}LLC.pdf`;
  const html = renderToStaticMarkup(React.createElement(result.Filename, { doc: { originalName: filename, size: 120000 } }));
  assert.match(html, /class="min-w-0 flex-1"/);
  assert.match(html, /class="whitespace-normal break-all /);
  assert.ok(html.includes(`title="${filename}"`), "The full filename remains available");
  assert.ok(html.includes(`>${filename}</p>`), "Do not hide or shorten the document name to mask the overlap");
});

test("batch reclassification stays inside the selected folder and document filters", async () => {
  const file = ts.createSourceFile("documents.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let runSource = "";
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === "batchMutation"
      && node.initializer && ts.isCallExpression(node.initializer)) {
      const options = node.initializer.arguments[0];
      if (ts.isObjectLiteralExpression(options)) {
        const mutation = options.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(file) === "mutationFn");
        if (mutation && ts.isPropertyAssignment(mutation)) runSource = mutation.initializer.getText(file);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(runSource, "Test the actual batch mutation, not a duplicate implementation");
  for (const scopedFilterParams of [{ folderId: "42", q: "receipt" }, { folderId: "unfiled" }, {}]) {
    const exports: any = {};
    let requested: unknown;
    const classified: string[] = [];
    vm.runInNewContext(transpile(`export const run=${runSource};`), {
      exports, scopedFilterParams,
      fetchAllDocuments: async (params: unknown) => {
        requested = params;
        return [
          { id: 17, status: "processed", aiClassificationModel: null },
          { id: 18, status: "processed", aiClassificationModel: "already-classified" },
          { id: 19, status: "processing", aiClassificationModel: null },
        ];
      },
      apiRequest: async (_method: string, url: string) => { classified.push(url); },
    });
    assert.equal(await exports.run(), 1);
    assert.equal(requested, scopedFilterParams);
    assert.deepEqual(classified, ["/api/load-documents/17/ai-classify"]);
  }
});

function renderDetails(query: Record<string, unknown>) {
  const skeleton: any = {};
  vm.runInNewContext(transpile(readFileSync("client/src/components/ui/skeleton.tsx", "utf8")), {
    exports: skeleton,
    require(name: string) {
      if (name === "react/jsx-runtime") return jsxRuntime;
      if (name === "@/lib/utils") return { cn };
      throw Error(`Unexpected skeleton dependency: ${name}`);
    },
  });
  const result: any = {};
  const element = (tag: string) => ({ tone: _tone, ...props }: any) => React.createElement(tag, props);
  vm.runInNewContext(transpile(`export ${details}`), {
    exports: result,
    require: () => jsxRuntime,
    useQuery: () => ({ refetch() {}, ...query }),
    useMemo: (calculate: () => unknown) => calculate(),
    NeuCard: element("div"), NeuBadge: element("span"), NeuButton: element("button"),
    Skeleton: skeleton.Skeleton, Link: element("a"), RefreshCw: element("svg"),
    CompressionInfo: () => null, cn,
  });
  return renderToStaticMarkup(React.createElement(result.ExtractionDetails, {
    doc: { id: 17, originalName: "Example.pdf", invoiceId: 42, invoiceNumber: "INV-42" },
  }));
}

test("expanded document fields and OCR text render navy tokens without altering values or invoice links", () => {
  const html = renderDetails({ data: { textPreview: "Extracted <sample> text", confidence: 0.92,
    fields: [{ name: "invoice_number", value: "C-123", confidence: 0.55 },
      { name: "amount", value: "$125.00", confidence: 0.9 },
      { name: "date", value: "", confidence: null }] } });
  assert.match(html, /Extracted &lt;sample&gt; text/);
  assert.match(html, /C-123/);
  assert.match(html, /\$125\.00/);
  assert.match(html, /Unavailable/);
  assert.match(html, /Low · 55%/);
  assert.match(html, /href="\/invoices\/42"/);
  assert.match(html, /--ff-backoffice-panel-raised/);
  assert.match(html, /--ff-backoffice-ink/);
  assert.doesNotMatch(html, /bg-\[#(?:dedede|c9c9c9)\]|bg-red-100/);
});

test("document extraction loading uses the shared dark skeleton instead of gray placeholders", () => {
  const html = renderDetails({ isLoading: true });
  assert.equal((html.match(/ff-skeleton/g) ?? []).length, 4); // class + token per skeleton
  assert.match(html, /--ff-skeleton-base,#1e3a5f/);
  assert.doesNotMatch(html, /#c9c9c9|#dedede/);
});

test("failed extraction remains navy and retains its retry control and warning text", () => {
  const html = renderDetails({ isError: true });
  assert.match(html, /Extraction details could not be loaded/);
  assert.match(html, /Retry details/);
  assert.match(html, /--ff-backoffice-panel-raised/);
  assert.match(html, /--ff-backoffice-danger/);
  assert.doesNotMatch(html, /#dedede|#80544b/);
});

test("expanded extraction and classification evidence have no hardcoded legacy surface colors", () => {
  const expanded = source.slice(source.indexOf("function Scores("), source.indexOf("function DocumentRow("));
  assert.doesNotMatch(expanded, /(?:bg|text|border)-\[#[0-9a-fA-F]+\]|bg-red-100/);
  assert.equal((details.match(/<Skeleton\b/g) ?? []).length, 2);
});
