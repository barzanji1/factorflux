// Production bundle, disposable PostgreSQL, and dummy credentials only.
// Never inherits application secrets or connects to an application database.
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
const dir = await mkdtemp(join(tmpdir(), "ff-recovery-"));
const dbPort = await freePort();
const httpPort = await freePort();
const env = {
  PATH: process.env.PATH, HOME: dir, LANG: "C.UTF-8",
  NODE_ENV: "production", PORT: String(httpPort),
  DATABASE_URL: `postgresql://recovery_fixture@127.0.0.1:${dbPort}/postgres`,
  NEON_DATABASE_URL: `postgresql://recovery_fixture@127.0.0.1:${dbPort}/postgres`,
  RAILWAY_DATABASE_URL: `postgresql://recovery_fixture@127.0.0.1:${dbPort}/postgres`,
  SESSION_SECRET: "disposable-recovery-test-only",
  DB_CONNECTION_TIMEOUT_MS: "1000", DB_STATEMENT_TIMEOUT_MS: "1000",
  AWS_EC2_METADATA_DISABLED: "true", AWS_REGION: "us-east-2",
  AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture",
  AWS_S3_BUCKET: "fixture-never-send",
};
const pg = args => execFileSync(args[0], args.slice(1), {
  env, stdio: "pipe", timeout: 30_000,
});
const base = `http://127.0.0.1:${httpPort}`;
let child, running = false, exited;
let logs = "";
const checks = [];
async function waitStatus(path, status, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (exited) throw new Error(`Production process exited (${exited.code}, ${exited.signal})`);
    try {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(2500) });
      await response.text();
      if (response.status === status) return Date.now() - started;
    } catch {}
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${path} status ${status}`);
}
try {
  await mkdir(join(dir, "socket"));
  pg(["initdb", "-D", join(dir, "data"), "-U", "recovery_fixture", "-A", "trust", "--no-locale"]);
  const began = Date.now();
  child = spawn(process.execPath, ["dist/index.js"], { env, cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", data => { logs = (logs + data).slice(-200000); });
  child.stderr.on("data", data => { logs = (logs + data).slice(-200000); });
  const exit = new Promise(resolve => child.once("exit", (code, signal) => {
    exited = { code, signal }; resolve(exited);
  }));
  await waitStatus("/login", 200);
  checks.push({ check: "cold_start_with_database_unreachable", passed: true, firstLoginMs: Date.now() - began });
  for (const path of ["/", "/login", "/portal/login", "/broker/login", "/client/login"]) {
    const response = await fetch(base + path, { headers: { Cookie: "connect.sid=stale-fixture" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-factorflux-response"), "express");
    assert.ok(response.headers.get("x-request-id"));
    assert.match(await response.text(), /<!doctype html>/i);
  }
  await waitStatus("/health/ready", 503);
  await waitStatus("/health/live", 200);
  checks.push({ check: "database_down_login_available_readiness_unhealthy", passed: true });
  pg(["pg_ctl", "-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
    "-o", `-h 127.0.0.1 -p ${dbPort} -k ${dir}/socket -F`, "-w", "start"]);
  running = true;
  await waitStatus("/health/ready", 200);
  await waitStatus("/login", 200);
  checks.push({ check: "database_started_readiness_recovered_without_app_restart", passed: true });
  pg(["pg_ctl", "-D", join(dir, "data"), "-m", "immediate", "-w", "stop"]);
  running = false;
  await waitStatus("/health/ready", 503);
  await waitStatus("/login", 200);
  await waitStatus("/health/live", 200);
  checks.push({ check: "abrupt_database_loss_login_available_readiness_unhealthy", passed: true });
  pg(["pg_ctl", "-D", join(dir, "data"), "-l", join(dir, "postgres.log"),
    "-o", `-h 127.0.0.1 -p ${dbPort} -k ${dir}/socket -F`, "-w", "start"]);
  running = true;
  await waitStatus("/health/ready", 200);
  checks.push({ check: "database_restarted_readiness_recovered", passed: true });
  child.kill("SIGTERM");
  const result = await Promise.race([exit, delay(15000).then(() => { throw new Error("Shutdown timed out"); })]);
  assert.equal(result.code, 0);
  assert.match(logs, /graceful_shutdown_complete/);
  checks.push({ check: "sigterm_graceful_shutdown_exited_zero", passed: true });
  console.log(JSON.stringify({ isolated: true, checks }, null, 2));
  const output = resolve("generated-artifacts/backend-incident");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "startup-recovery.json"), JSON.stringify({ isolated: true, checks }, null, 2));
} catch (error) {
  console.error(error.message);
  // Child has only dummy credentials and an empty disposable database.
  console.error(logs.slice(-12000));
  process.exitCode = 1;
} finally {
  child?.kill("SIGKILL");
  if (running) {
    try { pg(["pg_ctl", "-D", join(dir, "data"), "-m", "immediate", "-w", "stop"]); } catch {}
  }
  await rm(dir, { recursive: true, force: true });
}
