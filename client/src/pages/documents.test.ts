import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync("client/src/pages/documents.tsx", "utf8");

test("Documents page exposes the four required top-level stat cards, TPF breadcrumb, and navigation tabs", () => {
  assert.doesNotMatch(source, /BACKOFFICE/);
  assert.match(source, /TPF/);
  for (const label of ["Total documents", "Pending review", "Filed documents", "Folders"]) {
    assert.ok(source.includes(label), `Expected stat card "${label}"`);
  }
  for (const tab of ["Root", "Unfiled", "All documents"]) {
    assert.ok(source.includes(`"${tab}"`), `Expected navigation tab "${tab}"`);
  }
});

test("Documents toolbar includes search, sort, direction, view toggle, carrier/type/status filters, and New folder", () => {
  assert.match(source, /Search this carrier/);
  assert.match(source, /All clients/);
  assert.match(source, /All types/);
  assert.match(source, /All statuses/);
  assert.match(source, /New folder/);
  assert.match(source, /Grid view/);
  assert.match(source, /List view/);
  assert.match(source, /grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4/);
});

test("Documents page wraps long filenames cleanly and confirms soft deletes without S3 hard deletion", () => {
  assert.match(source, /whitespace-normal break-all/);
  assert.match(source, /soft-delete/i);
  assert.match(source, /not be deleted from S3|preserved in S3/i);
  assert.match(source, /\/api\/documents\/\$\{doc\.id\}\/download/);
});

test("Documents page scrolls inside AppShell, enforces 15-item pagination, and keeps Root folders-only", () => {
  assert.match(source, /flex h-full min-h-0/);
  assert.match(source, /min-h-0 flex-1 overflow-y-auto/);
  assert.match(source, /const DOC_PAGE_SIZE = DEFAULT_PAGE_SIZE/);
  assert.match(source, /const FOLDER_PAGE_SIZE = DEFAULT_PAGE_SIZE/);
  assert.match(source, /currentFolder && viewMode === "grid"/);
  assert.match(source, /doc\.folderId && doc\.folderName/);
});
