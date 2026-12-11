export type FactorFluxRuntimeRole = "all" | "web" | "worker";
export type HostingPlatform = "railway" | "replit" | "self_hosted";

export interface RuntimeRoleConfig {
  role: FactorFluxRuntimeRole;
  hostPlatform: HostingPlatform;
  workersEnabled: boolean;
  schedulersEnabled: boolean;
  sessionPruneEnabled: boolean;
  reason: string;
}

function parseOptionalBool(raw: string | undefined): boolean | undefined {
  if (raw == null) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on", "enabled"].includes(normalized)) return true;
  if (["0", "false", "no", "off", "disabled"].includes(normalized)) return false;
  return undefined;
}

export function detectHostingPlatform(env: NodeJS.ProcessEnv = process.env): HostingPlatform {
  if (env.RAILWAY_ENVIRONMENT || env.RAILWAY_SERVICE_ID || env.RAILWAY_PROJECT_ID) {
    return "railway";
  }
  if (env.REPL_ID || env.REPLIT_DEPLOYMENT || env.REPL_SLUG) {
    return "replit";
  }
  return "self_hosted";
}

/**
 * Resolves explicit runtime role and background worker/scheduler activation controls.
 *
 * - FACTORFLUX_RUNTIME_ROLE=web disables all background workers, cron schedulers,
 *   startup OCR recovery, and hourly session pruning so a standby/secondary host
 *   never duplicates background database load or contends for worker leases.
 * - BACKGROUND_WORKERS_ENABLED=false explicitly disables all background workers and
 *   schedulers regardless of role.
 * - SCHEDULERS_ENABLED=false disables periodic/cron schedulers independently.
 */
export function resolveRuntimeRoleConfig(env: NodeJS.ProcessEnv = process.env): RuntimeRoleConfig {
  const hostPlatform = detectHostingPlatform(env);
  const rawRole = (env.FACTORFLUX_RUNTIME_ROLE || "all").trim().toLowerCase();
  const role: FactorFluxRuntimeRole =
    rawRole === "web" || rawRole === "web_only" || rawRole === "standby"
      ? "web"
      : rawRole === "worker"
        ? "worker"
        : "all";

  const explicitWorkers = parseOptionalBool(env.BACKGROUND_WORKERS_ENABLED);
  const explicitSchedulers = parseOptionalBool(env.SCHEDULERS_ENABLED);

  let workersEnabled = role !== "web";
  let reason = role === "web" ? "runtime_role_web" : "default_all";

  if (explicitWorkers !== undefined) {
    workersEnabled = explicitWorkers;
    reason = explicitWorkers ? "explicit_workers_enabled" : "explicit_workers_disabled";
  }

  let schedulersEnabled = workersEnabled;
  if (explicitSchedulers !== undefined) {
    schedulersEnabled = explicitSchedulers;
    if (!explicitSchedulers && workersEnabled) {
      reason = "explicit_schedulers_disabled";
    }
  }

  // Only prune the shared sessions table on instances allowed to run background maintenance.
  const sessionPruneEnabled = workersEnabled || schedulersEnabled;

  return {
    role,
    hostPlatform,
    workersEnabled,
    schedulersEnabled,
    sessionPruneEnabled,
    reason,
  };
}
