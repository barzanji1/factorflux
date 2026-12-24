import assert from "node:assert/strict";
import { test } from "node:test";
import { fileName, isFileLink } from "./native-files";

const ios = { protocol: "capacitor:", host: "localhost" };
const api = "https://factorflux.io";

test("app file links are handled, pages and other sites are not", () => {
  for (const href of ["/api/documents/4/view", "capacitor://localhost/uploads/a.pdf",
    "https://factorflux.io/api/bulk-invoices/2/pdf", "https://bucket.s3.us-east-2.amazonaws.com/a.pdf?X=1",
    "blob:capacitor://localhost/1234"]) assert.equal(isFileLink(href, ios, api), true, href);
  for (const href of ["/invoices", "https://safer.fmcsa.dot.gov/api/x", "https://factorflux.io/portal",
    "mailto:a@b.com", "https://amazonaws.com.example.com/a.pdf"]) assert.equal(isFileLink(href, ios, api), false, href);
});

test("saved files get a safe name with a previewable extension", () => {
  assert.equal(fileName('attachment; filename="INV 12.pdf"', "", "/api/x", "application/pdf"), "INV 12.pdf");
  assert.equal(fileName(null, "", "/api/documents/4/view", "application/pdf"), "document.pdf");
  assert.equal(fileName(null, "../../secret", "/api/x", "text/csv"), "_.._secret.csv");
});
