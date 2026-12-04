import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { customerLogoPath } from "./customerBranding";
import { prepareBrandedEmail } from "./emailTemplate.js";
import { buildFundingReceiptPdf } from "./services/fundingReceiptService";
import { pool } from "./db";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { Link } from "wouter";
import { cn } from "../client/src/lib/utils";
import ts from "typescript";
import vm from "node:vm";

test("customer logo and email use TPF, including legacy email subjects/body", async () => {
  assert.match(customerLogoPath()!, /tpf-logo\.png$/);
  assert.doesNotMatch(customerLogoPath()!, /ff-logo/);
  const message = prepareBrandedEmail({ to: "test@example.com", subject: "FactorFlux notice", text: "Hello from FactorFlux. Visit https://factorflux.io/portal." });
  assert.match(message.subject, /Trucking Pros Financial/);
  assert.match(message.text!, /https:\/\/factorflux.io\/portal/);
  assert.doesNotMatch(message.html!, /alt="FF"|ff-logo|FactorFlux/);
  assert.equal(message.attachments![0].filename, "tpf-logo-white.png");
});

test("all portal views use TPF; internal login/sidebar preserve FactorFlux", async () => {
  for (const file of ["client/src/pages/portal/index.tsx", "client/src/pages/portal/login.tsx", "client/src/pages/portal/register.tsx", "client/src/components/layout/portal-layout.tsx"]) {
    const source = await fs.readFile(file, "utf8");
    assert.doesNotMatch(source, /FactorFlux|ff-logo/);
    assert.match(source, /TpfLogo/);
  }
  // Compile the actual shared renderer with the same automatic JSX runtime as
  // Vite; Node's test loader otherwise uses the project's JSX-preserve setting.
  const logoExports: { FactorFluxLogo?: React.ComponentType<any> } = {};
  const compiled = ts.transpileModule(await fs.readFile("client/src/components/brand/factorflux-logo.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(compiled, { exports: logoExports, require(name: string) {
    if (name === "react") return React;
    if (name === "react/jsx-runtime") return jsxRuntime;
    if (name === "wouter") return { Link };
    if (name === "@/lib/utils") return { cn };
    throw new Error(`Unexpected logo dependency: ${name}`);
  } });
  const Logo = logoExports.FactorFluxLogo;
  assert(Logo);
  const svg = renderToStaticMarkup(React.createElement(Logo, { linkToDashboard: false }));
  assert.match(svg, /<svg\b/);
  assert.equal((svg.match(/<polygon\b/g) ?? []).length, 2);
  assert.match(svg, />FactorFlux<\/span>/);
  assert.doesNotMatch(svg, /Trucking Pros Financial|tpf-logo/);
  for (const file of ["client/src/pages/login.tsx", "client/src/components/layout/sidebar.tsx"]) {
    const source = await fs.readFile(file, "utf8");
    assert.match(source, /import\s*\{\s*FactorFluxLogo\s*\}\s*from\s*["']@\/components\/brand\/factorflux-logo/);
    const usage = /<FactorFluxLogo\b([^>]+)\/>/.exec(source);
    assert(usage, `${file} must actually render the shared logo`);
    const mark = /\bmarkSrc="([^"]+)"/.exec(usage[1]);
    assert(mark);
    assert.match(mark[1], /^\/images\/ff-[\w-]+\.(?:png|webp)$/);
    const asset = await fs.readFile(`client/public${mark[1]}`);
    if (mark[1].endsWith(".png")) assert.equal(asset.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    else {
      assert.equal(asset.subarray(0, 4).toString(), "RIFF");
      assert.equal(asset.subarray(8, 12).toString(), "WEBP");
    }
    const markup = renderToStaticMarkup(React.createElement(Logo, { linkToDashboard: false, markSrc: mark[1] }));
    assert(markup.includes(`src="${mark[1]}"`), "The actual renderer must preserve the configured private-brand image");
    assert.match(markup, />FactorFlux<\/span>/);
    assert.doesNotMatch(markup, /tpf-logo/);
  }
  const broker = await fs.readFile("server/routes/brokerConfirmation.ts", "utf8");
  assert.match(broker, /rel="icon"[^>]*tpf-logo/);
  assert.match(broker, /tpf-logo-white\.png/);
  assert.match(broker, /img-src 'self'/);
  assert.doesNotMatch(broker, /FactorFlux|ff-logo/);
  const routes = await fs.readFile("server/routes.ts", "utf8");
  assert.doesNotMatch(routes, /ff-logo-emboss|text\("FactorFlux"|Generated (?:by|electronically by) FactorFlux/);
});

test("a real funding-receipt renderer emits a one-page TPF PDF without touching stored receipts", async () => {
  const now = new Date("2026-10-13T12:00:00Z");
  const pdf = await buildFundingReceiptPdf({
    id: 1, receiptNo: "TPF-TEST", version: 1, invoiceId: 1, carrierId: 1, brokerId: 1,
    invoiceAmount: "100.00", advancePct: "95.00", feeAmount: "5.00", reserveAmount: "0.00", netFunded: "95.00",
    paymentMethod: "ach", paymentReference: "TEST ONLY", fundedAt: now, fundedByUserId: "fixture-agent",
    s3Key: "test-only/no-upload.pdf", auditHash: "test-only", createdAt: now,
  }, "TEST-1001", "Test Carrier LLC");
  await fs.mkdir("generated-artifacts/customer-branding", { recursive: true });
  const file = "generated-artifacts/customer-branding/funding-receipt.pdf";
  await fs.writeFile(file, pdf);
  const text = execFileSync("pdftotext", [file, "-"], { encoding: "utf8" });
  assert.match(text, /Trucking Pros Financial/);
  assert.match(text, /TEST-1001/);
  assert.doesNotMatch(text, /FactorFlux/);
  assert.match(execFileSync("pdfinfo", [file], { encoding: "utf8" }), /Pages:\s+1/);
});

test.after(() => pool.end());
