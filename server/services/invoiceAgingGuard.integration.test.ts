import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pool } from "../db";
import { processInvoiceAgingAlerts } from "./invoiceAgingEngine";

// Recreates the live database's state: no unique index, duplicates already present.
test("aging alerts stay one per invoice and stage across restarts, even with old duplicates", async () => {
  const guard = readFileSync("migrations/0098_invoice_aging_alert_guard.sql", "utf8");
  const client = (await pool.query("INSERT INTO clients(name,status) VALUES('Aging Guard Carrier','active') RETURNING id")).rows[0].id;
  const invoice = async (number: string, days: number) => (await pool.query(
    `INSERT INTO invoices(invoice_number,client_id,load_id,amount,status,due_date,funded_at)
     VALUES($1,$2,NULL,1,'funded',now(),now()-make_interval(days=>$3)) RETURNING id`, [number, client, days])).rows[0].id;
  const legacy = await invoice("AGING-GUARD-LEGACY", 65);
  const count = async (id: number, table = "invoice_aging_alerts") => (await pool.query(
    table === "event_ledger"
      ? "SELECT count(*)::int n FROM event_ledger WHERE entity_type='invoice' AND entity_id=$1 AND event_type='invoice_aging_alert_triggered'"
      : "SELECT count(*)::int n FROM invoice_aging_alerts WHERE invoice_id=$1", [id])).rows[0].n;
  await pool.query("DROP TRIGGER IF EXISTS invoice_aging_alert_once ON invoice_aging_alerts");
  await pool.query("DROP INDEX invoice_aging_alert_invoice_type_unique");
  try {
    await processInvoiceAgingAlerts();
    await processInvoiceAgingAlerts();
    assert.equal(await count(legacy), 2, "without the guard every run adds an alert");

    await pool.query(guard);
    await pool.query(guard); // safe to rerun
    const fresh = await invoice("AGING-GUARD-NEW", 95); // reaches both stages
    await Promise.all([processInvoiceAgingAlerts(), processInvoiceAgingAlerts(), processInvoiceAgingAlerts()]);
    await processInvoiceAgingAlerts();
    assert.equal(await count(legacy), 2, "old rows are kept and no more are added");
    assert.equal(await count(legacy, "event_ledger"), 2);
    assert.equal(await count(fresh), 2);
    assert.equal(await count(fresh, "event_ledger"), 2);

    await pool.query("UPDATE invoice_aging_alerts SET status='acknowledged' WHERE invoice_id=$1", [fresh]);
    await processInvoiceAgingAlerts();
    assert.equal(await count(fresh), 2, "an acknowledged alert does not come back");

    // Two writers at the same moment: the second waits, then skips.
    await pool.query("DELETE FROM invoice_aging_alerts WHERE invoice_id=$1", [fresh]);
    const [a, b] = [await pool.connect(), await pool.connect()];
    const insert = "INSERT INTO invoice_aging_alerts(invoice_id,alert_type) VALUES($1,'day_60') ON CONFLICT DO NOTHING RETURNING id";
    try {
      await a.query("BEGIN");
      assert.equal((await a.query(insert, [fresh])).rowCount, 1);
      const second = b.query(insert, [fresh]);
      await new Promise(resolve => setTimeout(resolve, 200));
      await a.query("COMMIT");
      assert.equal((await second).rowCount, 0);
    } finally { a.release(); b.release(); }
  } finally {
    await pool.query("DELETE FROM invoice_aging_alerts WHERE invoice_id IN (SELECT id FROM invoices WHERE client_id=$1)", [client]);
    await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS invoice_aging_alert_invoice_type_unique ON invoice_aging_alerts(invoice_id,alert_type)");
  }
});
