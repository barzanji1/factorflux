import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pool } from "../db";
import { createClientEmailStore } from "./clientEmail";

const psql = (file: string) => execFileSync("psql", [process.env.DATABASE_URL!, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", file], { stdio: "pipe" });
const names = ["bulk_invoice_items_business_key_unique", "carrier_portal_users_email_unique",
  "chat_channels_direct_key_unique", "client_email_logs_request_id_unique"];
const validIndexes = async () => (await pool.query(
  "SELECT count(*)::int n FROM pg_index WHERE indisvalid AND indisunique AND indexrelid = ANY(SELECT to_regclass(x) FROM unnest($1::text[]) x)", [names])).rows[0].n;

test("unique index migration repairs, repeats, recovers from a failed build and rolls back", async () => {
  // Live has none of these; a freshly built schema holds some as constraints.
  for (const name of names) {
    const row = (await pool.query("SELECT conrelid::regclass::text AS t FROM pg_constraint WHERE conname=$1", [name])).rows[0];
    if (row) await pool.query(`ALTER TABLE ${row.t} DROP CONSTRAINT ${name}`);
  }
  psql("migrations/rollback/0099_missing_unique_indexes.down.sql");
  assert.equal(await validIndexes(), 0);
  // The live failure: profile email cannot be reserved without the index.
  const draft = { requestId: "11111111-1111-4111-8111-111111111111" } as any;
  await assert.rejects(createClientEmailStore().reserve(draft), (error: any) => (error.code ?? error.cause?.code) === "42P10");

  // A duplicate makes a concurrent build fail and leave an invalid index.
  await pool.query("INSERT INTO chat_channels(name,type,direct_key) VALUES('a','direct','dup-key'),('b','direct','dup-key')");
  assert.throws(() => psql("migrations/0099_missing_unique_indexes.sql"));
  assert.ok(await validIndexes() < 4);
  await pool.query("DELETE FROM chat_channels WHERE direct_key='dup-key' AND name='b'");
  psql("migrations/0099_missing_unique_indexes.sql");
  psql("migrations/0099_missing_unique_indexes.sql");
  assert.equal(await validIndexes(), 4);
  await assert.rejects(pool.query("INSERT INTO chat_channels(name,type,direct_key) VALUES('c','direct','dup-key')"), { code: "23505" });
  await pool.query("DELETE FROM chat_channels WHERE direct_key='dup-key'");
});

test("aging guard migration repeats and rolls back", async () => {
  const guards = async () => (await pool.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname='invoice_aging_alert_once'")).rows[0].n;
  psql("migrations/0098_invoice_aging_alert_guard.sql");
  psql("migrations/0098_invoice_aging_alert_guard.sql");
  assert.equal(await guards(), 1);
  psql("migrations/rollback/0098_invoice_aging_alert_guard.down.sql");
  psql("migrations/rollback/0098_invoice_aging_alert_guard.down.sql");
  assert.equal(await guards(), 0);
  psql("migrations/0098_invoice_aging_alert_guard.sql");
  assert.equal(await guards(), 1);
});
