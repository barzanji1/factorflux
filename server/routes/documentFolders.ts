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
      console.error("Document folder operation failed", { code: error?.code ?? error?.cause?.code ?? "unknown" });
      res.status(500).json({ message: "Document filing could not be completed. Please retry." });
    }
  };
  const id = (req: any) => z.coerce.number().int().positive().parse(req.params.id);
  app.get("/api/document-folders", authenticate, wrap(req => service.list(req.user, req.query)));
  app.post("/api/document-folders", authenticate, wrap(req => service.create(req.user, req.body), 201));
  app.patch("/api/document-folders/:id", authenticate, wrap(req => service.rename(req.user, id(req), req.body)));
  app.post("/api/document-folders/move", authenticate, wrap(req => service.move(req.user, req.body)));
}
