// Explicit CLI only; no startup/deploy hooks, app routes or schedulers.
import pg from "pg";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { databaseConfig } from "../server/databaseConfig";
import { primaryKeyRepairs, repairPrimaryKey, RepairGuardError } from "./lib/primary-key-repair";

if (!process.argv.includes("--apply-authorized-phase2"))
  throw new Error("Explicit --apply-authorized-phase2 acknowledgement required.");
const config = databaseConfig();
if (process.env.NODE_ENV !== "production" || config.source !== "RAILWAY_DATABASE_URL")
  throw new Error("Explicit external Railway production target required.");
const audit = JSON.parse(await readFile("generated-artifacts/stabilization/phase2/before/integrity-audit.json","utf8"));
if (audit.failures.length || !audit.readOnly || audit.source !== "RAILWAY_DATABASE_URL"
  || Date.now() - Date.parse(audit.capturedAt) > 4 * 3600_000)
  throw new Error("A complete recent read-only Railway preflight is required.");
const out = "generated-artifacts/stabilization/phase2";
await mkdir(out,{recursive:true});
const pool = new pg.Pool({connectionString:config.connectionString,max:1,connectionTimeoutMillis:10000,
  application_name:"factorflux_stabilization_phase2"});
const client = await pool.connect();
const receipts: unknown[] = [];
try {
  for (const spec of primaryKeyRepairs) {
    const receipt = await repairPrimaryKey(client,spec);
    receipts.push(receipt);
    await writeFile(`${out}/${spec.migration}-${spec.table}-receipt.json`,JSON.stringify(receipt,null,2));
    console.log(JSON.stringify(receipt));
  }
  await writeFile(`${out}/repair-receipts.json`,JSON.stringify(receipts,null,2));
} catch(error:any) {
  const failure = {at:new Date().toISOString(),committedOrSkipped:receipts.length,
    code:error.code??"REPAIR_GUARD",reason:error instanceof RepairGuardError?error.reason:undefined};
  await writeFile(`${out}/repair-stop.json`,JSON.stringify(failure,null,2));
  console.error(JSON.stringify(failure));
  process.exitCode=1;
} finally {
  client.release();
  await pool.end();
}
