import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { staffLinkTarget } from "./route-intent";

test("staff source has no native literal record links or document-assignment navigation", () => {
  const problems: string[] = [];
  function audit(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        // Public consent/policy and support pages are independent entry roots too; their
        // native links must reload the correct root instead of the staff router.
        if (!["portal", "broker", "client-portal", "sms-public", "support"].includes(entry.name)) audit(file);
        continue;
      }
      if (!file.endsWith(".tsx") || file.endsWith(".test.tsx") || file.endsWith("neu-preview.tsx")) continue;
      // This is an independent public entry root, like broker/client-portal.
      // Crossing into another entry root must perform a full document navigation.
      if (file === "client/src/access/AccountEntry.tsx") continue;
      const text = readFileSync(file, "utf8");
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      function visit(node: ts.Node) {
        if (ts.isJsxOpeningElement(node) && node.tagName.getText(source) === "a") {
          const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
          const attribute = (name: string) => attributes.find(a => a.name.getText(source) === name);
          const href = attribute("href")?.initializer;
          const expression = href && ts.isJsxExpression(href) ? href.expression : href;
          const literal = expression && ts.isStringLiteralLike(expression) ? expression.text
            : expression && ts.isTemplateExpression(expression) ? expression.head.text : null;
          const target = attribute("target")?.initializer?.getText(source);
          if (literal && !attribute("onClick") && target !== '"_blank"' && staffLinkTarget(literal, "https://staff.example.test")) {
            problems.push(`${file}: native internal anchor ${literal}`);
          }
        }
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            /^(?:window\.)?location\.href$/.test(node.left.getText(source))) {
          const value = node.right;
          const literal = ts.isStringLiteralLike(value) ? value.text : ts.isTemplateExpression(value) ? value.head.text : null;
          if (literal && staffLinkTarget(literal, "https://staff.example.test")) problems.push(`${file}: document assignment ${literal}`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
  audit("client/src");
  assert.deepEqual(problems, []);
  assert.match(readFileSync("client/src/components/layout/record-detail.tsx", "utf8"), /<StaffLink href=\{lr.href\}/);
  assert.match(readFileSync("client/src/pages/bulk-invoices.tsx", "utf8"), /<StaffLink[\s\S]*?href=\{alert.link/);
  assert.doesNotMatch(readFileSync("client/src/pages/carrier-onboarding.tsx", "utf8"), /animate-pulse/);
});

test("public application pages are a separate entry root, never staff routes", () => {
  for (const path of ["/welcome", "/apply/carrier", "/apply/broker", "/apply/status"]) {
    assert.equal(staffLinkTarget(path, "https://staff.example.test"), null);
  }
  assert.equal(staffLinkTarget("/applications", "https://staff.example.test"), "/applications");
});
