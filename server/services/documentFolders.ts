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
  sort: z.enum(["name", "newest"]).default("name"),
  parentId: z.coerce.number().int().positive().nullable().default(null),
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
  ? sql`(EXISTS (SELECT 1 FROM invoices owned WHERE owned.id=d.invoice_id AND owned.submitted_by=${actor.id}) OR (d.invoice_id IS NULL AND d.uploaded_by=${actor.id}))`
  : sql`true`;
const folderScope = (actor: Actor) => actor.role === "employee" ? sql`(
  EXISTS (
    WITH RECURSIVE descendants(id) AS (
      SELECT f.id UNION SELECT child.id FROM document_folders child JOIN descendants p ON child.parent_id=p.id
    ) SELECT 1 FROM document_folders accessible WHERE accessible.id IN (SELECT id FROM descendants)
    AND (accessible.created_by=${actor.id} OR EXISTS (
      SELECT 1 FROM document_folder_items access_item JOIN documents d ON d.id=access_item.document_id
      WHERE access_item.folder_id=accessible.id AND ${documentScope(actor)}
    ))
  ))` : sql`true`;
const mutationFolder = (row: typeof documentFolders.$inferSelect, actor: Actor): DocumentFolder => ({
  id: row.id, parentId: row.parentId, name: row.name, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  fileCount: 0, sizeBytes: 0, canRename: actor.role !== "employee" || row.createdBy === actor.id,
});
const parentSchema = z.number().int().positive().nullable().default(null);
async function checkParent(tx: any, actor: Actor, parentId: number | null) {
  if (parentId === null) return;
  const found = await tx.execute(sql`SELECT f.id,f.created_by FROM document_folders f WHERE f.id=${parentId} AND ${folderScope(actor)} FOR SHARE OF f`);
  if (!found.rows[0]) throw new DocumentFolderError(404, "The destination folder is unavailable. Refresh folders and choose another location.");
  if (actor.role === "employee" && found.rows[0].created_by !== actor.id)
    throw new DocumentFolderError(403, "Only the folder creator or a manager can add subfolders here.");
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
          SELECT id,name,parent_id,0 depth FROM document_folders WHERE id=${f.parentId}
          UNION ALL SELECT f.id,f.name,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE p.depth<32
        ) SELECT id,name FROM path ORDER BY depth DESC`)).rows as any;
      }
      const term = `%${f.q.replace(/[\\%_]/g, "\\$&")}%`;
      const order = f.sort === "newest" ? sql`"createdAt" DESC, id DESC` : sql`lower(name), id`;
      const result = await store.execute(sql`
        WITH visible_documents AS MATERIALIZED (
          SELECT d.id, greatest(coalesce(d.compressed_size,d.size,0),0)::bigint AS bytes
          FROM documents d WHERE ${documentScope(actor)}
        ), summaries AS (
          SELECT f.id, f.name,f.parent_id AS "parentId", f.created_at AT TIME ZONE 'UTC' AS "createdAt",
            f.updated_at AT TIME ZONE 'UTC' AS "updatedAt",
            count(d.id)::int AS "fileCount", coalesce(sum(d.bytes),0)::bigint AS "sizeBytes",
            (SELECT count(*)::int FROM document_folders sub WHERE sub.parent_id=f.id)::int AS "subfolderCount",
            (${actor.role !== "employee"} OR coalesce(f.created_by=${actor.id},false)) AS "canRename"
          FROM document_folders f
          LEFT JOIN document_folder_items item ON item.folder_id=f.id
          LEFT JOIN visible_documents d ON d.id=item.document_id
          WHERE ${folderScope(actor)}
            AND (${f.all === "true"} OR f.parent_id IS NOT DISTINCT FROM ${f.parentId}::int)
          GROUP BY f.id
        ), filtered AS (
          SELECT * FROM summaries WHERE name ILIKE ${term}
        ), page AS (
          SELECT * FROM filtered ORDER BY ${order} LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}
        )
        SELECT coalesce((SELECT jsonb_agg(page ORDER BY ${order}) FROM page),'[]'::jsonb) AS folders,
          (SELECT count(*)::int FROM filtered) AS total,
          jsonb_build_object(
            'all',jsonb_build_object('fileCount',(SELECT count(*)::int FROM visible_documents),
              'sizeBytes',(SELECT coalesce(sum(bytes),0)::bigint FROM visible_documents)),
            'unfiled',jsonb_build_object(
              'fileCount',(SELECT count(*)::int FROM visible_documents d WHERE NOT EXISTS (SELECT 1 FROM document_folder_items x WHERE x.document_id=d.id)),
              'sizeBytes',(SELECT coalesce(sum(bytes),0)::bigint FROM visible_documents d WHERE NOT EXISTS (SELECT 1 FROM document_folder_items x WHERE x.document_id=d.id)))
          ) AS summary`);
      const row = result.rows[0] as unknown as Pick<DocumentFoldersResponse, "folders" | "total" | "summary">;
      return { ...row, breadcrumbs, page: f.page, pageSize: f.limit };
    },
    async create(actor: Actor, input: unknown): Promise<DocumentFolder> {
      staff(actor);
      const { name, parentId } = z.object({ name: nameSchema, parentId: parentSchema }).strict().parse(input);
      return store.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(734901229)`);
        await checkParent(tx, actor, parentId);
        const depth = parentId === null ? 0 : Number((await tx.execute(sql`WITH RECURSIVE path AS (
          SELECT id,parent_id,1 depth FROM document_folders WHERE id=${parentId}
          UNION ALL SELECT f.id,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE p.depth<33
        ) SELECT max(depth) AS depth FROM path`)).rows[0]?.depth);
        if (depth >= 32) throw new DocumentFolderError(400, "Folders support up to 32 levels. Choose a shallower destination.");
        const [row] = await tx.insert(documentFolders).values({ name, parentId, createdBy: actor.id }).returning();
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
            SELECT id,parent_id,1 depth FROM document_folders WHERE id=${parentId}
            UNION ALL SELECT f.id,f.parent_id,p.depth+1 FROM document_folders f JOIN path p ON p.parent_id=f.id WHERE p.depth<33
          ), children AS (
            SELECT id,1 depth FROM document_folders WHERE id=${id}
            UNION ALL SELECT f.id,p.depth+1 FROM document_folders f JOIN children p ON f.parent_id=p.id WHERE p.depth<33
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
