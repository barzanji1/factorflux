import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import pg from "pg";
import cron from "node-cron";
import {
  DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand,
} from "@aws-sdk/client-s3";
import { sendResendEmail } from "../resendTransport.js";
import { DOCUMENTS_BUCKET, operationsS3 } from "./operationsS3";
import { backupFailureEmail, describeBackupFailure, pgDumpFailure, PgDumpFailure, type BackupFailure, type BackupStage } from "./backupDiagnostics";
import { collectBackupRuntimeDiagnostics, redactBackupStderr, STDERR_LIMIT } from "./backupRuntimeDiagnostics";
import { BACKUP_TIMEOUT_MS, dumpDatabaseSql } from "./sqlBackup";
import { databaseConfig } from "../databaseConfig";

export const BACKUP_PREFIX = "backups/db/";
export const DEV_BACKUP_PREFIX = "backups/dev/";
export type BackupTarget = "production" | "development";

const PROD_BACKUP_PATTERN = /^backups\/db\/factorflux-\d{4}-\d{2}-\d{2}-\d{6}\.sql\.gz$/;
const DEV_BACKUP_PATTERN = /^backups\/dev\/factorflux-\d{4}-\d{2}-\d{2}-\d{6}\.sql\.gz$/;

export class BackupInProgressError extends Error {
  constructor() { super("A database backup is already running"); }
}

export class BackupTargetError extends Error {
  code = "BACKUP_TARGET_MISMATCH";
  constructor(message: string) {
    super(message);
    this.name = "BackupTargetError";
  }
}

export interface BackupDatabaseIdentity {
  databaseName: string;
  tableCount: number;
  classification: BackupTarget | "unknown";
}

export function backupPrefixForTarget(target: BackupTarget): string {
  return target === "production" ? BACKUP_PREFIX : DEV_BACKUP_PREFIX;
}

export function classifyDatabaseTarget(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): BackupTarget | "unknown" {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return "unknown";
  }
  const host = url.hostname.toLowerCase();
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, "")).toLowerCase();

  // Local / Replit development databases must never be classified as production.
  if (
    host === "helium" ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    dbName === "heliumdb"
  ) {
    return "development";
  }

  // Known Railway production hosts or explicit Railway public proxy endpoint.
  const railwayEndpointHost = env.RAILWAY_DATABASE_PUBLIC_ENDPOINT?.split(":")[0]?.trim().toLowerCase();
  if (
    host.endsWith(".rlwy.net") ||
    host === "postgres.railway.internal" ||
    (railwayEndpointHost && host === railwayEndpointHost)
  ) {
    return "production";
  }

  // If RAILWAY_DATABASE_URL is configured and matches this host+db, treat as production.
  if (env.RAILWAY_DATABASE_URL) {
    try {
      const prodUrl = new URL(env.RAILWAY_DATABASE_URL);
      const prodHost = prodUrl.hostname.toLowerCase();
      const prodDb = decodeURIComponent(prodUrl.pathname.replace(/^\//, "")).toLowerCase();
      if (host === prodHost && dbName === prodDb) return "production";
    } catch {
      // Ignore malformed env fallback
    }
  }

  // If DATABASE_URL is configured outside production and matches this host+db, treat as development.
  if (env.NODE_ENV !== "production" && env.DATABASE_URL) {
    try {
      const devUrl = new URL(env.DATABASE_URL);
      const devHost = devUrl.hostname.toLowerCase();
      const devDb = decodeURIComponent(devUrl.pathname.replace(/^\//, "")).toLowerCase();
      if (host === devHost && dbName === devDb) return "development";
    } catch {
      // Ignore malformed env fallback
    }
  }

  return "unknown";
}

export function directBackupConnectionUrl(value: string): string {
  const url = new URL(value);
  // pg_dump changes session settings with set_config(), which Neon/PgBouncer
  // transaction pooling cannot safely isolate. Never run it through -pooler.
  if (url.hostname.endsWith(".neon.tech")) {
    url.hostname = url.hostname.replace(/-pooler(?=\.)/, "");
  }
  return url.toString();
}

export function resolveBackupTarget(
  options: { target?: BackupTarget; databaseUrl?: string },
  env: NodeJS.ProcessEnv = process.env,
): { target: BackupTarget; databaseUrl: string; prefix: string } {
  const target = options.target;
  if (target !== "production" && target !== "development") {
    throw new BackupTargetError(
      "Explicit backup target ('production' or 'development') is required.",
    );
  }

  let rawUrl = options.databaseUrl?.trim();
  if (!rawUrl) {
    if (target === "production") {
      if (env.NODE_ENV !== "production" && !env.RAILWAY_DATABASE_URL?.trim()) {
        throw new BackupTargetError(
          "Refusing to run a production backup outside production without an explicit production databaseUrl or RAILWAY_DATABASE_URL.",
        );
      }
      rawUrl = databaseConfig({ ...env, NODE_ENV: "production" }).connectionString;
    } else {
      rawUrl = databaseConfig({ ...env, NODE_ENV: "development" }).connectionString;
    }
  }

  let normalizedUrl: string;
  try {
    const parsed = new URL(rawUrl);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error("Invalid protocol or host");
    }
    normalizedUrl = directBackupConnectionUrl(parsed.toString());
  } catch {
    throw new BackupTargetError("Backup databaseUrl must be a valid PostgreSQL connection URL.");
  }

  const classification = classifyDatabaseTarget(normalizedUrl, env);
  if (target === "production" && classification === "development") {
    throw new BackupTargetError(
      "Refusing to export a development database into the production backup namespace (backups/db/).",
    );
  }
  if (target === "development" && classification === "production") {
    throw new BackupTargetError(
      "Refusing to run a development backup against a production database URL.",
    );
  }

  return { target, databaseUrl: normalizedUrl, prefix: backupPrefixForTarget(target) };
}

function connectionUrl(): string {
  // Keep direct dumpDatabase() calls on the same confirmed target as the app.
  return directBackupConnectionUrl(databaseConfig().connectionString);
}

export function backupKey(date: Date, target: BackupTarget = "production"): string {
  const iso = date.toISOString();
  return `${backupPrefixForTarget(target)}factorflux-${iso.slice(0, 10)}-${iso.slice(11, 19).replaceAll(":", "")}.sql.gz`;
}

export function obsoleteBackups(keys: string[], target: BackupTarget = "production"): string[] {
  const pattern = target === "production" ? PROD_BACKUP_PATTERN : DEV_BACKUP_PATTERN;
  return [...new Set(keys.filter(key => pattern.test(key)))].sort().reverse().slice(30);
}

export async function dumpDatabase(
  destination: string,
  databaseUrl = connectionUrl(),
  binary?: string,
  timeoutMs = BACKUP_TIMEOUT_MS,
): Promise<void> {
  if (!binary) return dumpDatabaseSql(destination, directBackupConnectionUrl(databaseUrl), timeoutMs);
  const url = new URL(directBackupConnectionUrl(databaseUrl));
  // Explicit executable injection is retained solely for the isolated legacy
  // diagnostic tests. Neither the scheduler nor the admin route enters here.
  // In particular, dist/tools/bin/pg_dump is never discovered or selected.
  const selectedBinary = binary;
  const privateValues = [decodeURIComponent(url.password), url.password, decodeURIComponent(url.username), url.hostname,
    decodeURIComponent(url.pathname.slice(1))].filter(Boolean);
  const child = spawn(selectedBinary, ["--no-password"], {
    stdio: ["ignore", "pipe", "pipe"],
    // Credentials are never passed in arguments, logs, or backup metadata.
    env: {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: url.searchParams.get("sslmode") || "require",
      PGCHANNELBINDING: url.searchParams.get("channel_binding") || "prefer",
      PGCONNECT_TIMEOUT: "10",
    },
  });
  // Raw output is bounded and used only for classification/redaction. Only the
  // redacted result may be attached to an Error or emitted to logs.
  let stderr = "";
  let stderrTruncated = false;
  let timedOut = false;
  child.stderr.on("data", (chunk: Buffer) => {
    const combined = stderr + chunk.toString();
    if (combined.length > STDERR_LIMIT) stderrTruncated = true;
    stderr = combined.slice(0, STDERR_LIMIT);
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", (error: NodeJS.ErrnoException) => reject(pgDumpFailure("", {
      launchCode: error.code ?? "UNKNOWN", bundled: false,
    })));
    child.once("close", (code, signal) => code === 0 && !timedOut ? resolve() : reject(
      pgDumpFailure(stderr, { exitCode: code, signal, timedOut }),
    ));
  });
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
  try {
    // Await BOTH the process and pipeline; a failed dump must never be uploaded
    // as an apparently successful (but valid) empty gzip.
    await Promise.all([
      exited,
      pipeline(child.stdout, createGzip(), createWriteStream(destination, { mode: 0o600, flags: "wx" })),
    ]);
  } catch (error) {
    if (error instanceof PgDumpFailure) {
      // Failure-only, parallel probes; no SQL/authentication and no addresses
      // or connection strings in the returned diagnostic.
      try {
        error.runtime = await collectBackupRuntimeDiagnostics({
          binary: selectedBinary, bundledExists: false,
          host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 5432), stderr, stderrTruncated, privateValues,
        });
      } catch {
        // Diagnostic trouble must never replace the original export failure.
        error.runtime = {
          stderr: redactBackupStderr(stderr, privateValues, stderrTruncated), stderrTruncated,
          binary: { exists: existsSync(selectedBinary), bundledExists: false, source: "PATH",
            version: null, versionStatus: "unavailable" },
          databaseTcp: { reachable: null, status: "error" },
        };
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
}

export async function verifyBackupDatabaseIdentity(
  databaseUrl: string,
  target: BackupTarget,
  expectedDatabaseName?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<BackupDatabaseIdentity> {
  const parsed = new URL(databaseUrl);
  const urlDbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const classification = classifyDatabaseTarget(databaseUrl, env);
  if (target === "production" && classification === "development") {
    throw new BackupTargetError(
      "Refusing to export a development database into the production backup namespace (backups/db/).",
    );
  }
  if (target === "development" && classification === "production") {
    throw new BackupTargetError(
      "Refusing to run a development backup against a production database URL.",
    );
  }

  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const res = await client.query<{ database_name: string; table_count: number }>(`
      SELECT
        current_database() AS database_name,
        (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public') AS table_count
    `);
    const row = res.rows[0];
    const databaseName = row?.database_name || "";
    const tableCount = Number(row?.table_count ?? 0);

    if (!databaseName || (urlDbName && databaseName !== urlDbName)) {
      throw new BackupTargetError(
        `Database identity mismatch: connected database '${databaseName}' does not match URL database '${urlDbName}'.`,
      );
    }
    if (expectedDatabaseName && databaseName !== expectedDatabaseName) {
      throw new BackupTargetError(
        `Database identity mismatch: expected '${expectedDatabaseName}', connected to '${databaseName}'.`,
      );
    }
    if (target === "production" && (databaseName.toLowerCase() === "heliumdb" || tableCount <= 0)) {
      throw new BackupTargetError(
        `Database '${databaseName}' failed production identity verification (tables=${tableCount}).`,
      );
    }

    return { databaseName, tableCount, classification };
  } finally {
    await client.end().catch(() => {});
  }
}

async function withDatabaseLock<T>(databaseUrl: string, work: () => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '35min'");
    const result = await client.query("SELECT pg_try_advisory_xact_lock(183465, 1) AS acquired");
    if (!result.rows[0]?.acquired) throw new BackupInProgressError();
    // A transaction-scoped lock also works with Neon's pooled connections.
    const resultValue = await work();
    await client.query("COMMIT");
    return resultValue;
  } finally {
    await client.end();
  }
}

async function listBackupKeys(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let continuation: string | undefined;
  do {
    const result = await operationsS3.send(new ListObjectsV2Command({
      Bucket: DOCUMENTS_BUCKET, Prefix: prefix, ContinuationToken: continuation,
    }));
    for (const item of result.Contents || []) if (item.Key) keys.push(item.Key);
    continuation = result.IsTruncated ? result.NextContinuationToken : undefined;
    if (result.IsTruncated && !continuation) throw new Error("Incomplete S3 backup listing");
  } while (continuation);
  return keys;
}

export interface BackupDependencies {
  target: BackupTarget;
  databaseUrl?: string;
  expectedDatabaseName?: string;
  env?: NodeJS.ProcessEnv;
  now: () => Date;
  verifyIdentity: (databaseUrl: string, target: BackupTarget, expectedDatabaseName?: string) => Promise<BackupDatabaseIdentity>;
  lock: <T>(work: () => Promise<T>, databaseUrl: string) => Promise<T>;
  dump: (destination: string, databaseUrl: string) => Promise<void>;
  upload: (key: string, file: string, bytes: number) => Promise<void>;
  list: (prefix: string) => Promise<string[]>;
  remove: (keys: string[]) => Promise<void>;
  alert: (failure: BackupFailure) => Promise<unknown>;
}

const defaults: Omit<BackupDependencies, "target"> = {
  now: () => new Date(),
  verifyIdentity: (url, target, expectedDb) => verifyBackupDatabaseIdentity(url, target, expectedDb),
  lock: (work, url) => withDatabaseLock(url, work),
  dump: (file, url) => dumpDatabaseSql(file, url, BACKUP_TIMEOUT_MS),
  upload: async (Key, file, ContentLength) => {
    await operationsS3.send(new PutObjectCommand({
      Bucket: DOCUMENTS_BUCKET, Key, Body: createReadStream(file), ContentLength,
      ContentType: "application/gzip", ServerSideEncryption: "AES256",
      // Never overwrite a backup, even if two invocations share a timestamp.
      IfNoneMatch: "*",
    }));
  },
  list: listBackupKeys,
  remove: async keys => {
    for (let offset = 0; offset < keys.length; offset += 1000) {
      const result = await operationsS3.send(new DeleteObjectsCommand({
        Bucket: DOCUMENTS_BUCKET,
        Delete: { Objects: keys.slice(offset, offset + 1000).map(Key => ({ Key })), Quiet: true },
      }));
      if (result.Errors?.length) {
        // DeleteObjects can return HTTP 200 with per-object permission errors.
        // Preserve only a known code, never the returned keys or messages.
        throw Object.assign(new Error("S3 backup retention deletion failed"), {
          code: result.Errors.some(error => error.Code === "AccessDenied") ? "AccessDenied" : "BackupRetentionFailed",
        });
      }
    }
  },
  alert: failure => sendResendEmail({
    to: "dosh@truckingprosfinancial.com",
    subject: "Trucking Pros Financial — database backup failed",
    text: backupFailureEmail(failure),
    emailLog: { templateName: "database_backup_failed" },
  }),
};

export async function runDatabaseBackup(overrides: Partial<BackupDependencies> = {}) {
  const deps = { ...defaults, ...overrides };
  const resolved = resolveBackupTarget(
    { target: overrides.target, databaseUrl: overrides.databaseUrl },
    overrides.env ?? process.env,
  );
  let stage: BackupStage = "lock";
  try {
    const identity = await deps.verifyIdentity(
      resolved.databaseUrl,
      resolved.target,
      overrides.expectedDatabaseName,
    );
    if (resolved.target === "production" && identity.classification === "development") {
      throw new BackupTargetError(
        "Refusing to export a development database into the production backup namespace (backups/db/).",
      );
    }

    return await deps.lock(async () => {
      stage = "temporary-file";
      const directory = await mkdtemp(path.join(tmpdir(), "factorflux-db-backup-"));
      const file = path.join(directory, "database.sql.gz");
      try {
        const key = backupKey(deps.now(), resolved.target);
        if (resolved.target === "development" && key.startsWith(BACKUP_PREFIX)) {
          throw new BackupTargetError("Development backups must never enter backups/db/.");
        }
        stage = "sql-export";
        await deps.dump(file, resolved.databaseUrl);
        const { size: bytes } = await stat(file);
        if (!bytes) throw new Error("Database backup is empty");
        stage = "s3:PutObject";
        await deps.upload(key, file, bytes);
        // Retention happens only after a successful upload, and only affects
        // our exact filename pattern within the selected target namespace.
        stage = "s3:ListBucket";
        const obsolete = obsoleteBackups(await deps.list(resolved.prefix), resolved.target);
        if (obsolete.length) {
          stage = "s3:DeleteObject";
          await deps.remove(obsolete);
        }
        return {
          bucket: DOCUMENTS_BUCKET,
          key,
          bytes,
          deleted: obsolete.length,
          target: resolved.target,
          databaseName: identity.databaseName,
        };
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }, resolved.databaseUrl);
  } catch (error) {
    if (!(error instanceof BackupInProgressError) && !(error instanceof BackupTargetError)) {
      const failure = describeBackupFailure(stage, error);
      // Never emit raw exceptions, connection strings or unredacted stderr.
      console.error("[backup] failed", {
        bucket: DOCUMENTS_BUCKET,
        target: resolved.target,
        ...failure,
      });
      try { await deps.alert(failure); }
      catch { console.error("[backup] failure alert could not be delivered"); }
    }
    throw error;
  }
}

let scheduled = false;
export function startDatabaseBackupScheduler() {
  if (scheduled || process.env.NODE_ENV !== "production") return;
  scheduled = true;
  cron.schedule("0 3 * * *", () => {
    void runDatabaseBackup({ target: "production" })
      .then(result => console.log("[backup] completed", result))
      .catch(error => {
        if (error instanceof BackupInProgressError) console.log("[backup] skipped: backup already running");
      });
  }, { timezone: "UTC" });
  console.log("[backup] nightly schedule enabled: 03:00 UTC");
}
