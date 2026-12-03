// Disposable local PostgreSQL only. Never reads an application database URL,
// starts app workers, calls a provider, or connects to Railway.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import net from "node:net";
import pg from "pg";

const review = await readFile("docs/reviews/collections-repair.review.sql", "utf8");
const originalMigration = await readFile("migrations/0040_broker_collections.sql", "utf8");
const pauseMigration = await readFile("migrations/0065_collections_stabilization_pause.sql", "utf8");
const controlledRepair = await readFile("migrations/0066_collections_integrity_repair.sql", "utf8");
const resumeMigration = await readFile("migrations/0067_collections_authorized_resume.sql", "utf8");
const ending = /ROLLBACK; -- REVIEW-ONLY:[^\n]*\s*$/;
assert(ending.test(review), "The distributable must end in ROLLBACK.");
const disabledGuard = `  IF EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE enabled IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Collections must remain globally paused throughout the repair';
  END IF;
`;
const reviewedControlledBody = review.slice(review.indexOf("BEGIN;")).replace(ending,"COMMIT;\n")
  .replace("  IF EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE id IS NULL OR id<>1)",
    disabledGuard+"  IF EXISTS (SELECT 1 FROM public.broker_collection_settings WHERE id IS NULL OR id<>1)");
assert.equal(controlledRepair.slice(controlledRepair.indexOf("BEGIN;")),reviewedControlledBody,
  "Controlled migration must retain the reviewed body except for the additional pause guard and authorized COMMIT.");
const localCommitVariant = controlledRepair;
let dir: string, client: pg.Client, observer: pg.Client, connectionString: string;
let started = false;
const run = (name: string, args: string[]) => execFileSync(name, args, {
  stdio: "pipe", timeout: 20000, maxBuffer: 1024 * 1024,
});
const tables = ["broker_collection_events", "broker_collection_states", "broker_collection_settings"] as const;

before(async () => {
  dir = await mkdtemp("/tmp/ff-collections-review-");
  await mkdir(`${dir}/socket`);
  const reservation = net.createServer().listen(0, "127.0.0.1");
  await new Promise<void>(resolve => reservation.once("listening", resolve));
  const port = (reservation.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  run("initdb", ["-D", `${dir}/data`, "-U", "review_fixture", "-A", "trust", "--no-locale"]);
  run("pg_ctl", ["-D", `${dir}/data`, "-l", `${dir}/postgres.log`,
    "-o", `-h 127.0.0.1 -p ${port} -k ${dir}/socket -F`, "-w", "start"]);
  started = true;
  connectionString = `postgresql://review_fixture@127.0.0.1:${port}/postgres`;
  client = new pg.Client({ connectionString, ssl: false });
  observer = new pg.Client({ connectionString, ssl: false });
  await client.connect(); await observer.connect();
});
after(async () => {
  await client?.query("ROLLBACK").catch(() => {});
  await observer?.query("ROLLBACK").catch(() => {});
  await client?.end().catch(() => {});
  await observer?.end().catch(() => {});
  if (started) run("pg_ctl", ["-D", `${dir}/data`, "-m", "immediate", "-w", "stop"]);
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function fixture() {
  await client.query("ROLLBACK");
  await client.query("SET search_path=public; SET factorflux.reviewed_collections_repair = ''; SET factorflux.stabilization_pause_approved = ''; SET factorflux.collections_resume_approved = ''");
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await client.query("CREATE TABLE users(id varchar PRIMARY KEY); CREATE TABLE invoices(id integer PRIMARY KEY)");
  await client.query(originalMigration);
  await client.query(`ALTER TABLE broker_collection_settings DROP CONSTRAINT broker_collection_settings_pkey;
    ALTER TABLE broker_collection_states DROP CONSTRAINT broker_collection_states_pkey;
    ALTER TABLE broker_collection_events DROP CONSTRAINT broker_collection_events_pkey;
    DROP INDEX broker_collection_event_step_unique;
    INSERT INTO invoices SELECT generate_series(1,6);
    INSERT INTO users VALUES('fictional-review-user');
    UPDATE broker_collection_settings SET updated_by='fictional-review-user';
    INSERT INTO broker_collection_settings SELECT * FROM broker_collection_settings;
    INSERT INTO broker_collection_states(invoice_id,funded_at,vp_attempts,last_error)
      SELECT id,timestamp '2026-01-01',id,'Retain this unchanged fixture value' FROM invoices;
    INSERT INTO broker_collection_states SELECT * FROM broker_collection_states;
    INSERT INTO broker_collection_events(invoice_id,generation,step,phase,mode,outcome,
      occurred_at,recipient,provider_message_id,details)
      SELECT 1+(n%6),1,'fixture_step_'||n,'vp','dry_run','simulated',
        timestamp '2026-01-01'+n*interval '1 second',
        'fictional@example.invalid','fixture-provider-'||n,
        CASE WHEN n%2=0 THEN NULL ELSE jsonb_build_object('fixture',n) END
      FROM generate_series(1,35) n;
    INSERT INTO broker_collection_events SELECT * FROM broker_collection_events;`);
}
async function acknowledge() {
  await client.query("SELECT set_config('factorflux.reviewed_collections_repair','approved-after-backup-and-worker-drain',false)");
}
async function state() {
  const rows: Record<string, unknown> = {};
  for (const table of [...tables, "users", "invoices"]) {
    rows[table] = (await observer.query(`SELECT to_jsonb(t) AS payload FROM public.${table} t ORDER BY to_jsonb(t)::text`)).rows;
  }
  return { rows,
    keys: (await observer.query(`SELECT conrelid::regclass::text AS target,conname
      FROM pg_constraint WHERE contype='p' AND conrelid IN(
      'public.broker_collection_events'::regclass,'public.broker_collection_states'::regclass,
      'public.broker_collection_settings'::regclass) ORDER BY conname`)).rows,
    eventIndex: (await observer.query("SELECT to_regclass('public.broker_collection_event_step_unique') AS name")).rows,
    sequence: (await observer.query("SELECT last_value,is_called FROM public.broker_collection_events_id_seq")).rows };
}
async function rejectWithoutChanges(pattern: RegExp, script = localCommitVariant) {
  const before = await state();
  await assert.rejects(client.query(script), pattern);
  await client.query("ROLLBACK");
  assert.deepEqual(await state(), before, "Failed repair must leave rows, keys and sequence unchanged.");
}

describe("review-only collections repair", { concurrency: false }, () => {
  test("authorized resume requires restored keys and changes only enabled", async () => {
    await fixture();
    await rejectWithoutChanges(/Explicit authorization to resume/,resumeMigration);
    await client.query("SET factorflux.collections_resume_approved='phase1-closed-manual-provider-review'");
    await rejectWithoutChanges(/Required collections primary key not restored/,resumeMigration);
    await acknowledge();
    await client.query(controlledRepair);
    const before = await state();
    await client.query(resumeMigration);
    const after = await state();
    assert.deepEqual(after,{...before,rows:{...before.rows,
      broker_collection_settings:(before.rows.broker_collection_settings as any[]).map(r=>({payload:{...r.payload,enabled:true}}))}});
  });
  test("stabilization pause requires authorization and preserves every non-enabled value", async () => {
    await fixture();
    await client.query("UPDATE broker_collection_settings SET enabled=true");
    await rejectWithoutChanges(/requires explicit stabilization authorization/, pauseMigration);
    const before = await state();
    await client.query("SELECT set_config('factorflux.stabilization_pause_approved','phase1-user-authorized',false)");
    await client.query(pauseMigration);
    const after = await state();
    for (const table of ["users","invoices","broker_collection_events","broker_collection_states"]) {
      assert.deepEqual(after.rows[table],before.rows[table]);
    }
    assert.deepEqual(after.rows.broker_collection_settings,
      (before.rows.broker_collection_settings as any[]).map(r => ({payload:{...r.payload,enabled:false}})));
    assert.deepEqual(after.sequence,before.sequence);
    assert.deepEqual(after.keys,before.keys);
    assert.deepEqual(after.eventIndex,before.eventIndex);
    await client.query("SET factorflux.stabilization_pause_approved=''");
  });
  test("stabilization pause fails closed while a worker holds the send lock", async () => {
    await fixture();
    await client.query("UPDATE broker_collection_settings SET enabled=true");
    await client.query("SELECT set_config('factorflux.stabilization_pause_approved','phase1-user-authorized',false)");
    await observer.query("BEGIN; SELECT pg_advisory_xact_lock(82651074)");
    try { await rejectWithoutChanges(/Collections send transaction is still active/,pauseMigration); }
    finally { await observer.query("ROLLBACK"); }
  });
  test("default guard rejects execution before modifying anything", async () => {
    await fixture();
    await rejectWithoutChanges(/REVIEW ONLY/);
  });
  test("controlled repair rejects enabled collections without changing records or keys", async () => {
    await fixture(); await acknowledge();
    await client.query("UPDATE broker_collection_settings SET enabled=true");
    await rejectWithoutChanges(/Collections must remain globally paused/);
  });
  test("acknowledged distributable validates then rolls back all row and DDL changes", async () => {
    await fixture(); await acknowledge();
    const before = await state();
    await client.query(review);
    assert.deepEqual(await state(), before);
  });
  test("local commit variant preserves all canonical records and restores all four key boundaries", async () => {
    await fixture(); await acknowledge();
    const before = await state();
    await client.query(localCommitVariant);
    const after = await state();
    for (const [table, expected] of [[tables[0],35],[tables[1],6],[tables[2],1]] as const) {
      const original = (before.rows[table] as any[]).map(x => JSON.stringify(x.payload));
      const current = (after.rows[table] as any[]).map(x => JSON.stringify(x.payload));
      assert.equal(current.length, expected);
      assert.deepEqual(new Set(current), new Set(original));
    }
    assert.deepEqual(after.rows.users, before.rows.users);
    assert.deepEqual(after.rows.invoices, before.rows.invoices);
    assert.deepEqual(after.sequence, before.sequence, "Repair must not advance/reset sequences.");
    assert.equal(after.keys.length, 3);
    assert(after.eventIndex[0].name);
    // Exercise the actual conflict targets locally, with no app or provider.
    await client.query(`INSERT INTO public.broker_collection_events(invoice_id,generation,step,phase,mode,outcome)
      SELECT invoice_id,generation,step,phase,mode,outcome FROM public.broker_collection_events LIMIT 1
      ON CONFLICT(invoice_id,generation,step) DO NOTHING`);
    await client.query(`INSERT INTO public.broker_collection_states SELECT * FROM public.broker_collection_states LIMIT 1
      ON CONFLICT(invoice_id) DO NOTHING`);
    await client.query(`INSERT INTO public.broker_collection_settings SELECT * FROM public.broker_collection_settings
      ON CONFLICT(id) DO NOTHING`);
  });
  test("conflicting state counters are not merged", async () => {
    await fixture(); await acknowledge();
    await client.query("UPDATE broker_collection_states SET vp_attempts=999 WHERE ctid=(SELECT ctid FROM broker_collection_states LIMIT 1)");
    await rejectWithoutChanges(/Conflicting full-row/);
  });
  test("conflicting provider receipt IDs are not discarded", async () => {
    await fixture(); await acknowledge();
    await client.query("UPDATE broker_collection_events SET provider_message_id='different-fixture-receipt' WHERE ctid=(SELECT ctid FROM broker_collection_events LIMIT 1)");
    await rejectWithoutChanges(/Conflicting full-row/);
  });
  test("different event IDs sharing a step are not treated as duplicate copies", async () => {
    await fixture(); await acknowledge();
    await client.query(`UPDATE broker_collection_events e SET invoice_id=x.invoice_id,step=x.step
      FROM (SELECT invoice_id,step FROM broker_collection_events WHERE id=1 LIMIT 1)x WHERE e.id=2`);
    await rejectWithoutChanges(/Conflicting full-row/);
  });
  test("differing settings modes require a new review", async () => {
    await fixture(); await acknowledge();
    await client.query("UPDATE broker_collection_settings SET mode='live' WHERE ctid=(SELECT ctid FROM broker_collection_settings LIMIT 1)");
    await rejectWithoutChanges(/Conflicting full-row/);
  });
  test("changed row counts require a fresh audit", async () => {
    await fixture(); await acknowledge();
    await client.query(`INSERT INTO broker_collection_events(invoice_id,generation,step,phase,mode,outcome)
      VALUES(1,1,'new-genuine-fixture-step','vp','dry_run','simulated')`);
    await rejectWithoutChanges(/Snapshot row counts changed/);
  });
  test("null identity keys abort rather than deleting or guessing", async () => {
    await fixture(); await acknowledge();
    await client.query("ALTER TABLE broker_collection_events ALTER COLUMN invoice_id DROP NOT NULL");
    await client.query("UPDATE broker_collection_events SET invoice_id=NULL WHERE ctid=(SELECT ctid FROM broker_collection_events LIMIT 1)");
    await rejectWithoutChanges(/Invalid[/]null identity/);
  });
  test("a lagging sequence is detected but never silently changed", async () => {
    await fixture(); await acknowledge();
    await client.query("SELECT setval('broker_collection_events_id_seq',1,true)");
    await rejectWithoutChanges(/sequence is behind/);
  });
  test("unexpected triggers abort before any delete trigger can fire", async () => {
    await fixture(); await acknowledge();
    await client.query(`CREATE FUNCTION review_fixture_trigger() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN RAISE EXCEPTION 'DELETE TRIGGER MUST NOT RUN'; END$$;
      CREATE TRIGGER review_fixture_delete BEFORE DELETE ON broker_collection_events
      FOR EACH ROW EXECUTE FUNCTION review_fixture_trigger()`);
    await rejectWithoutChanges(/Unexpected inheritance, trigger/);
  });
  test("missing foreign keys are not silently repaired", async () => {
    await fixture(); await acknowledge();
    await client.query("ALTER TABLE broker_collection_states DROP CONSTRAINT broker_collection_states_invoice_id_fkey");
    await rejectWithoutChanges(/Unexpected foreign-key/);
  });
  test("an already restored key aborts the entire proposal", async () => {
    await fixture(); await acknowledge();
    await client.query(`DELETE FROM broker_collection_settings d USING broker_collection_settings k WHERE d.ctid>k.ctid;
      ALTER TABLE broker_collection_settings ADD PRIMARY KEY(id)`);
    await rejectWithoutChanges(/Primary key already present/);
  });
  test("schema changes abort before touching any existing values", async () => {
    await fixture(); await acknowledge();
    await client.query("ALTER TABLE broker_collection_states ADD COLUMN unexpected_fixture_column text");
    await rejectWithoutChanges(/Column shape changed/);
  });
  test("an active reader causes NOWAIT failure instead of a maintenance queue", async () => {
    await fixture(); await acknowledge();
    await observer.query("BEGIN; LOCK TABLE public.broker_collection_settings IN ACCESS SHARE MODE");
    try { await rejectWithoutChanges(/could not obtain lock/); }
    finally { await observer.query("ROLLBACK"); }
  });
  test("an in-flight worker advisory lock blocks the proposal", async () => {
    await fixture(); await acknowledge();
    await observer.query("BEGIN; SELECT pg_advisory_xact_lock(82651074)");
    try { await rejectWithoutChanges(/Collections worker transaction is still active/); }
    finally { await observer.query("ROLLBACK"); }
  });
});
