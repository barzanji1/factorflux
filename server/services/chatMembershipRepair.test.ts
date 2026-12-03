import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import net from "node:net";
import pg from "pg";

test("membership repair preserves identities/cursors, restores key and rolls back failed validation", async () => {
  // An entirely new local database: never reads any application connection URL.
  const dir = await mkdtemp(`${tmpdir()}/membership-repair-`);
  const socket = `${dir}/socket`;
  await mkdir(socket);
  const reservation = net.createServer().listen(0, "127.0.0.1");
  await new Promise<void>(resolve => reservation.once("listening", resolve));
  const port = (reservation.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const command = (name: string, args: string[]) => execFileSync(name, args, { stdio: "pipe", timeout: 20000 });
  let started = false;
  const client = new pg.Client({ host: socket, port, database: "postgres", user: "membership_test",
    connectionTimeoutMillis: 5000 });
  try {
    command("initdb", ["-D", `${dir}/data`, "-U", "membership_test", "-A", "trust", "--no-locale"]);
    command("pg_ctl", ["-D", `${dir}/data`, "-l", `${dir}/postgres.log`, "-o", `-k ${socket} -p ${port} -h 127.0.0.1`, "-w", "start"]);
    started = true;
    await client.connect();
    const migration = await readFile("migrations/0064_chat_membership_key.sql", "utf8");
    const setup = `CREATE TABLE chat_members(channel_id integer NOT NULL,user_id text NOT NULL,
      joined_at timestamp NOT NULL,last_read_at timestamp);
      INSERT INTO chat_members VALUES
        (1,'a','2026-01-03',NULL),(1,'a','2026-01-01','2026-01-10'),
        (1,'a','2026-01-02','2026-01-12'),(2,'a','2026-01-04',NULL),(2,'b','2026-01-05',NULL);`;
    await client.query(setup);
    await client.query(`CREATE TABLE users(id integer); INSERT INTO users VALUES(1);
      CREATE TABLE chat_messages(id integer,body text); INSERT INTO chat_messages VALUES(1,'Unchanged');
      CREATE TABLE financial_records(id integer,amount numeric); INSERT INTO financial_records VALUES(1,123.45);`);
    await client.query(migration);
    const after = await client.query("SELECT channel_id,user_id,joined_at::text,last_read_at::text FROM chat_members ORDER BY channel_id,user_id");
    assert.equal(after.rows.length, 3);
    assert.equal(after.rows[0].joined_at, "2026-01-01 00:00:00");
    assert.equal(after.rows[0].last_read_at, "2026-01-12 00:00:00");
    assert.equal(after.rows[1].last_read_at, null);
    await assert.rejects(client.query("INSERT INTO chat_members VALUES(1,'a',now(),NULL)"),
      (error: any) => error.code === "23505");
    await client.query(migration);
    assert.deepEqual((await client.query("SELECT channel_id,user_id,joined_at::text,last_read_at::text FROM chat_members ORDER BY channel_id,user_id")).rows, after.rows);
    assert.deepEqual((await client.query("SELECT * FROM chat_messages")).rows, [{ id: 1, body: "Unchanged" }]);
    assert.deepEqual((await client.query("SELECT * FROM users")).rows, [{ id: 1 }]);
    assert.deepEqual((await client.query("SELECT amount::text FROM financial_records")).rows, [{ amount: "123.45" }]);
    // Unknown schema drift must fail closed and roll back even the deduplication.
    await client.query("DROP TABLE chat_members");
    await client.query(setup);
    await client.query("ALTER TABLE chat_members ADD COLUMN unexpected_data text DEFAULT 'preserve'");
    const beforeFailure = (await client.query("SELECT * FROM chat_members ORDER BY channel_id,user_id,joined_at")).rows;
    await assert.rejects(client.query(migration), /validation failed/);
    await client.query("ROLLBACK");
    assert.deepEqual((await client.query("SELECT * FROM chat_members ORDER BY channel_id,user_id,joined_at")).rows, beforeFailure);
    const keys = await client.query("SELECT 1 FROM pg_constraint WHERE conrelid='chat_members'::regclass AND contype='p'");
    assert.equal(keys.rowCount, 0, "A failed repair must not commit a key or partial data changes");
  } finally {
    await client.end().catch(() => {});
    if (started) command("pg_ctl", ["-D", `${dir}/data`, "-m", "immediate", "-w", "stop"]);
    await rm(dir, { recursive: true, force: true });
  }
});
