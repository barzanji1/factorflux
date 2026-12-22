import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { activities, documentFolders } from "@shared/schema";
import type { DocumentFolder, DocumentFoldersResponse } from "@shared/document-folders";

type Actor = { id: string; role: string };
type Store = typeof db;
export class DocumentFolderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const nameSchema = z.string().trim().min(1).max(100).regex(/^[^\u0000-\u001f\u007f]+$/, "Folder names cannot contain control characters");
const listSchema = z.object({
  page: z.coerce.number().int().positive().max(100000).default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
  q: z.string().trim().max(100).default(""),
  sort: z.enum(["name", "newest", "date", "size", "type"]).default("name"),
  dir: z.enum(["asc", "desc"]).optional(),
  parentId: z.coerce.number().int().positive().nullable().default(null),
  clientId: z.coerce.number().int().positive().nullable().optional(),
  all: z.enum(["true", "false"]).default("false"),
});
const moveSchema = z.object({
  documentIds: z.array(z.number().int().positive()).min(1).max(100),
  folderId: z.number().int().positive().nullable(),
}).strict();
const staff = (actor: Actor) => {
  if (!actor.id || !["admin", "manager", "employee"].includes(actor.role)) throw new DocumentFolderError(403, "Staff access required");
};
const documentScope = (actor: Actor) => actor.role === "employee"
  ? sql`(d.deleted_at IS NULL AND (EXISTS (SELECT 1 FROM invoices owned WHERE owned.id=d.invoice_id AND owned.submitted_by=${actor.id}) OR (d.invoice_id IS NULL AND d.uploaded_by=${actor.id})))`
  : sql`(d.deleted_at IS NULL)`;
const folderScope = (actor: Actor) => actor.role === "employee" ? sql`(
  f.deleted_at IS NULL AND EXISTS (
    WITH RECURSIVE descendants(id) AS (
      SELECT f.id UNION SELECT child.id FROM document_folders child JOIN descendants p ON child.parent_id=p.id WHERE child.deleted_at IS NULL
    ) SELECT 1 FROM document_folders accessible WHERE accessible.id IN (SELECT id FROM descendants) AND accessible.deleted_at IS NULL
    AND (accessible.created_by=${actor.id} OR EXISTS (
      SELECT 1 FROM document_folder_items access_item JOIN documents d ON d.id=access_item.document_id
      WHERE access_item.folder_id=accessible.id AND ${documentScope(actor)}
    ))
  ))` : sql`(f.deleted_at IS NULL)`;
const mutationFolder = (row: typeof documentFolders.$inferSelect, actor: Actor): DocumentFolder => ({
  id: row.id,
  parentId: row.parentId,
  clientId: row.clientId ?? null,
  name: row.name,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  fileCount: 0,
  sizeBytes: 0,
  canRename: actor.role !== "employee" || row.createdBy === actor.id,
  canDelete: actor.role !== "employee" || row.createdBy === actor.id,
});
const parentSchema = z.number().int().positive().nullable().default(null);
const clientIdSchema = z.number().int().positive().nullable().optional();

async function checkParent(tx: any, actor: Actor, parentId: number | null): Promise<{ id: number; client_id: number | null } | null> {
  if (parentId === null) return null;
  const found = await tx.execute(sql`SELECT f.id, f.created_by, f.client_id FROM document_folders f WHERE f.id=${parentId} AND ${folderScope(actor)} FOR SHARE OF f`);
  if (!found.rows[0]) throw new DocumentFolderError(404, "The destination folder is unavailable. Refresh folders and choose another location.");
  if (actor.role === "employee" && found.rows[0].created_by !== actor.id)
    throw new DocumentFolderError(403, "Only the folder creator or a manager can add subfolders here.");
  return { id: Number(found.rows[0].id), client_id: found.rows[0].client_id != null ? Number(found.rows[0].client_id) : null };
}

export function createDocumentFolderService(store: Store = db) {
  return {
    async list(actor: Actor, input: unknown): Promise<DocumentFoldersResponse> {
      staff(actor);
      const f = listSchema.parse(input);
      let breadcrumbs: { id: number; name: string }[] = [];
      if (f.parentId !== null) {
        const allowed = await store.execute(sql`SELECT f.id FROM document_folders f WHERE f.id=${f.parentId} AND ${folderScope(actor)}`);
        if (!allowed.rows.length) throw new DocumentFolderError(404, "Folder not found");
        breadcrumbs = (await store.execute(sql`WITH RECURSIVE path AS (
          SELECT id,name,parent_id,0 depth FROM document_folders WHERE id=${f.parentId} AND deleted_at IS NULL
          UNION ALL SELECT f.id,f.name,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE f.deleted_at IS NULL AND p.depth<32
        ) SELECT id,name FROM path ORDER BY depth DESC`)).rows as any;
      }
      const term = `%${f.q.replace(/[\\%_]/g, "\\$&")}%`;
      const effectiveDir = f.dir ?? (f.sort === "newest" || f.sort === "date" || f.sort === "size" ? "desc" : "asc");
      const order = (() => {
        if (f.sort === "newest" || f.sort === "date") {
          return effectiveDir === "asc" ? sql`"createdAt" ASC, id ASC` : sql`"createdAt" DESC, id DESC`;
        }
        if (f.sort === "size") {
          return effectiveDir === "asc" ? sql`"sizeBytes" ASC, lower(name) ASC, id ASC` : sql`"sizeBytes" DESC, lower(name) ASC, id DESC`;
        }
        return effectiveDir === "desc" ? sql`lower(name) DESC, id DESC` : sql`lower(name) ASC, id ASC`;
      })();
      const clientDocFilter = f.clientId ? sql`AND coalesce(d.client_id, inv.client_id) = ${f.clientId}` : sql``;
      const clientFolderFilter = f.clientId ? sql`AND f.client_id = ${f.clientId}` : sql``;

      const result = await store.execute(sql`
        WITH visible_documents AS MATERIALIZED (
          SELECT d.id, d.status, greatest(coalesce(d.compressed_size,d.size,0),0)::bigint AS bytes,
            EXISTS (
              SELECT 1 FROM document_folder_items x
              JOIN document_folders df ON df.id = x.folder_id AND df.deleted_at IS NULL
              WHERE x.document_id = d.id
            ) AS is_filed
          FROM documents d
          LEFT JOIN invoices inv ON inv.id = d.invoice_id
          WHERE ${documentScope(actor)} ${clientDocFilter}
        ), accessible_folders AS MATERIALIZED (
          SELECT f.id, f.name, f.parent_id, f.client_id, f.created_by, f.created_at, f.updated_at
          FROM document_folders f
          WHERE ${folderScope(actor)} ${clientFolderFilter}
        ), summaries AS (
          SELECT f.id, f.name, f.parent_id AS "parentId", f.client_id AS "clientId",
            c.name AS "clientName",
            f.created_at AT TIME ZONE 'UTC' AS "createdAt",
            f.updated_at AT TIME ZONE 'UTC' AS "updatedAt",
            count(d.id)::int AS "fileCount", coalesce(sum(d.bytes),0)::bigint AS "sizeBytes",
            (SELECT count(*)::int FROM accessible_folders sub WHERE sub.parent_id=f.id)::int AS "subfolderCount",
            (${actor.role !== "employee"} OR coalesce(f.created_by=${actor.id},false)) AS "canRename",
            (${actor.role !== "employee"} OR coalesce(f.created_by=${actor.id},false)) AS "canDelete"
          FROM accessible_folders f
          LEFT JOIN clients c ON c.id = f.client_id
          LEFT JOIN document_folder_items item ON item.folder_id=f.id
          LEFT JOIN visible_documents d ON d.id=item.document_id
          WHERE (${f.all === "true"} OR f.parent_id IS NOT DISTINCT FROM ${f.parentId}::int)
          GROUP BY f.id, f.name, f.parent_id, f.client_id, c.name, f.created_by, f.created_at, f.updated_at
        ), filtered AS (
          SELECT * FROM summaries WHERE name ILIKE ${term}
        ), page AS (
          SELECT * FROM filtered ORDER BY ${order} LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}
        )
        SELECT coalesce((SELECT jsonb_agg(page ORDER BY ${order}) FROM page),'[]'::jsonb) AS folders,
          (SELECT count(*)::int FROM filtered) AS total,
          jsonb_build_object(
            'all', jsonb_build_object(
              'fileCount', (SELECT count(*)::int FROM visible_documents),
              'sizeBytes', (SELECT coalesce(sum(bytes),0)::bigint FROM visible_documents)
            ),
            'unfiled', jsonb_build_object(
              'fileCount', (SELECT count(*)::int FROM visible_documents WHERE NOT is_filed),
              'sizeBytes', (SELECT coalesce(sum(bytes),0)::bigint FROM visible_documents WHERE NOT is_filed)
            ),
            'filed', jsonb_build_object(
              'fileCount', (SELECT count(*)::int FROM visible_documents WHERE is_filed),
              'sizeBytes', (SELECT coalesce(sum(bytes),0)::bigint FROM visible_documents WHERE is_filed)
            ),
            'pendingReview', (SELECT count(*)::int FROM visible_documents WHERE NOT is_filed OR status IN ('pending', 'processing')),
            'folderCount', (SELECT count(*)::int FROM accessible_folders)
          ) AS summary`);
      const row = result.rows[0] as unknown as Pick<DocumentFoldersResponse, "folders" | "total" | "summary">;
      return { ...row, breadcrumbs, page: f.page, pageSize: f.limit };
    },
    async create(actor: Actor, input: unknown): Promise<DocumentFolder> {
      staff(actor);
      const { name, parentId, clientId } = z.object({ name: nameSchema, parentId: parentSchema, clientId: clientIdSchema }).strict().parse(input);
      return store.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(734901229)`);
        const parent = await checkParent(tx, actor, parentId);
        const resolvedClientId = clientId !== undefined ? clientId : (parent?.client_id ?? null);
        const depth = parentId === null ? 0 : Number((await tx.execute(sql`WITH RECURSIVE path AS (
          SELECT id,parent_id,1 depth FROM document_folders WHERE id=${parentId} AND deleted_at IS NULL
          UNION ALL SELECT f.id,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE f.deleted_at IS NULL AND p.depth<33
        ) SELECT max(depth) AS depth FROM path`)).rows[0]?.depth);
        if (depth >= 32) throw new DocumentFolderError(400, "Folders support up to 32 levels. Choose a shallower destination.");
        const [row] = await tx.insert(documentFolders).values({ name, parentId, clientId: resolvedClientId, createdBy: actor.id }).returning();
        await tx.insert(activities).values({ userId: actor.id, type: "document_folder_created", entityType: "document_folder",
          entityId: row.id, description: `Created document folder ${row.id}` });
        return mutationFolder(row, actor);
      });
    },
    async moveFolder(actor: Actor, id: number, input: unknown): Promise<{ success: true }> {
      staff(actor);
      const { parentId } = z.object({ parentId: parentSchema }).strict().parse(input);
      return store.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(734901229)`);
        const found = await tx.execute(sql`SELECT f.id,f.created_by FROM document_folders f WHERE f.id=${id} AND ${folderScope(actor)} FOR UPDATE OF f`);
        const row = found.rows[0];
        if (!row) throw new DocumentFolderError(404, "Folder not found");
        if (actor.role === "employee" && row.created_by !== actor.id) throw new DocumentFolderError(403, "Only the folder creator or a manager can move this folder.");
        await checkParent(tx, actor, parentId);
        if (parentId !== null) {
          const path = await tx.execute(sql`WITH RECURSIVE path AS (
            SELECT id,parent_id,1 depth FROM document_folders WHERE id=${parentId} AND deleted_at IS NULL
            UNION ALL SELECT f.id,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE f.deleted_at IS NULL AND p.depth<33
          ), children AS (
            SELECT id,1 depth FROM document_folders WHERE id=${id} AND deleted_at IS NULL
            UNION ALL SELECT f.id,p.depth+1 FROM document_folders f JOIN children p ON f.parent_id=p.id WHERE f.deleted_at IS NULL AND p.depth<33
          ) SELECT EXISTS(SELECT 1 FROM path WHERE id=${id}) AS cycle,
            (SELECT max(depth) FROM path)+(SELECT max(depth) FROM children) AS depth`);
          if (path.rows[0]?.cycle) throw new DocumentFolderError(400, "A folder cannot be moved into itself or one of its subfolders.");
          if (Number(path.rows[0]?.depth) > 32) throw new DocumentFolderError(400, "That move would exceed the 32-level folder limit.");
        }
        await tx.update(documentFolders).set({ parentId, updatedAt: new Date() }).where(eq(documentFolders.id, id));
        await tx.insert(activities).values({ userId: actor.id, type: "document_folder_moved", entityType: "document_folder", entityId: id,
          description: `Moved folder ${id} to ${parentId ?? "Root"}` });
        return { success: true as const };
      });
    },
    async rename(actor: Actor, id: number, input: unknown): Promise<DocumentFolder> {
      staff(actor);
      const { name } = z.object({ name: nameSchema }).strict().parse(input);
      return store.transaction(async tx => {
        const selected = await tx.execute(sql`SELECT f.id,f.created_by FROM document_folders f
          WHERE f.id=${id} AND ${folderScope(actor)} FOR UPDATE OF f`);
        const row = selected.rows[0];
        if (!row) throw new DocumentFolderError(404, "Folder not found");
        if (actor.role === "employee" && row.created_by !== actor.id) throw new DocumentFolderError(403, "Only the folder creator or a manager can rename this folder");
        const [updated] = await tx.update(documentFolders).set({ name, updatedAt: new Date() })
          .where(eq(documentFolders.id, id)).returning();
        const totals = await tx.execute(sql`SELECT count(*)::int AS "fileCount",
          coalesce(sum(greatest(coalesce(d.compressed_size,d.size,0),0)),0)::bigint AS "sizeBytes"
          FROM document_folder_items item JOIN documents d ON d.id=item.document_id
          WHERE item.folder_id=${id} AND ${documentScope(actor)}`);
        await tx.insert(activities).values({ userId: actor.id, type: "document_folder_renamed", entityType: "document_folder",
          entityId: id, description: `Renamed document folder ${id}` });
        return { ...mutationFolder(updated, actor), fileCount: Number(totals.rows[0].fileCount), sizeBytes: Number(totals.rows[0].sizeBytes) };
      });
    },
    async delete(actor: Actor, id: number): Promise<{ success: true; deletedFolders: number; deletedDocuments: number }> {
      staff(actor);
      return store.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(734901229)`);
        const selected = await tx.execute(sql`SELECT f.id, f.name, f.created_by FROM document_folders f
          WHERE f.id=${id} AND ${folderScope(actor)} FOR UPDATE OF f`);
        const row = selected.rows[0];
        if (!row) throw new DocumentFolderError(404, "Folder not found");
        if (actor.role === "employee" && row.created_by !== actor.id) {
          throw new DocumentFolderError(403, "Only the folder creator or a manager can delete this folder.");
        }
        const treeRes = await tx.execute(sql`WITH RECURSIVE tree AS (
          SELECT id FROM document_folders WHERE id=${id} AND deleted_at IS NULL
          UNION ALL
          SELECT child.id FROM document_folders child JOIN tree p ON child.parent_id = p.id WHERE child.deleted_at IS NULL
        ) SELECT id FROM tree`);
        const folderIds = treeRes.rows.map((r: any) => Number(r.id));
        if (!folderIds.length) throw new DocumentFolderError(404, "Folder not found");

        // Soft-delete all active documents inside the folder tree; never delete from S3.
        const docDel = await tx.execute(sql`
          UPDATE documents
          SET deleted_at = NOW(), deleted_by = ${actor.id}, updated_at = NOW(), updated_by = ${actor.id}
          WHERE deleted_at IS NULL
            AND id IN (
              SELECT document_id FROM document_folder_items
              WHERE folder_id IN (${sql.join(folderIds.map(fid => sql`${fid}`), sql`,`)})
            )
          RETURNING id
        `);
        // Soft-delete the folder and all descendant subfolders.
        await tx.execute(sql`
          UPDATE document_folders
          SET deleted_at = NOW(), deleted_by = ${actor.id}, updated_at = NOW()
          WHERE deleted_at IS NULL
            AND id IN (${sql.join(folderIds.map(fid => sql`${fid}`), sql`,`)})
        `);
        await tx.insert(activities).values({
          userId: actor.id,
          type: "document_folder_deleted",
          entityType: "document_folder",
          entityId: id,
          description: `Soft-deleted folder ${row.name} (${folderIds.length} folder(s), ${docDel.rows.length} document(s))`,
        });
        return { success: true as const, deletedFolders: folderIds.length, deletedDocuments: docDel.rows.length };
      });
    },
    async move(actor: Actor, input: unknown): Promise<{ success: true; moved: number }> {
      staff(actor);
      const parsed = moveSchema.parse(input);
      const ids = [...new Set(parsed.documentIds)].sort((a, b) => a - b);
      return store.transaction(async tx => {
        // Lock documents in a stable order. A batch is wholly authorized or rolled back.
        const found = await tx.execute(sql`SELECT d.id FROM documents d
          WHERE d.id IN (${sql.join(ids.map(id => sql`${id}`), sql`,`)}) AND ${documentScope(actor)}
          ORDER BY d.id FOR UPDATE OF d`);
        if (found.rows.length !== ids.length) throw new DocumentFolderError(404, "One or more documents are unavailable");
        if (parsed.folderId !== null) {
          const folder = await tx.execute(sql`SELECT f.id FROM document_folders f WHERE f.id=${parsed.folderId}
            AND ${folderScope(actor)} FOR SHARE OF f`);
          if (!folder.rows.length) throw new DocumentFolderError(404, "Folder not found");
          await tx.execute(sql`INSERT INTO document_folder_items(document_id,folder_id,assigned_by,assigned_at)
            VALUES ${sql.join(ids.map(id => sql`(${id},${parsed.folderId},${actor.id},now())`), sql`, `)}
            ON CONFLICT(document_id) DO UPDATE SET folder_id=excluded.folder_id,assigned_by=excluded.assigned_by,assigned_at=excluded.assigned_at`);
        } else {
          await tx.execute(sql`DELETE FROM document_folder_items WHERE document_id IN (${sql.join(ids.map(id => sql`${id}`), sql`,`)})`);
        }
        await tx.insert(activities).values({ userId: actor.id, type: "document_filing_changed", entityType: "document_folder",
          entityId: parsed.folderId, description: `Filed ${ids.length} document(s) in ${parsed.folderId ?? "Unfiled"}; document IDs: ${ids.join(",")}` });
        return { success: true as const, moved: ids.length };
      });
    },
  };
}
