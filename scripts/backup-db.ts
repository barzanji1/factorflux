import { runDatabaseBackup, type BackupTarget } from "../server/services/databaseBackup";
import { BACKUP_TIMEOUT_MS } from "../server/services/sqlBackup";

const targetFlagIdx = process.argv.indexOf("--target");
const rawTarget = (targetFlagIdx >= 0 ? process.argv[targetFlagIdx + 1] : process.env.BACKUP_TARGET)?.trim();
const target = rawTarget === "production" || rawTarget === "development" ? (rawTarget as BackupTarget) : undefined;

try {
  console.info("[backup] Starting SQL backup", { timeoutMs: BACKUP_TIMEOUT_MS, target: target ?? "unspecified" });
  console.log(JSON.stringify(await runDatabaseBackup({ target })));
} catch (error: any) {
  // The shared runner sends the failure alert; never print connection strings.
  console.error("Database backup failed:", error?.name === "BackupTargetError" ? error.message : "see the backup log and alert email.");
  process.exitCode = 1;
}
