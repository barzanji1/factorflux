import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { authenticateCurrentUser } from "../middleware/requirePermission";
import { createDocumentFolderService, DocumentFolderError } from "../services/documentFolders";

export function registerDocumentFolderRoutes(
  app: Express,
  service = createDocumentFolderService(),
  authenticate: RequestHandler = authenticateCurrentUser,
) {
  const wrap = (action: (req: any) => Promise<unknown>, status = 200): RequestHandler => async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.status(status).json(await action(req)); }
    catch (error: any) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: error.issues[0]?.message ?? "Invalid folder request" });
      if (error instanceof DocumentFolderError) return res.status(error.status).json({ message: error.message });
      if (error?.code === "23505" || error?.cause?.code === "23505") return res.status(409).json({ message: "You already have a folder with that name." });
      const code = error?.code ?? error?.cause?.code;
      if (["42P01", "42703", "23502", "42501"].includes(code)) return res.status(503).json({
        message: "Document folders need a database setup update. Your documents are unchanged. Ask an administrator to apply the document-folder migration.",
        code: "DOCUMENT_FOLDER_SETUP_REQUIRED",
      });
      if (["40001", "40P01", "55P03", "08006", "57P01"].includes(code))
        return res.status(503).json({ message: "Folder storage is temporarily busy. No partial filing changes were saved. Retry in a moment." });
      console.error("Document folder operation failed", { code: error?.code ?? error?.cause?.code ?? "unknown" });
      res.status(500).json({ message: "Document filing could not be completed. Please retry." });
    }
  };
  const id = (req: any) => z.coerce.number().int().positive().parse(req.params.id);
  app.get("/api/document-folders", authenticate, wrap(req => service.list(req.user, req.query)));
  app.post("/api/document-folders", authenticate, wrap(req => service.create(req.user, req.body), 201));
  app.patch("/api/document-folders/:id", authenticate, wrap(req => service.rename(req.user, id(req), req.body)));
  app.delete("/api/document-folders/:id", authenticate, wrap(req => service.delete(req.user, id(req))));
  app.post("/api/document-folders/:id/move", authenticate, wrap(req => service.moveFolder(req.user, id(req), req.body)));
  app.post("/api/document-folders/move", authenticate, wrap(req => service.move(req.user, req.body)));
}
