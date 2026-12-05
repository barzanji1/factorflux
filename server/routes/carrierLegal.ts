import type { Express, RequestHandler } from "express";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { createLegalReview, legalHistory, legalPacketRecord, listLegalReviews, updateLegalReview, type LegalActor } from "../services/carrierLegal";

const id = z.coerce.number().int().positive();
const page = z.coerce.number().int().min(1).max(100000).default(1);
const caseId = z.string().uuid();
const wrap = (fn: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  try { await fn(req, res); } catch (error: any) {
    const status = error instanceof z.ZodError ? 400 : Number(error.status) || 500;
    res.status(status).json({ message: error instanceof z.ZodError ? error.issues[0]?.message : status < 500 ? error.message : "Legal review could not be saved or loaded. No external filing was attempted." });
  }
};
export function registerCarrierLegalRoutes(app: Express, deps: { requireAuth: RequestHandler; requireCarriers: RequestHandler; privileged: (req: any) => boolean }) {
  const secure = [deps.requireAuth, deps.requireCarriers];
  const actor = (req: any): LegalActor => ({ id: req.user.id, name: [req.user.firstName, req.user.lastName].filter(Boolean).join(" ") || req.user.name || "Staff member", privileged: deps.privileged(req) });
  const base = "/api/clients/:id/legal-reviews";
  app.get(base, ...secure, wrap(async (req, res) => res.json(await listLegalReviews(id.parse(req.params.id), actor(req), req.query.kind || "ucc", page.parse(req.query.page)))));
  app.post(base, ...secure, wrap(async (req, res) => {
    const input = z.object({ record: z.unknown() }).strict().parse(req.body);
    res.status(201).json({ record: await createLegalReview(id.parse(req.params.id), actor(req), input.record) });
  }));
  app.post(`${base}/search`, ...secure, wrap(async (req, res) => {
    await listLegalReviews(id.parse(req.params.id), actor(req), req.body?.kind || "ucc");
    res.status(503).json({ message: "External search provider is not configured. No search was performed, no result was verified and no charges were incurred. Use the official state directory and record evidence manually." });
  }));
  app.patch(`${base}/:caseId`, ...secure, wrap(async (req, res) => res.json({ record: await updateLegalReview(id.parse(req.params.id), caseId.parse(req.params.caseId), actor(req), req.body) })));
  app.get(`${base}/:caseId/history`, ...secure, wrap(async (req, res) => res.json(await legalHistory(id.parse(req.params.id), caseId.parse(req.params.caseId), actor(req), page.parse(req.query.page)))));
  app.get(`${base}/:caseId/packet`, ...secure, wrap(async (req, res) => {
    const record = await legalPacketRecord(id.parse(req.params.id), caseId.parse(req.params.caseId), actor(req));
    const doc = new PDFDocument({ margin: 48 });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="carrier-review-${record.id}.pdf"`);
    doc.pipe(res);
    doc.fontSize(18).text("Trucking Pros Financial");
    doc.fontSize(14).text(`${record.type.replaceAll("_", " ").toUpperCase()} — PREPARATION / REVIEW PACKET`);
    doc.moveDown().fontSize(10).fillColor("#a03030").text("NOT FILED. Not an official state form, legal opinion, lien clearance or certificate of good standing. All information is staff-entered and not independently verified. Approval does not submit a legal filing.");
    doc.fillColor("#111111").moveDown();
    for (const [key, value] of Object.entries(record)) {
      if (value === "" || value == null) continue;
      doc.fontSize(10).text(`${key}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`, { paragraphGap: 5 });
    }
    doc.end();
  }));
}
