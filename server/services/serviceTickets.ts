import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, workerPool } from "../db";
import { serviceTicketInput, ticketDecision, ticketTotal } from "../../shared/service-tickets";
import { uploadDocumentToS3, deleteFromS3Strict, getSignedViewUrl, getSignedDownloadUrl } from "./s3Service";
import { sendEmail } from "../emailService";

export class TicketError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export type TicketActor = { role: "carrier" | "broker" | "staff"; id: string; carrierId?: number; brokerId?: number };
export async function ticketTransaction<T>(work: (tx: PoolClient) => Promise<T>, targetPool: typeof pool = pool) {
  const tx = await targetPool.connect();
  try { await tx.query("BEGIN"); const result = await work(tx); await tx.query("COMMIT"); return result; }
  catch (e) { await tx.query("ROLLBACK"); throw e; } finally { tx.release(); }
}
function scope(actor: TicketActor, params: unknown[]) {
  if (actor.role === "carrier") { params.push(actor.carrierId); return `t.carrier_id=$${params.length}`; }
  if (actor.role === "broker") { params.push(actor.brokerId); return `t.broker_id=$${params.length}`; }
  return "true";
}
const select = `SELECT t.*,c.name AS carrier_name,b.name AS broker_name FROM service_tickets t
  JOIN clients c ON c.id=t.carrier_id JOIN brokers b ON b.id=t.broker_id`;
function safeTicket(row: any, role?: TicketActor["role"]) {
  const { document_url: _key, document_name: _name, document_type: _type, ...safe } = row;
  if (safe.date_of_service instanceof Date) safe.date_of_service = safe.date_of_service.toISOString().slice(0, 10);
  if (role === "broker") {
    delete safe.funding_invoice_id;
  }
  return safe;
}
export async function ownServiceTicket(actor: TicketActor, id: number, tx: Pick<PoolClient, "query"> = pool, lock = false) {
  const params: unknown[] = [id];
  const row = (await tx.query(`${select} WHERE t.id=$1 AND ${scope(actor, params)}${lock ? " FOR UPDATE OF t" : ""}`, params)).rows[0];
  if (!row) throw new TicketError(404, "Ticket not found.");
  return row;
}
export async function listServiceTickets(actor: TicketActor, query: any) {
  const params: unknown[] = [];
  const filters = [scope(actor, params)];
  if (query.search) { params.push(String(query.search).slice(0, 100)); filters.push(`strpos(lower(t.ticket_number),lower($${params.length}))>0`); }
  if (query.status === "queue") filters.push("t.status IN ('approved','edited')");
  else if (query.status && query.status !== "all") {
    params.push(z.enum(["pending_broker", "approved", "edited", "rejected", "processing", "paid"]).parse(query.status));
    filters.push(`t.status=$${params.length}`);
  }
  const page = z.coerce.number().int().min(1).max(100000).default(1).parse(query.page);
  const where = filters.join(" AND ");
  const [count, rows, pending] = await Promise.all([
    pool.query(`SELECT count(*)::int AS total FROM service_tickets t WHERE ${where}`, params),
    pool.query(`${select} WHERE ${where} ORDER BY t.created_at DESC,t.id DESC LIMIT 15 OFFSET ${(page - 1) * 15}`, params),
    (() => { const p: unknown[] = []; return pool.query(`SELECT count(*)::int AS total FROM service_tickets t WHERE ${scope(actor, p)} AND t.status='pending_broker'`, p); })(),
  ]);
  return { tickets: rows.rows.map(row => safeTicket(row, actor.role)), total: count.rows[0].total, pendingCount: pending.rows[0].total, page, pageSize: 15 };
}
export async function serviceTicketDetail(actor: TicketActor, id: number) {
  const row = await ownServiceTicket(actor, id);
  const rawHistory = (await pool.query("SELECT * FROM service_ticket_status_history WHERE ticket_id=$1 ORDER BY id", [id])).rows;
  const history = actor.role === "broker"
    ? rawHistory.map((h: any) => {
        if (h.snapshot && typeof h.snapshot === "object") {
          const { fundingInvoiceId: _omit, ...safeSnap } = h.snapshot;
          return { ...h, snapshot: safeSnap };
        }
        return h;
      })
    : rawHistory;
  return { ...safeTicket(row, actor.role), history };
}
async function history(tx: PoolClient, row: any, actor: TicketActor, old: string | null, note?: string) {
  return (await tx.query(`INSERT INTO service_ticket_status_history(ticket_id,old_status,new_status,changed_by_user_id,changed_by_role,note,snapshot)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING id`, [row.id, old, row.status, actor.id, actor.role, note || null,
    JSON.stringify({ hours: row.hours, rate: row.rate, fuelSurcharge: row.fuel_surcharge, total: row.total, fundingInvoiceId: row.funding_invoice_id })])).rows[0].id;
}
export async function carrierTicketBrokers(carrierId: number) {
  return (await pool.query(`SELECT b.id,b.name FROM service_ticket_assignments a JOIN brokers b ON b.id=a.broker_id
    WHERE a.carrier_id=$1 AND a.active AND b.status='active' ORDER BY b.name`, [carrierId])).rows;
}
export async function submitServiceTicket(actor: TicketActor, input: unknown, file?: Express.Multer.File) {
  const value = serviceTicketInput.parse(input);
  if (actor.role !== "carrier" || !actor.carrierId) throw new TicketError(403, "Linked carrier access required.");
  if (!file) throw new TicketError(400, "Upload a physical ticket.");
  const pdf = file.buffer.subarray(0, 5).toString() === "%PDF-";
  const png = file.buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg = file.buffer[0] === 255 && file.buffer[1] === 216 && file.buffer[2] === 255;
  if (!(pdf && file.mimetype === "application/pdf" || png && file.mimetype === "image/png" || jpeg && file.mimetype === "image/jpeg"))
    throw new TicketError(400, "Upload a valid PDF, JPEG, or PNG.");
  const key = `service-tickets/${actor.carrierId}/${randomUUID()}`;
  let uploaded = false;
  try {
    return await ticketTransaction(async tx => {
      const assigned = (await tx.query(`SELECT a.carrier_id FROM service_ticket_assignments a JOIN brokers b ON b.id=a.broker_id
        WHERE a.carrier_id=$1 AND a.broker_id=$2 AND a.active AND b.status='active' FOR SHARE OF a,b`, [actor.carrierId, value.brokerId])).rows[0];
      if (!assigned) throw new TicketError(403, "This broker is not assigned to your carrier.");
      await uploadDocumentToS3(file, key); uploaded = true;
      const row = (await tx.query(`INSERT INTO service_tickets(ticket_number,carrier_id,broker_id,submitted_by,date_of_service,hours,rate,total,original_hours,original_rate,original_total,document_url,document_name,document_type)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [value.ticketNumber, actor.carrierId, value.brokerId, Number(actor.id), value.dateOfService, value.hours, value.rate, ticketTotal(value.hours, value.rate),
        key, file.originalname.replace(/[^\w.\- ]/g, "_").slice(0, 200), file.mimetype])).rows[0];
      await history(tx, row, actor, null);
      return safeTicket(row);
    });
  } catch (e: any) {
    if (uploaded) await deleteFromS3Strict(key).catch(async () => {
      await pool.query(`INSERT INTO s3_cleanup_queue(s3_key,reason,last_error)
        VALUES($1,'Service ticket upload compensation','S3_DELETE_FAILED')
        ON CONFLICT(s3_key) DO NOTHING`, [key]);
    });
    if (e.code === "23505") throw new TicketError(409, "This ticket number already exists for this carrier and broker.");
    throw e;
  }
}
export async function decideServiceTicket(actor: TicketActor, id: number, input: unknown) {
  const decision = ticketDecision.parse(input);
  await ticketTransaction(async tx => {
    const row = await ownServiceTicket(actor, id, tx, true);
    const brokerAction = ["approve", "edit", "reject"].includes(decision.action);
    if ((brokerAction && actor.role !== "broker") || (!brokerAction && actor.role !== "staff")) throw new TicketError(403, "This action is not available to your role.");
    if (brokerAction ? row.status !== "pending_broker" : decision.action === "process" ? !["approved", "edited"].includes(row.status) : row.status !== "processing")
      throw new TicketError(409, "The ticket was already acted on. Refresh to see its current status.");
    let invoiceId: number | null = null;
    if (decision.action === "paid") {
      // Read-only verification: preserve the financial workflow's invoice→payout lock order.
      const inv = (await tx.query("SELECT id,client_id,broker_id,funded_at FROM invoices WHERE id=$1 FOR UPDATE", [decision.invoiceId])).rows[0];
      const payouts = (await tx.query(`SELECT id,advance_paid_at,advance_paid_by,payment_status FROM payouts WHERE invoice_id=$1 FOR UPDATE`, [decision.invoiceId])).rows;
      if (!inv || inv.client_id !== row.carrier_id || inv.broker_id !== row.broker_id || !inv.funded_at || !payouts.some(p =>
        p.advance_paid_at && p.advance_paid_by && ["advance_paid", "reserve_pending", "reserve_released", "complete"].includes(p.payment_status)))
        throw new TicketError(409, "Link a matching carrier/broker invoice with completed, verified funding. This action cannot initiate payment.");
      invoiceId = inv.id;
    }
    const status = ({ approve: "approved", edit: "edited", reject: "rejected", process: "processing", paid: "paid" } as const)[decision.action];
    const note = "note" in decision ? decision.note : null;
    const edit = decision.action === "edit" ? decision : null;
    const updated = (await tx.query(`UPDATE service_tickets SET status=$2::text,updated_at=now(),
      hours=COALESCE($3,hours),rate=COALESCE($4,rate),fuel_surcharge=COALESCE($5,fuel_surcharge),total=COALESCE($6,total),
      edit_note=CASE WHEN $2='edited' THEN $7 ELSE edit_note END,rejection_note=CASE WHEN $2='rejected' THEN $7 ELSE rejection_note END,
      funding_invoice_id=COALESCE($8,funding_invoice_id) WHERE id=$1 RETURNING *`,
    [id, status, edit?.hours ?? null, edit?.rate ?? null, edit?.fuelSurcharge ?? null, edit ? ticketTotal(edit.hours, edit.rate, edit.fuelSurcharge) : null, note, invoiceId])).rows[0];
    const eventId = await history(tx, updated, actor, row.status, note || undefined);
    if (edit || decision.action === "reject") {
      const recipient = (await tx.query("SELECT email FROM carrier_portal_users WHERE id=$1", [row.submitted_by])).rows[0]?.email;
      if (!recipient) throw new TicketError(409, "Carrier notification address is missing.");
      const body = edit
        ? `Ticket ${row.ticket_number} was edited by ${row.broker_name}.\nOriginal: ${row.original_hours} hours × $${row.original_rate}, fuel $0.00, total $${row.original_total}.\nUpdated: ${updated.hours} hours × $${updated.rate}, fuel $${updated.fuel_surcharge}, total $${updated.total}.\nBroker note: ${note}`
        : `Ticket ${row.ticket_number} was rejected by ${row.broker_name}.\nReason: ${note}`;
      await tx.query("INSERT INTO service_ticket_email_outbox(history_id,recipient,subject,body) VALUES($1,$2,$3,$4)",
        [eventId, recipient, `Trucking Pros Financial — Ticket ${row.ticket_number} ${status}`, body]);
    }
  });
  return serviceTicketDetail(actor, id);
}
export async function ticketDocument(actor: TicketActor, id: number, download: boolean) {
  const row = await ownServiceTicket(actor, id);
  return download ? getSignedDownloadUrl(row.document_url, row.document_name, 300) : getSignedViewUrl(row.document_url);
}

// DB locking and provider idempotency protect concurrent instances and retries.
export async function deliverTicketEmails(send = sendEmail, targetPool: typeof pool = pool) {
  return ticketTransaction(async tx => {
    const jobs = (await tx.query(`SELECT * FROM service_ticket_email_outbox WHERE sent_at IS NULL AND next_attempt_at<=now()
      ORDER BY id LIMIT 5 FOR UPDATE SKIP LOCKED`)).rows;
    for (const job of jobs) {
      let sent = false;
      try { sent = await send({ to: job.recipient, subject: job.subject, text: job.body,
        idempotencyKey: `service-ticket-${job.history_id}`, emailLog: { templateName: "service_ticket_decision" } }); }
      catch { /* Retain and retry; never roll back the broker's committed response. */ }
      await tx.query(`UPDATE service_ticket_email_outbox SET attempts=attempts+1,sent_at=CASE WHEN $2 THEN now() ELSE NULL END,
        next_attempt_at=now()+make_interval(secs=>LEAST(3600,30*power(2,LEAST(attempts,7)))::int) WHERE id=$1`, [job.id, sent]);
    }
    return jobs.length;
  }, targetPool);
}
let ticketWorkerStarted = false;
export function startServiceTicketEmailWorker() {
  if (ticketWorkerStarted) return () => {};
  ticketWorkerStarted = true;
  let busy = false;
  const run = async () => { if (busy) return; busy = true; try { await deliverTicketEmails(sendEmail, workerPool); } catch { console.error("[serviceTickets] Email queue unavailable; retained for retry."); } finally { busy = false; } };
  const timer = setInterval(() => void run(), 30_000); timer.unref();
  const stop = () => { clearInterval(timer); ticketWorkerStarted = false; };
  import("./runtimeObservability")
    .then(m => m.registerBackgroundStopper("serviceTicketEmailWorker", stop))
    .catch(() => {});
  return stop;
}

export function csvCell(value: unknown) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}
export async function ticketReport(actor: TicketActor, kind: "aging" | "history") {
  const params: unknown[] = [];
  const rows = (await pool.query(`${select} WHERE ${scope(actor, params)}
    ${kind === "aging" ? "AND t.status IN ('approved','edited','processing','paid')" : ""}
    ORDER BY t.created_at,t.id`, params)).rows;
  const lines = [["Ticket number","Carrier","Broker","Service date","Submitted","Status","Hours","Rate","Fuel","Total","Original hours","Original rate","Original total","Edit note","Rejection note","Action history","Age days","Outstanding amount"].map(csvCell).join(",")];
  for (const row of rows) {
    const events = kind === "history" ? (await pool.query("SELECT old_status,new_status,changed_by_user_id,changed_by_role,note,created_at FROM service_ticket_status_history WHERE ticket_id=$1 ORDER BY id", [row.id])).rows : [];
    lines.push([row.ticket_number,row.carrier_name,row.broker_name,row.date_of_service,row.created_at,row.status,row.hours,row.rate,row.fuel_surcharge,row.total,
      row.original_hours,row.original_rate,row.original_total,row.edit_note,row.rejection_note,JSON.stringify(events),
      Math.max(0,Math.floor((Date.now()-new Date(row.created_at).getTime())/86400000)),row.status==="paid"?"0.00":row.total].map(csvCell).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}
