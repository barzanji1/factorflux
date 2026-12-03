import { test, mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { pool } from "../db";
import { serviceTicketInput, ticketDecision, ticketTotal } from "../../shared/service-tickets";
import {
  decideServiceTicket, ownServiceTicket, listServiceTickets, ticketReport,
  deliverTicketEmails, csvCell, type TicketActor,
} from "./serviceTickets";
import { registerServiceTicketRoutes } from "../routes/serviceTickets";

const broker: TicketActor = { role: "broker", id: "12", brokerId: 91 };
const staff: TicketActor = { role: "staff", id: "agent-test" };
function fixture(status = "pending_broker") {
  return { id: 7, ticket_number: "T-123", carrier_id: 42, broker_id: 91, submitted_by: 3,
    hours: "8.00", rate: "100.00", fuel_surcharge: "0.00", total: "800.00",
    original_hours: "8.00", original_rate: "100.00", original_total: "800.00",
    broker_name: "Fictional Broker", carrier_name: "Fictional Carrier", status,
    document_url: "private/key", document_name: "ticket.pdf", document_type: "application/pdf",
    created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
}
function fakeDatabase(initial = "pending_broker", funded = true) {
  let ticket: any = fixture(initial);
  const history: any[] = [], outbox: any[] = [], calls: string[] = [];
  const query = async (sql: string, p: any[] = []) => {
    calls.push(sql);
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [], rowCount: 0 };
    if (sql.includes("SELECT t.*")) return { rows: [ticket], rowCount: 1 };
    if (sql.startsWith("SELECT id,client_id")) return { rows: [{ id: 33, client_id: 42, broker_id: 91, funded_at: funded ? new Date() : null }] };
    if (sql.includes("FROM payouts")) return { rows: [{ id: 22, advance_paid_at: funded ? new Date() : null, advance_paid_by: funded ? "manager" : null, payment_status: funded ? "advance_paid" : "pending_advance" }] };
    if (sql.startsWith("UPDATE service_tickets")) {
      ticket = { ...ticket, status: p[1], hours: p[2] ?? ticket.hours, rate: p[3] ?? ticket.rate,
        fuel_surcharge: p[4] ?? ticket.fuel_surcharge, total: p[5] ?? ticket.total,
        edit_note: p[1] === "edited" ? p[6] : null, rejection_note: p[1] === "rejected" ? p[6] : null, funding_invoice_id: p[7] };
      return { rows: [ticket], rowCount: 1 };
    }
    if (sql.startsWith("INSERT INTO service_ticket_status_history")) { history.push(p); return { rows: [{ id: history.length }] }; }
    if (sql.includes("SELECT email FROM carrier_portal_users")) return { rows: [{ email: "fictional@example.test" }] };
    if (sql.startsWith("INSERT INTO service_ticket_email_outbox")) { outbox.push(p); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith("SELECT * FROM service_ticket_status_history")) return { rows: history };
    throw new Error(`Unexpected query: ${sql}`);
  };
  const q = mock.method(pool, "query", query);
  const c = mock.method(pool, "connect", async () => ({ query, release() {} }));
  return { history, outbox, calls, ticket: () => ticket, restore() { q.mock.restore(); c.mock.restore(); } };
}

test("ticket totals use exact cents with half-up rounding, including fuel", () => {
  assert.equal(ticketTotal(7.25, 110.11, 12.39), "810.69");
  assert.equal(ticketTotal(0.05, 0.10), "0.01");
  assert.equal(ticketTotal("8.00", "100.00", "25.50"), "825.50");
});
test("ticket inputs reject invalid dates, nonpositive amounts and required broker notes", () => {
  const base = { brokerId: 1, ticketNumber: "T", dateOfService: "2026-12-02", hours: 8, rate: 100 };
  assert.equal(serviceTicketInput.safeParse(base).success, true);
  for (const bad of [{ hours: 0 }, { hours: 1.001 }, { rate: Infinity }, { dateOfService: "2026-02-30" }])
    assert.equal(serviceTicketInput.safeParse({ ...base, ...bad }).success, false);
  assert.equal(ticketDecision.safeParse({ action: "reject", note: "  " }).success, false);
  assert.equal(ticketDecision.safeParse({ action: "edit", hours: 1, rate: 1, fuelSurcharge: -1, note: "x" }).success, false);
  assert.equal(ticketDecision.safeParse({ action: "edit", hours: 1, rate: 1, fuelSurcharge: 0, note: "" }).success, false);
});
test("approval appends history, does not email, and rejects a second response", async () => {
  const db = fakeDatabase();
  try {
    await decideServiceTicket(broker, 7, { action: "approve" });
    assert.equal(db.ticket().status, "approved"); assert.equal(db.history.length, 1); assert.equal(db.outbox.length, 0);
    await assert.rejects(decideServiceTicket(broker, 7, { action: "reject", note: "too late" }), /already acted/);
    assert.ok(db.calls.some(q => q.includes("FOR UPDATE OF t")));
  } finally { db.restore(); }
});
test("broker edits preserve originals and atomically queue the complete carrier email", async () => {
  const db = fakeDatabase();
  try {
    await decideServiceTicket(broker, 7, { action: "edit", hours: 7, rate: 110, fuelSurcharge: 25, note: "One hour removed; revised rate and fuel" });
    assert.equal(db.ticket().status, "edited"); assert.equal(db.ticket().total, "795.00");
    assert.equal(db.ticket().original_total, "800.00");
    assert.equal(db.outbox.length, 1); assert.match(db.outbox[0][2], /T-123 edited/);
    assert.match(db.outbox[0][3], /Original: 8.00 hours/); assert.match(db.outbox[0][3], /Updated: 7 hours/);
    assert.match(db.outbox[0][3], /total \$795.00/); assert.match(db.outbox[0][3], /One hour removed/);
    assert.ok(db.calls.indexOf("COMMIT") > db.calls.findIndex(q => q.startsWith("INSERT INTO service_ticket_email_outbox")));
  } finally { db.restore(); }
});
test("rejection emails the reason and can never be processed or later approved", async () => {
  const db = fakeDatabase();
  try {
    await decideServiceTicket(broker, 7, { action: "reject", note: "Unreadable physical ticket" });
    assert.equal(db.ticket().status, "rejected"); assert.match(db.outbox[0][3], /Unreadable physical ticket/);
    await assert.rejects(decideServiceTicket(staff, 7, { action: "process" }), /already acted/);
    await assert.rejects(decideServiceTicket(broker, 7, { action: "approve" }), /already acted/);
    assert.equal(db.history.length, 1);
  } finally { db.restore(); }
});
test("roles cannot perform each other's actions", async () => {
  const db = fakeDatabase();
  try {
    await assert.rejects(decideServiceTicket(staff, 7, { action: "approve" }), /not available/);
    await assert.rejects(decideServiceTicket(broker, 7, { action: "process" }), /not available/);
    assert.equal(db.history.length, 0);
  } finally { db.restore(); }
});
test("staff can process approved tickets and mark paid only after verified matching funding", async () => {
  const db = fakeDatabase("approved");
  try {
    await decideServiceTicket(staff, 7, { action: "process" });
    await decideServiceTicket(staff, 7, { action: "paid", invoiceId: 33 });
    assert.equal(db.ticket().status, "paid"); assert.equal(db.ticket().funding_invoice_id, 33);
    assert.equal(db.history.length, 2); assert.equal(db.outbox.length, 0);
    assert.equal(db.calls.some(q => /(?:INSERT INTO|UPDATE) (?:payouts|invoices)/.test(q)), false);
    await assert.rejects(decideServiceTicket(staff, 7, { action: "paid", invoiceId: 33 }), /already acted/);
  } finally { db.restore(); }
});
test("unverified funding cannot mark paid or emit history", async () => {
  const db = fakeDatabase("processing", false);
  try {
    await assert.rejects(decideServiceTicket(staff, 7, { action: "paid", invoiceId: 33 }), /completed, verified funding/);
    assert.equal(db.ticket().status, "processing"); assert.equal(db.history.length, 0);
    assert.ok(db.calls.includes("ROLLBACK"));
  } finally { db.restore(); }
});
test("ownership is enforced in SQL and private document keys never reach lists", async () => {
  const seen: Array<{ sql: string; values: any[] }> = [];
  const q = mock.method(pool, "query", async (sql: string, values: any[]) => {
    seen.push({ sql, values });
    return { rows: sql.includes("count(*)") ? [{ total: 1 }] : sql.includes("SELECT t.*") ? [fixture()] : [] };
  });
  try {
    const list = await listServiceTickets({ role: "carrier", id: "3", carrierId: 42 }, { search: "'; DROP", page: "1" });
    assert.equal((list.tickets[0] as any).document_url, undefined);
    assert.ok(seen.every(x => x.sql.includes("t.carrier_id=$1")));
    assert.ok(seen.some(x => x.values.includes("'; DROP")));
    seen.length = 0; await ownServiceTicket(broker, 7);
    assert.match(seen[0].sql, /t.broker_id=\$2/); assert.deepEqual(seen[0].values, [7, 91]);
  } finally { q.mock.restore(); }
});
test("broker reports scope ownership; aging explicitly excludes pending and rejected", async () => {
  const seen: string[] = [];
  const q = mock.method(pool, "query", async (sql: string) => { seen.push(sql); return { rows: [] }; });
  try {
    await ticketReport(broker, "aging");
    assert.match(seen[0], /t.broker_id=\$1/);
    assert.match(seen[0], /IN \('approved','edited','processing','paid'\)/);
    seen.length = 0; await ticketReport(broker, "history");
    assert.equal(seen[0].includes("AND t.status IN"), false);
    assert.equal(csvCell('=HYPERLINK("evil")').startsWith('"\'='), true);
    assert.equal(csvCell('a"b'), '"a""b"');
  } finally { q.mock.restore(); }
});
test("email worker locks jobs, uses idempotency and retains failed delivery", async () => {
  const updates: any[][] = [], calls: string[] = [];
  const query = async (sql: string, values: any[] = []) => {
    calls.push(sql);
    if (sql.startsWith("SELECT * FROM service_ticket_email_outbox")) return { rows: [{ id: 1, history_id: 44, recipient: "fake@example.test", subject: "T-123 edited", body: "reason" }] };
    if (sql.startsWith("UPDATE service_ticket_email_outbox")) updates.push(values);
    return { rows: [] };
  };
  const c = mock.method(pool, "connect", async () => ({ query, release() {} }));
  try {
    await deliverTicketEmails(async input => { assert.equal(input.idempotencyKey, "service-ticket-44"); return false; });
    assert.deepEqual(updates[0], [1, false]); assert.ok(calls.some(q => q.includes("FOR UPDATE SKIP LOCKED")));
  } finally { c.mock.restore(); }
});
test("HTTP ticket routes reject unauthenticated and cross-origin writes; assignments require manager", async () => {
  const app = express(); app.use(express.json());
  registerServiceTicketRoutes(app, "/api/service-tickets", (req: any, res, next) => {
    if (!req.get("X-Test-Role")) { res.status(401).json({ message: "Authentication required" }); return; }
    req.user = { id: "test", role: req.get("X-Test-Role") }; next();
  }, () => staff, "staff");
  const server = app.listen(0, "127.0.0.1");
  try {
    if (!server.listening) await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address() as import("node:net").AddressInfo;
    const url = `http://127.0.0.1:${address.port}/api/service-tickets`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(`${url}/assignments`, { headers: { "X-Test-Role": "employee" } })).status, 403);
    assert.equal((await fetch(`${url}/7/decision`, { method: "POST", headers: { "X-Test-Role": "employee", Origin: "https://evil.test", "Content-Type": "application/json" }, body: '{"action":"process"}' })).status, 403);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
test("missing ticket schema fails explicitly without leaking database errors", async () => {
  const app = express();
  registerServiceTicketRoutes(app, "/api/service-tickets", (req: any, _res, next) => {
    req.user = { id: "isolated", role: "admin" }; next();
  }, () => staff, "staff");
  const query = mock.method(pool, "query", async () => {
    throw Object.assign(new Error('relation "service_tickets" does not exist'), { code: "42P01" });
  });
  const logs: unknown[][] = [];
  const logging = mock.method(console, "error", (...args) => { logs.push(args); });
  const server = app.listen(0, "127.0.0.1");
  try {
    if (!server.listening) await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address() as import("node:net").AddressInfo;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/service-tickets`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.code, "SERVICE_TICKETS_SCHEMA_MISSING");
    assert(!JSON.stringify(body).includes('relation "'));
    assert(JSON.stringify(logs).includes("42P01"));
    assert(!JSON.stringify(logs).includes("does not exist"));
  } finally {
    query.mock.restore(); logging.mock.restore();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
