import type { Express, RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db";
import {
  TicketError, type TicketActor, listServiceTickets, serviceTicketDetail, submitServiceTicket,
  decideServiceTicket, carrierTicketBrokers, ticketDocument, ticketReport,
} from "../services/serviceTickets";

const id = z.coerce.number().int().positive();
const wrap = (fn: (req: any, res: any) => Promise<unknown>): RequestHandler => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error instanceof z.ZodError) { res.status(400).json({ message: error.issues[0]?.message || "Invalid ticket data." }); return; }
    if (error instanceof TicketError) { res.status(error.status).json({ message: error.message }); return; }
    if (error instanceof multer.MulterError) { res.status(400).json({ message: "Upload one PDF, JPEG, or PNG up to 15 MB." }); return; }
    const databaseError = error as { code?: unknown; message?: unknown };
    const code = typeof databaseError.code === "string" && /^[A-Z0-9]{5}$/.test(databaseError.code)
      ? databaseError.code : "UNKNOWN";
    // Preserve actionable SQLSTATE without logging SQL text, ticket data, or
    // provider errors. Do not pretend an uninstalled workflow is an empty list.
    console.error("[serviceTickets] Request failed:", JSON.stringify({ code }));
    if (code === "42P01" && typeof databaseError.message === "string"
      && /relation "(?:public\.)?service_ticket(?:s|_assignments|_status_history|_email_outbox)" does not exist/.test(databaseError.message)) {
      res.setHeader("Retry-After", "60");
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({ code: "SERVICE_TICKETS_SCHEMA_MISSING",
        message: "Service Tickets is unavailable because its database migration has not been installed. Contact an administrator." });
      return;
    }
    res.status(500).json({ message: "Unable to complete the service ticket request." });
  }
};
const sameOrigin: RequestHandler = (req, res, next) => {
  if (["GET", "HEAD"].includes(req.method)) return next();
  let mismatch = req.get("sec-fetch-site") === "cross-site";
  if (req.get("origin")) {
    try { mismatch ||= new URL(req.get("origin")!).host !== req.get("host"); } catch { mismatch = true; }
  }
  if (mismatch) { res.status(403).json({ message: "Cross-site requests are not allowed." }); return; }
  next();
};
export function registerServiceTicketRoutes(app: Express, base: string, auth: RequestHandler, actor: (req: any) => TicketActor, role: TicketActor["role"]) {
  app.use(base, (_req, res, next) => { res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }); next(); });
  const secure = [auth, sameOrigin];
  if (role === "carrier") {
    app.get(`${base}/brokers`, ...secure, wrap(async (req, res) => res.json(await carrierTicketBrokers(actor(req).carrierId!))));
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 5, parts: 7 } }).single("file");
    app.post(base, ...secure, wrap(async (req, res) => {
      await new Promise<void>((resolve, reject) => upload(req, res, error => error ? reject(error) : resolve()));
      res.status(201).json(await submitServiceTicket(actor(req), req.body, req.file));
    }));
  }
  if (role === "broker") {
    for (const kind of ["aging", "history"] as const) app.get(`${base}/reports/${kind}`, ...secure, wrap(async (req, res) => {
      res.type("text/csv").set("Content-Disposition", `attachment; filename="tickets-${kind}.csv"`).send(await ticketReport(actor(req), kind));
    }));
  }
  if (role === "staff") {
    const assignmentAdmin: RequestHandler = (req: any, res, next) => {
      if (!["admin", "manager"].includes(req.user?.role)) { res.status(403).json({ message: "Manager or admin access required to manage assignments." }); return; }
      next();
    };
    app.get(`${base}/assignments`, ...secure, assignmentAdmin, wrap(async (req, res) => {
      const q = z.string().max(100).default("").parse(req.query.search);
      res.json((await pool.query(`SELECT a.*,c.name AS carrier_name,b.name AS broker_name FROM service_ticket_assignments a
        JOIN clients c ON c.id=a.carrier_id JOIN brokers b ON b.id=a.broker_id
        WHERE strpos(lower(c.name||' '||b.name),lower($1))>0 ORDER BY a.updated_at DESC LIMIT 100`, [q])).rows);
    }));
    app.get(`${base}/assignment-options`, ...secure, assignmentAdmin, wrap(async (req, res) => {
      const q = z.string().trim().min(2).max(100).parse(req.query.search);
      const kind = z.enum(["carriers", "brokers"]).parse(req.query.kind);
      const table = kind === "carriers" ? "clients" : "brokers";
      res.json((await pool.query(`SELECT id,name FROM ${table} WHERE status='active' AND strpos(lower(name),lower($1))>0 ORDER BY name LIMIT 15`, [q])).rows);
    }));
    app.post(`${base}/assignments`, ...secure, assignmentAdmin, wrap(async (req, res) => {
      const data = z.object({ carrierId: id, brokerId: id, active: z.boolean() }).strict().parse(req.body);
      const exists = await pool.query("SELECT c.id FROM clients c CROSS JOIN brokers b WHERE c.id=$1 AND b.id=$2 AND c.status='active' AND b.status='active'", [data.carrierId, data.brokerId]);
      if (!exists.rowCount) throw new TicketError(400, "Choose an active carrier and broker.");
      res.json((await pool.query(`INSERT INTO service_ticket_assignments(carrier_id,broker_id,active,assigned_by) VALUES($1,$2,$3,$4)
        ON CONFLICT(carrier_id,broker_id) DO UPDATE SET active=EXCLUDED.active,assigned_by=EXCLUDED.assigned_by,updated_at=now() RETURNING *`,
      [data.carrierId, data.brokerId, data.active, actor(req).id])).rows[0]);
    }));
    app.get(`${base}/:id/funded-invoices`, ...secure, wrap(async (req, res) => {
      const ticket = await serviceTicketDetail(actor(req), id.parse(req.params.id));
      res.json((await pool.query(`SELECT DISTINCT i.id,i.invoice_number,i.carrier_invoice_number,p.advance_paid_at FROM invoices i JOIN payouts p ON p.invoice_id=i.id
        WHERE i.client_id=$1 AND i.broker_id=$2 AND i.funded_at IS NOT NULL AND p.advance_paid_at IS NOT NULL AND p.advance_paid_by IS NOT NULL
        AND p.payment_status IN ('advance_paid','reserve_pending','reserve_released','complete') ORDER BY i.id DESC LIMIT 100`, [ticket.carrier_id, ticket.broker_id])).rows);
    }));
  }
  app.get(base, ...secure, wrap(async (req, res) => res.json(await listServiceTickets(actor(req), req.query))));
  app.get(`${base}/:id`, ...secure, wrap(async (req, res) => res.json(await serviceTicketDetail(actor(req), id.parse(req.params.id)))));
  app.get(`${base}/:id/document`, ...secure, wrap(async (req, res) => res.redirect(302, await ticketDocument(actor(req), id.parse(req.params.id), req.query.download === "1"))));
  if (role !== "carrier") app.post(`${base}/:id/decision`, ...secure, wrap(async (req, res) =>
    res.json(await decideServiceTicket(actor(req), id.parse(req.params.id), req.body))));
}
