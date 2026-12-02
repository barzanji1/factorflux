import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import { pool } from "../db";
import { carrierTicketBrokers, submitServiceTicket, decideServiceTicket, serviceTicketDetail, listServiceTickets, ticketDocument, ticketReport, type TicketActor } from "./serviceTickets";
import { deleteFromS3Strict } from "./s3Service";

test("real database: service ticket lifecycle, private S3 paperwork, role isolation, retained rejection, funding and audit (rollback; no emails)", { timeout: 120_000 }, async () => {
  const connection = await pool.connect();
  await connection.query("BEGIN");
  let depth = 0;
  const query = async (sql: any, values?: any[]) => {
    const text = typeof sql === "string" ? sql : sql.text;
    if (text === "BEGIN") return connection.query(`SAVEPOINT ticket_test_${++depth}`);
    if (text === "COMMIT") return connection.query(`RELEASE SAVEPOINT ticket_test_${depth--}`);
    if (text === "ROLLBACK") {
      await connection.query(`ROLLBACK TO SAVEPOINT ticket_test_${depth}`);
      return connection.query(`RELEASE SAVEPOINT ticket_test_${depth--}`);
    }
    return connection.query(sql, values);
  };
  const q = mock.method(pool, "query", query);
  const c = mock.method(pool, "connect", async () => ({ query, release() {} }));
  const suffix = randomUUID().slice(0, 8);
  const admin = `ticket-admin-${suffix}`;
  const keys: string[] = [];
  const retained = async (sql: string, args: unknown[], pattern: RegExp) => {
    await connection.query("SAVEPOINT expected_ticket_failure");
    await assert.rejects(connection.query(sql, args), pattern);
    await connection.query("ROLLBACK TO SAVEPOINT expected_ticket_failure");
  };
  try {
    await query("INSERT INTO users(id,email,first_name,role,status,is_test_account) VALUES($1,$2,'Fictional Service Ticket Admin','admin','active',true)", [admin, `${admin}@example.test`]);
    const carrier = (await query("INSERT INTO clients(name,email,mc_number,status) VALUES($1,$2,$3,'active') RETURNING id", [`Fictional Service Carrier ${suffix}`, `carrier-${suffix}@example.test`, `T${suffix}`])).rows[0].id;
    const otherCarrier = (await query("INSERT INTO clients(name,email,mc_number,status) VALUES($1,$2,$3,'active') RETURNING id", [`Fictional Other Carrier ${suffix}`, `other-${suffix}@example.test`, `O${suffix}`])).rows[0].id;
    const brokerId = (await query("INSERT INTO brokers(name,email,mc_number,status,contact_person,phone) VALUES($1,$2,$3,'active','Fictional Contact','5550101111') RETURNING id", [`Fictional Service Broker ${suffix}`, `broker-${suffix}@example.test`, `B${suffix}`])).rows[0].id;
    const otherBroker = (await query("INSERT INTO brokers(name,email,mc_number,status,contact_person,phone) VALUES($1,$2,$3,'active','Fictional Contact','5550101112') RETURNING id", [`Fictional Other Broker ${suffix}`, `broker-other-${suffix}@example.test`, `C${suffix}`])).rows[0].id;
    const portalId = (await query(`INSERT INTO carrier_portal_users(email,password_hash,company_name,carrier_id,status,client_email_verified_at)
      VALUES($1,'not-a-login-password','Fictional Service Carrier',$2,'active',now()) RETURNING id`, [`carrier-${suffix}@example.test`, carrier])).rows[0].id;
    await query("INSERT INTO service_ticket_assignments(carrier_id,broker_id,assigned_by) VALUES($1,$2,$3)", [carrier, brokerId, admin]);
    const carrierActor: TicketActor = { role: "carrier", id: String(portalId), carrierId: carrier };
    const brokerActor: TicketActor = { role: "broker", id: "fictional-broker-contact", brokerId };
    const staffActor: TicketActor = { role: "staff", id: admin };
    assert.equal((await carrierTicketBrokers(carrier)).some(b => b.id === brokerId), true);
    assert.equal((await carrierTicketBrokers(otherCarrier)).length, 0);
    const pdf = new PDFDocument(); const chunks: Buffer[] = [];
    const bufferPromise = new Promise<Buffer>((resolve, reject) => { pdf.on("data", b => chunks.push(b)); pdf.on("end", () => resolve(Buffer.concat(chunks))); pdf.on("error", reject); });
    pdf.text("Fictional physical service ticket for isolated rollback verification."); pdf.end();
    const buffer = await bufferPromise;
    const file = () => ({ buffer: Buffer.from(buffer), size: buffer.length, originalname: "physical-ticket.pdf", mimetype: "application/pdf" }) as Express.Multer.File;
    const input = (number: string) => ({ brokerId, ticketNumber: `TEST-${suffix}-${number}`, dateOfService: "2026-12-02", hours: 8, rate: 100 });
    const make = async (number: string) => {
      const ticket = await submitServiceTicket(carrierActor, input(number), file());
      keys.push((await query("SELECT document_url FROM service_tickets WHERE id=$1", [ticket.id])).rows[0].document_url);
      return ticket;
    };
    const approved = await make("APPROVE");
    assert.equal(approved.status, "pending_broker"); assert.equal(approved.total, "800.00"); assert.equal(approved.date_of_service, "2026-12-02");
    assert.equal((approved as any).document_url, undefined);
    assert.ok((await listServiceTickets(brokerActor, { search: suffix })).tickets.some(t => t.id === approved.id));
    assert.equal((await listServiceTickets({ ...carrierActor, carrierId: otherCarrier }, { search: suffix })).total, 0);
    await assert.rejects(serviceTicketDetail({ ...brokerActor, brokerId: otherBroker }, approved.id), /not found/);
    await assert.rejects(ticketDocument({ ...carrierActor, carrierId: otherCarrier }, approved.id, false), /not found/);
    assert.match(await ticketDocument(carrierActor, approved.id, true), /^https:/);
    await assert.rejects(submitServiceTicket(carrierActor, { ...input("UNASSIGNED"), brokerId: otherBroker }, file()), /not assigned/);
    await decideServiceTicket(brokerActor, approved.id, { action: "approve" });
    await assert.rejects(decideServiceTicket(brokerActor, approved.id, { action: "reject", note: "late answer" }), /already acted/);
    assert.equal((await query("SELECT count(*)::int AS n FROM service_ticket_email_outbox o JOIN service_ticket_status_history h ON h.id=o.history_id WHERE h.ticket_id=$1", [approved.id])).rows[0].n, 0);
    assert.ok((await listServiceTickets(staffActor, { status: "queue", search: suffix })).tickets.some(t => t.id === approved.id));
    await decideServiceTicket(staffActor, approved.id, { action: "process" });
    const inv = (await query(`INSERT INTO invoices(invoice_number,client_id,broker_id,load_id,amount,status)
      VALUES($1,$2,$3,NULL,800,'funded') RETURNING id`, [`INV-SERVICE-${suffix}`, carrier, brokerId])).rows[0].id;
    await assert.rejects(decideServiceTicket(staffActor, approved.id, { action: "paid", invoiceId: inv }), /completed, verified/);
    await query("UPDATE invoices SET funded_at=now() WHERE id=$1", [inv]);
    await query(`INSERT INTO payouts(invoice_id,client_id,invoice_amount,advance_rate,fee_rate,advance_amount,fee_amount,reserve_amount,net_payout,
      payment_status,advance_paid_at,advance_paid_by) VALUES($1,$2,800,90,2,720,16,80,704,'advance_paid',now(),$3)`, [inv, carrier, admin]);
    const paid = await decideServiceTicket(staffActor, approved.id, { action: "paid", invoiceId: inv });
    assert.equal(paid.status, "paid"); assert.equal(paid.funding_invoice_id, inv); assert.equal(paid.history.length, 4);
    const edited = await make("EDIT");
    await decideServiceTicket(brokerActor, edited.id, { action: "edit", hours: 7, rate: 110, fuelSurcharge: 25, note: "Corrected hours and fuel" });
    const changed = await serviceTicketDetail(carrierActor, edited.id);
    assert.equal(changed.original_total, "800.00"); assert.equal(changed.total, "795.00"); assert.equal(changed.edit_note, "Corrected hours and fuel");
    const rejected = await make("REJECT");
    await decideServiceTicket(brokerActor, rejected.id, { action: "reject", note: "Physical ticket cannot be verified" });
    await assert.rejects(decideServiceTicket(staffActor, rejected.id, { action: "process" }), /already acted/);
    const pending = await make("PENDING");
    assert.equal((await listServiceTickets(staffActor, { status: "queue", search: suffix })).tickets.some(t => t.id === rejected.id), false);
    const aging = await ticketReport(brokerActor, "aging");
    assert.match(aging, new RegExp(edited.ticket_number)); assert.match(aging, new RegExp(approved.ticket_number));
    assert.equal(aging.includes(rejected.ticket_number), false); assert.equal(aging.includes(pending.ticket_number), false);
    const all = await ticketReport(brokerActor, "history");
    assert.ok(all.includes(rejected.ticket_number)); assert.match(all, /Physical ticket cannot be verified/);
    const mails = (await query(`SELECT o.* FROM service_ticket_email_outbox o JOIN service_ticket_status_history h ON h.id=o.history_id
      JOIN service_tickets t ON t.id=h.ticket_id WHERE t.submitted_by=$1 ORDER BY o.id`, [portalId])).rows;
    assert.equal(mails.length, 2); assert.match(mails[0].body, /total \$795.00/); assert.match(mails[1].body, /cannot be verified/);
    await retained("DELETE FROM service_tickets WHERE id=$1", [rejected.id], /must be retained/);
    await retained("UPDATE service_tickets SET status='approved' WHERE id=$1", [rejected.id], /Terminal service tickets/);
    await retained("UPDATE service_ticket_status_history SET note='changed' WHERE ticket_id=$1", [rejected.id], /must be retained/);
    await query("UPDATE service_ticket_assignments SET active=false WHERE carrier_id=$1 AND broker_id=$2", [carrier, brokerId]);
    assert.equal((await carrierTicketBrokers(carrier)).length, 0);
    assert.equal((await serviceTicketDetail(carrierActor, rejected.id)).status, "rejected");
    console.log("Verified real SQL, private S3 upload/signing, retained rejection, complete audit, funding gate and queued email contents. All fixtures roll back; no email sent.");
  } finally {
    q.mock.restore(); c.mock.restore();
    await connection.query("ROLLBACK"); connection.release();
    for (const key of keys) await deleteFromS3Strict(key);
    await pool.end();
  }
});
