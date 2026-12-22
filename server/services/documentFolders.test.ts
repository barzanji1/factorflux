import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { clients, documents, invoices, users } from "@shared/schema";
import { createDocumentFolderService, DocumentFolderError } from "./documentFolders";
import { registerDocumentFolderRoutes } from "../routes/documentFolders";
import { documentListMetadata, readDocumentPageIds } from "./documentAnalytics";

after(() => pool.end());
const isolated = process.env.NODE_ENV === "test" && /^postgresql:\/\/incident_test@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL || "");
test("folder filing is transactional, scope-safe, persistent and independent of invoice/storage identity", { skip: !isolated }, async () => {
  const rollback = new Error("ROLLBACK_FOLDER_FIXTURES");
  await assert.rejects(db.transaction(async tx => {
    // Exercise the actual additive migration, not only Drizzle's schema export.
    await tx.execute(sql`DROP TABLE document_folder_items,document_folders`);
    const upgrade = (await readFile("migrations/0090_document_folder_hierarchy.sql", "utf8")).replace(/^BEGIN;|^COMMIT;/gm, "");
    await tx.execute(sql.raw(upgrade));
    assert.equal((await tx.execute(sql`SELECT to_regclass('document_folders') IS NOT NULL AND to_regclass('document_folder_items') IS NOT NULL AS ready`)).rows[0].ready, true);
    await tx.execute(sql`DROP TABLE document_folder_items,document_folders`);
    await tx.execute(sql.raw(await readFile("migrations/0084_document_folders.sql", "utf8")));
     const legacy = (await tx.execute(sql`INSERT INTO document_folders(name) VALUES('Migration-preserved folder') RETURNING id`)).rows[0].id;
     await tx.execute(sql.raw(upgrade));
     await tx.execute(sql.raw(upgrade));
     const softDeleteUpgrade = (await readFile("migrations/0095_documents_soft_delete_and_carrier_folders.sql", "utf8")).replace(/^BEGIN;|^COMMIT;/gm, "");
     await tx.execute(sql.raw(softDeleteUpgrade));
     await tx.execute(sql.raw(softDeleteUpgrade));
     assert.equal((await tx.execute(sql`SELECT name,parent_id FROM document_folders WHERE id=${legacy}`)).rows[0].parent_id, null);
    const baselineDocuments = Number((await tx.execute(sql`SELECT count(*)::int AS n FROM documents`)).rows[0].n);
    const tag = randomUUID();
    const admin = { id: `folder-admin-${tag}`, role: "admin" };
    const employee = { id: `folder-agent-${tag}`, role: "employee" };
    const other = { id: `folder-other-${tag}`, role: "employee" };
    await tx.insert(users).values([admin, employee, other].map(actor => ({ ...actor, role: actor.role as "admin" | "employee", status: "active" as const, isTestAccount: true })));
    const [carrier] = await tx.insert(clients).values({ name: `FOLDER QA ${tag}`, status: "new_client" }).returning();
    const [owned, unowned] = await tx.insert(invoices).values([employee, other].map((actor, index) => ({
      invoiceNumber: `FOLDER-${index}-${tag}`, loadId: null, clientId: carrier.id, amount: "100", status: "draft" as const, submittedBy: actor.id,
    }))).returning();
    const [first, second, hidden] = await tx.insert(documents).values([owned, owned, unowned].map((invoice, index) => ({
      filename: `fixture-${index}.pdf`, originalName: `fixture-${index}.pdf`, mimeType: "application/pdf", size: 2048,
      compressedSize: 1024, originalSize: 2048, documentType: "invoice" as const, status: "processed" as const,
      invoiceId: invoice.id, clientId: carrier.id, loadId: null, s3Key: `isolated-folder-fixture-${index}`,
    }))).returning();
    const service = createDocumentFolderService(tx as any);
    const folder = await service.create(employee, { name: "  Receipts  " });
    assert.equal(folder.name, "Receipts");
    assert.equal(folder.fileCount, 0);
    assert.equal(folder.canRename, true);
    await assert.rejects(service.create(employee, { name: "receipts" }), (error: any) => (error.code ?? error.cause?.code) === "23505");
    await assert.rejects(service.create(employee, { name: "   " }));
    await assert.rejects(service.create(employee, { name: "a\nb" }));
    await assert.rejects(service.list({ id: other.id, role: "broker" }, {}), (error: any) => error.status === 403);
    assert.equal((await service.list(other, {})).folders.length, 0, "Another agent's empty folder is private");
    await service.move(employee, { documentIds: [first.id, second.id, first.id], folderId: folder.id });
    let listing = await service.list(employee, {});
    assert.equal(listing.summary.all.fileCount, 2);
    assert.equal(listing.summary.unfiled.fileCount, 0);
    assert.equal(listing.folders[0].fileCount, 2);
    assert.equal(listing.folders[0].sizeBytes, 2048, "Folder size uses stored compressed bytes");
    const renamed = await service.rename(employee, folder.id, { name: "Invoice paperwork" });
    assert.equal(renamed.fileCount, 2);
    assert.equal(renamed.sizeBytes, 2048);
    await assert.rejects(service.move(employee, { documentIds: [first.id, hidden.id], folderId: null }),
      (error: any) => error instanceof DocumentFolderError && error.status === 404);
    const membership = await tx.execute(sql`SELECT count(*)::int AS n FROM document_folder_items WHERE folder_id=${folder.id}`);
    assert.equal(membership.rows[0].n, 2, "Mixed unauthorized batch must make no changes");
    await assert.rejects(service.rename(other, folder.id, { name: "Not allowed" }), (error: any) => error.status === 404);
    await assert.rejects(service.move(other, { documentIds: [hidden.id], folderId: folder.id }), (error: any) => error.status === 404);
    await service.move(admin, { documentIds: [hidden.id], folderId: folder.id });
    listing = await service.list(other, {});
    assert.equal(listing.folders[0].fileCount, 1, "Shared folder must count only accessible documents");
    assert.equal(listing.folders[0].canRename, false);
    await assert.rejects(service.rename(other, folder.id, { name: "Not allowed" }), (error: any) => error.status === 403);
    const [unchanged] = await tx.select().from(documents).where(eq(documents.id, first.id));
    assert.deepEqual(unchanged, first, "Filing and renaming cannot change the underlying document");
    const before = await tx.select().from(invoices).where(eq(invoices.id, owned.id));
    await service.move(employee, { documentIds: [first.id], folderId: null });
    assert.deepEqual(await tx.select().from(invoices).where(eq(invoices.id, owned.id)), before);
    const afterMove = await createDocumentFolderService(tx as any).list(employee, {});
    assert.equal(afterMove.summary.unfiled.fileCount, 1, "New service instance reads persisted filing");
    const literal = await service.create(employee, { name: "Tax_100%" });
    assert.deepEqual((await service.list(employee, { q: "_100%" })).folders.map(f => f.id), [literal.id], "Search escapes wildcard characters");
    assert.equal((await service.list(admin, { limit: 1, page: 2 })).folders.length, 1);
    assert.equal((await service.list(admin, { page: 99 })).folders.length, 0);
    await assert.rejects(service.list(admin, { limit: 1000 }));
    await assert.rejects(service.move(employee, { documentIds: [], folderId: null }));
    await assert.rejects(service.move(employee, { documentIds: [first.id], folderId: null, role: "admin" }));
    const child = await service.create(employee, { name: "Nested receipt folder", parentId: folder.id });
    const grandchild = await service.create(employee, { name: "Nested grandchild", parentId: child.id });
    assert.equal((await service.list(employee, { parentId: folder.id })).folders[0].id, child.id);
    assert.deepEqual((await service.list(employee, { parentId: grandchild.id })).breadcrumbs?.map(p => p.id), [folder.id, child.id, grandchild.id]);
    await assert.rejects(service.moveFolder(employee, folder.id, { parentId: grandchild.id }), (e: any) => e.status === 400);
    await assert.rejects(service.moveFolder(other, child.id, { parentId: null }), (e: any) => e.status === 404);
    await assert.rejects(service.create(other, { name: "Unauthorized child", parentId: folder.id }), (e: any) => e.status === 403);
    await service.moveFolder(employee, child.id, { parentId: null });
    assert.equal((await createDocumentFolderService(tx as any).list(employee, {})).folders.some(f => f.id === child.id), true);
    await service.moveFolder(employee, child.id, { parentId: folder.id });
    assert.equal((await service.list(employee, { parentId: folder.id })).folders[0].parentId, folder.id);
    assert.deepEqual(await tx.select().from(invoices).where(eq(invoices.id, owned.id)), before);

    // Use the same transaction for the production document-page reader.
    const execute = db.execute.bind(db);
    (db as any).execute = tx.execute.bind(tx);
    try {
      assert.deepEqual((await readDocumentPageIds({ folderId: String(folder.id) }, employee)).ids, [second.id]);
      assert.deepEqual((await readDocumentPageIds({ folderId: "unfiled" }, employee)).ids, [first.id]);
      const metadata = await documentListMetadata([first.id, second.id]);
      assert.equal(metadata.get(first.id).folderId, null);
      assert.equal(metadata.get(second.id).folderId, folder.id);
    } finally { (db as any).execute = execute; }

    const app = express();
    app.use(express.json());
    registerDocumentFolderRoutes(app, service, (req, res, next) => {
      if (req.headers["x-test-actor"] !== "admin") return void res.status(401).json({ message: "Sign in required" });
      (req as any).user = admin;
      next();
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/document-folders`;
    try {
      assert.equal((await fetch(base)).status, 401);
      const headers = { "x-test-actor": "admin", "Content-Type": "application/json" };
      const created = await fetch(base, { method: "POST", headers, body: JSON.stringify({ name: "Route fixture" }) });
      assert.equal(created.status, 201);
      const row = await created.json() as any;
      const renamed = await fetch(`${base}/${row.id}`, { method: "PATCH", headers, body: JSON.stringify({ name: "Renamed route fixture" }) });
      assert.equal(renamed.status, 200);
      assert.equal((await renamed.json() as any).name, "Renamed route fixture");
      assert.equal((await fetch(`${base}/invalid`, { method: "PATCH", headers, body: JSON.stringify({ name: "x" }) })).status, 400);
      const duplicate = await fetch(base, { method: "POST", headers, body: JSON.stringify({ name: "renamed route fixture" }) });
      assert.equal(duplicate.status, 409);
      const moved = await fetch(`${base}/move`, { method: "POST", headers, body: JSON.stringify({ documentIds: [second.id], folderId: row.id }) });
      assert.equal(moved.status, 200);
      assert.equal((await moved.json() as any).moved, 1);
      const body = await (await fetch(base, { headers })).json() as any;
      assert.equal(body.folders.find((f: any) => f.id === row.id).fileCount, 1);
      assert.equal(body.summary.all.fileCount, baselineDocuments + 3);
      if (process.env.VERIFY_FOLDER_BROWSER === "1") {
        const helper = await import(new URL("../../scripts/test-support/document-folders-browser.mjs", import.meta.url).href);
        const evidence = await helper.verifyFolderBrowser(app, base.replace("/api/document-folders", ""), first.id);
        console.log("FOLDER_BROWSER_EVIDENCE", JSON.stringify(evidence));
        assert.equal((await service.list(admin, {})).folders.find(f => f.name === "Browser renamed")?.fileCount, 0,
          "Browser Unfiled action must persist in the database");
      }
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    throw rollback;
  }), error => error === rollback);
});

test("missing folder migrations return an actionable setup error rather than a retry loop", async () => {
  const service = { ...createDocumentFolderService(), async create() { throw { cause: { code: "42P01" } }; } };
  const app = express(); app.use(express.json());
  registerDocumentFolderRoutes(app, service, (req: any, _res, next) => { req.user = { id: "fixture", role: "admin" }; next(); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.once("listening", r));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/document-folders`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Fictional folder" }),
    });
    assert.equal(response.status, 503);
    const body = await response.json() as any;
    assert.equal(body.code, "DOCUMENT_FOLDER_SETUP_REQUIRED"); assert.match(body.message, /administrator.*migration/);
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
});
