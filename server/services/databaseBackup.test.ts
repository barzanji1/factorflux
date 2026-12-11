import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  backupKey,
  obsoleteBackups,
  runDatabaseBackup,
  dumpDatabase,
  BackupInProgressError,
  BackupTargetError,
  classifyDatabaseTarget,
  directBackupConnectionUrl,
  resolveBackupTarget,
  BACKUP_PREFIX,
  DEV_BACKUP_PREFIX,
} from "./databaseBackup";

const SYNTHETIC_PROD_URL = "postgresql://postgres:synthetic@junction.proxy.rlwy.net:32037/railway";
const SYNTHETIC_DEV_URL = "postgresql://postgres:synthetic@helium:5432/heliumdb";
const prodIdentity = async () => ({ databaseName: "railway", tableCount: 160, classification: "production" as const });
const devIdentity = async () => ({ databaseName: "heliumdb", tableCount: 160, classification: "development" as const });

test("Neon backups use direct connections, preserving the database and credentials", () => {
  const source = new URL("postgresql://test:synthetic-password@ep-example-pooler.us-east-2.aws.neon.tech/test-db?sslmode=require&channel_binding=require");
  const direct = new URL(directBackupConnectionUrl(source.toString()));
  assert.equal(direct.hostname, "ep-example.us-east-2.aws.neon.tech");
  assert.equal(direct.username, source.username);
  assert.equal(direct.password, source.password);
  assert.equal(direct.pathname, source.pathname);
  assert.equal(direct.search, source.search);
  assert.equal(directBackupConnectionUrl(direct.toString()), direct.toString());
  assert.equal(new URL(directBackupConnectionUrl("postgresql://test:synthetic@example-pooler.other.invalid/db")).hostname,
    "example-pooler.other.invalid");
});

test("UTC filenames and retention keep exactly the newest 30 matching objects", () => {
  assert.equal(backupKey(new Date("2026-10-26T03:04:05Z")), "backups/db/factorflux-2026-10-26-030405.sql.gz");
  const keys = Array.from({ length: 35 }, (_, i) =>
    backupKey(new Date(Date.UTC(2026, 0, i + 1))));
  const deleted = obsoleteBackups([...keys, keys[0], "backups/db/keep.txt", "invoices/file.pdf"]);
  assert.deepEqual(deleted.sort(), keys.slice(0, 5).sort());
});

test("successful dump is uploaded before retention; temporary files are removed", async () => {
  const events: string[] = [];
  let tempFile = "";
  const result = await runDatabaseBackup({
    target: "production",
    databaseUrl: SYNTHETIC_PROD_URL,
    verifyIdentity: prodIdentity,
    now: () => new Date("2026-10-26T03:04:05Z"),
    lock: work => work(),
    dump: async file => { tempFile = file; await writeFile(file, gzipSync("SELECT 1;")); events.push("dump"); },
    upload: async (_key, file, bytes) => {
      assert.equal(gunzipSync(await readFile(file)).toString(), "SELECT 1;");
      assert.ok(bytes > 0); events.push("upload");
    },
    list: async () => { events.push("list"); return Array.from({ length: 31 }, (_, i) => backupKey(new Date(Date.UTC(2026, 0, i + 1)))); },
    remove: async keys => { assert.equal(keys.length, 1); events.push("delete"); },
    alert: async () => { assert.fail("Success must not send alerts"); },
  });
  assert.deepEqual(events, ["dump", "upload", "list", "delete"]);
  assert.equal(result.deleted, 1);
  assert.equal(result.bucket, "factorflux-documents-tpf");
  assert.equal(result.target, "production");
  assert.equal(result.databaseName, "railway");
  await assert.rejects(stat(tempFile), { code: "ENOENT" });
});

for (const stage of ["dump", "upload", "retention"] as const) {
  test(`${stage} failure rejects, alerts once, and cleans up`, async () => {
    let alerts = 0, uploads = 0, deletions = 0, filePath = "";
    await assert.rejects(runDatabaseBackup({
      target: "production",
      databaseUrl: SYNTHETIC_PROD_URL,
      verifyIdentity: prodIdentity,
      lock: work => work(),
      dump: async file => {
        filePath = file;
        await writeFile(file, gzipSync("SELECT 1;"));
        if (stage === "dump") throw new Error("dump failed");
      },
      upload: async () => { uploads++; if (stage === "upload") throw new Error("upload failed"); },
      list: async () => { throw new Error("retention failed"); },
      remove: async () => { deletions++; },
      alert: async () => { alerts++; },
    }), new RegExp(`${stage} failed`));
    assert.equal(alerts, 1);
    assert.equal(uploads, stage === "dump" ? 0 : 1);
    assert.equal(deletions, 0);
    await assert.rejects(stat(filePath), { code: "ENOENT" });
  });
}

test("lock/connection failures alert; overlapping jobs do not send false failure alerts", async () => {
  let alerts = 0;
  await assert.rejects(runDatabaseBackup({
    target: "production",
    databaseUrl: SYNTHETIC_PROD_URL,
    verifyIdentity: prodIdentity,
    lock: async () => { throw new Error("Connection failed"); },
    alert: async () => { alerts++; },
  }), /Connection failed/);
  await assert.rejects(runDatabaseBackup({
    target: "production",
    databaseUrl: SYNTHETIC_PROD_URL,
    verifyIdentity: prodIdentity,
    lock: async () => { throw new BackupInProgressError(); },
    alert: async () => { alerts++; },
  }), BackupInProgressError);
  assert.equal(alerts, 1);
});

test("supplied databaseUrl is honored by verifyIdentity, lock, and dump (never silently ignored)", async () => {
  const seenUrls: { verify?: string; lock?: string; dump?: string } = {};
  const explicitUrl = "postgresql://postgres:synthetic@ep-prod-pooler.us-east-2.aws.neon.tech/railway";
  const expectedDirectUrl = "postgresql://postgres:synthetic@ep-prod.us-east-2.aws.neon.tech/railway";
  await runDatabaseBackup({
    target: "production",
    databaseUrl: explicitUrl,
    verifyIdentity: async (url) => {
      seenUrls.verify = url;
      return { databaseName: "railway", tableCount: 160, classification: "production" };
    },
    lock: async (work, url) => {
      seenUrls.lock = url;
      return work();
    },
    dump: async (file, url) => {
      seenUrls.dump = url;
      await writeFile(file, gzipSync("SELECT 1;"));
    },
    upload: async () => {},
    list: async () => [],
    remove: async () => {},
    alert: async () => { assert.fail("Must not alert on success"); },
  });
  assert.equal(seenUrls.verify, expectedDirectUrl);
  assert.equal(seenUrls.lock, expectedDirectUrl);
  assert.equal(seenUrls.dump, expectedDirectUrl);
});

test("backup requires explicit target and prevents development databases from entering backups/db/", async () => {
  // Missing target rejected immediately
  await assert.rejects(
    runDatabaseBackup({ databaseUrl: SYNTHETIC_PROD_URL }),
    BackupTargetError,
  );

  // Development database targeting production namespace rejected before dump/upload
  let dumped = false;
  let uploaded = false;
  await assert.rejects(
    runDatabaseBackup({
      target: "production",
      databaseUrl: SYNTHETIC_DEV_URL,
      lock: work => work(),
      dump: async () => { dumped = true; },
      upload: async () => { uploaded = true; },
      alert: async () => { assert.fail("BackupTargetError must fail fast without noisy alerts"); },
    }),
    BackupTargetError,
  );
  assert.equal(dumped, false);
  assert.equal(uploaded, false);

  // Production database targeting development namespace is also rejected
  assert.throws(
    () => resolveBackupTarget({ target: "development", databaseUrl: SYNTHETIC_PROD_URL }),
    BackupTargetError,
  );

  // Classification recognizes dev and prod hosts accurately
  assert.equal(classifyDatabaseTarget(SYNTHETIC_DEV_URL), "development");
  assert.equal(classifyDatabaseTarget("postgresql://u:p@127.0.0.1:5432/postgres"), "development");
  assert.equal(classifyDatabaseTarget(SYNTHETIC_PROD_URL), "production");
  assert.equal(classifyDatabaseTarget("postgresql://u:p@postgres.railway.internal:5432/railway"), "production");
});

test("development backups use backups/dev/ namespace and never touch backups/db/ retention", async () => {
  let uploadedKey = "";
  let listedPrefix = "";
  let removedKeys: string[] = [];
  const result = await runDatabaseBackup({
    target: "development",
    databaseUrl: SYNTHETIC_DEV_URL,
    verifyIdentity: devIdentity,
    now: () => new Date("2026-12-11T01:00:00Z"),
    lock: work => work(),
    dump: async file => { await writeFile(file, gzipSync("SELECT 1;")); },
    upload: async key => { uploadedKey = key; },
    list: async prefix => {
      listedPrefix = prefix;
      // Include a production key to prove dev retention never deletes backups/db/
      return [
        "backups/db/factorflux-2026-01-01-000000.sql.gz",
        ...Array.from({ length: 31 }, (_, i) => backupKey(new Date(Date.UTC(2026, 0, i + 1)), "development")),
      ];
    },
    remove: async keys => { removedKeys = keys; },
    alert: async () => { assert.fail("Success must not alert"); },
  });
  assert.ok(uploadedKey.startsWith(DEV_BACKUP_PREFIX));
  assert.ok(!uploadedKey.startsWith(BACKUP_PREFIX));
  assert.equal(listedPrefix, DEV_BACKUP_PREFIX);
  assert.equal(removedKeys.length, 1);
  assert.ok(removedKeys.every(k => k.startsWith(DEV_BACKUP_PREFIX)));
  assert.equal(result.target, "development");
});

test("identity verification mismatch rejects before lock, dump, or upload", async () => {
  let locked = false;
  await assert.rejects(
    runDatabaseBackup({
      target: "production",
      databaseUrl: SYNTHETIC_PROD_URL,
      verifyIdentity: async () => ({ databaseName: "heliumdb", tableCount: 160, classification: "development" }),
      lock: async work => { locked = true; return work(); },
      dump: async () => { assert.fail("Must not dump on identity mismatch"); },
      upload: async () => { assert.fail("Must not upload on identity mismatch"); },
    }),
    BackupTargetError,
  );
  assert.equal(locked, false);
});

test("pg_dump streams valid gzip and uses libpq env, not credential-bearing arguments", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "backup-test-"));
  try {
    const executable = path.join(dir, "fake-pg-dump");
    await writeFile(executable, `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") !== "--no-password" ||
    process.env.PGDATABASE !== "test-db" ||
    process.env.PGHOST !== "ep-example.us-east-2.aws.neon.tech" ||
    process.env.PGPASSWORD !== "synthetic-password") process.exit(2);
process.stdout.write("SELECT 1;");
`, { mode: 0o700 });
    const file = path.join(dir, "backup.gz");
    await dumpDatabase(file, "postgresql://test:synthetic-password@ep-example-pooler.us-east-2.aws.neon.tech/test-db", executable);
    assert.equal(gunzipSync(await readFile(file)).toString(), "SELECT 1;");
    await writeFile(executable, "#!/usr/bin/env node\nprocess.stdout.write('partial'); process.exit(2);", { mode: 0o700 });
    await assert.rejects(dumpDatabase(path.join(dir, "failed.gz"),
      "postgresql://test:synthetic-password@example.invalid/test-db", executable), /pg_dump failed/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
