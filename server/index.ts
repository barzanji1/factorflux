import { ensureAccessApplications } from "./services/accessApplicationsSchema";
import { Sentry, sentryRequestHandler } from "./instrumentation";
import express, { type Request, type Response, type NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import compression from "compression";
import path from "path";
import fs from "fs";
import { createServer } from "node:http";

import { registerRoutes, initializeRouteBackgroundWork } from "./routes";
import { apiNotFound } from "./apiNotFound";
import { serveStatic, serveStaticAssets, servePublicEntryPages } from "./static";
import { applicationResponseIdentity, listenBeforeInitialization, requireApplicationInitialized } from "./startup";
import { log } from "./log";
import { startAuthorityScheduler } from "./services/authorityScheduler";
import { recoverStuckOcrJobs } from "./services/jobQueue";
import { ensureDevAdmin } from "./services/devAdminBootstrap";
import { startBrokerCreditScheduler } from "./services/brokerCreditEngine";
import { emailActorContext } from "./services/emailContext";
import { startDatabaseBackupScheduler } from "./services/databaseBackup";
import { startServiceTicketEmailWorker } from "./services/serviceTickets";
import { registerHealthRoute } from "./routes/maintenance";
import { startBrokerActivityWorker } from "./services/brokerActivityDelivery";
import { startClientPushWorker } from "./services/clientPush";
import { startSmsWorker } from "./services/sms";
import { closeDatabasePools, isTransientDbError, pool } from "./db";
import { requestTiming } from "./performance";
import {
  setShuttingDown,
  startRuntimeObservability,
  stopAllBackgroundWorkers,
  getRuntimeMetrics,
} from "./services/runtimeObservability";
import { resolveRuntimeRoleConfig } from "./services/runtimeRole";

const runtimeRole = resolveRuntimeRoleConfig();
const app = express();
app.use(applicationResponseIdentity(getRuntimeMetrics().bootId));
app.use(sentryRequestHandler);
app.use(requestTiming);
// Health probes never touch sessions: dependency failures must still return structured JSON.
registerHealthRoute(app);

// Trust Replit's HTTPS proxy so secure cookies work in production
app.set("trust proxy", 1);

const uploadsDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET must be set in environment variables");
}

const PgSession = connectPgSimple(session);

const isProduction = process.env.NODE_ENV === "production";

if (isProduction) {
  app.use(compression({ threshold: 1024 }));
  serveStaticAssets(app);
  servePublicEntryPages(app);
}

app.use("/api", requireApplicationInitialized);

const sessionMiddleware = session({
  store: new PgSession({
    pool,
    tableName: "sessions",
    // Prune expired sessions hourly only on instances with background maintenance enabled.
    pruneSessionInterval: runtimeRole.sessionPruneEnabled ? 60 * 60 : false,
    errorLog: (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        event: "session_store_error",
        message: msg.slice(0, 200),
      }));
    },
  }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    secure: isProduction,
    httpOnly: true,
    sameSite: "lax",
    maxAge: 8 * 60 * 60 * 1000, // 8 hours
  },
});

// Scope database-backed sessions strictly to /api routes so static SPA pages
// (/login, /portal/login, /broker/login, /) render even during transient DB outages.
app.use("/api", sessionMiddleware);

app.use(express.json({ verify(req: any, _res, buffer) {
  if (req.originalUrl.split("?")[0] === "/api/webhooks/resend") req.rawBody = Buffer.from(buffer);
} }));
app.use(express.urlencoded({ extended: false }));
app.use("/api", emailActorContext);

app.use("/uploads", express.static(uploadsDir));

let processHandlersInstalled = false;
function installProcessErrorLogging() {
  if (processHandlersInstalled) return;
  processHandlersInstalled = true;

  process.on("unhandledRejection", (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "unhandled_rejection",
      code: (err as any)?.code ?? "UNKNOWN",
      message: err.message.slice(0, 300),
    }));
    Sentry.captureException(err);
  });

  process.on("uncaughtExceptionMonitor", (err) => {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "fatal",
      event: "uncaught_exception",
      code: (err as any)?.code ?? "UNKNOWN",
      message: err.message.slice(0, 300),
    }));
    Sentry.captureException(err);
  });
}

let shutdownInProgress = false;
function installGracefulShutdown(server: import("node:http").Server) {
  const shutdown = (signal: string) => {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    setShuttingDown(true);

    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      event: "graceful_shutdown_started",
      signal,
    }));

    const stoppedWorkers = stopAllBackgroundWorkers();

    const forceTimer = setTimeout(() => {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        event: "graceful_shutdown_timeout",
        signal,
        stoppedWorkers,
      }));
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async (closeErr) => {
      try {
        await closeDatabasePools();
        await Sentry.flush(2000).catch(() => {});
      } catch {
        // Best-effort cleanup during exit
      } finally {
        clearTimeout(forceTimer);
        console.log(JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "info",
          event: "graceful_shutdown_complete",
          signal,
          stoppedWorkers,
          closeError: closeErr?.message ?? null,
        }));
        process.exit(closeErr ? 1 : 0);
      }
    });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

export async function startServer(
  port = parseInt(process.env.PORT || "5000", 10)
) {
  installProcessErrorLogging();
  const server = createServer(app);
  const initialize = async () => {
  try {
    await pool.query(`
      ALTER TABLE documents
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS deleted_by VARCHAR REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS documents_active_client_idx
        ON documents (client_id, created_at DESC)
        WHERE deleted_at IS NULL;
      ALTER TABLE document_folders
        ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS deleted_by VARCHAR REFERENCES users(id) ON DELETE SET NULL;
      DROP INDEX IF EXISTS document_folders_owner_name_key;
      CREATE UNIQUE INDEX IF NOT EXISTS document_folders_active_scope_name_key
        ON document_folders (COALESCE(client_id, 0), COALESCE(parent_id, 0), lower(btrim(name)))
        WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS document_folders_active_parent_client_idx
        ON document_folders (client_id, parent_id, id)
        WHERE deleted_at IS NULL;
    `);
    log("[MIGRATION] 0095_documents_soft_delete_and_carrier_folders verified");
  } catch (err) {
    console.error("[MIGRATION] 0095_documents_soft_delete_and_carrier_folders failed:", err);
  }
  try {
    await ensureAccessApplications(pool);
    log("[MIGRATION] 0096_access_applications verified");
  } catch (err) {
    console.error("[MIGRATION] 0096_access_applications failed:", err);
  }
  await registerRoutes(app, server);
  app.use("/api", apiNotFound);

  const isDev = process.env.NODE_ENV === "development";

  if (isDev) {
    // Do not let the production bundler hoist Vite's config/plugin imports.
    // The source module is only resolved by the development tsx process.
    const developmentServerModule = "./vite";
    const { setupVite }: typeof import("./vite") = await import(developmentServerModule);
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  Sentry.setupExpressErrorHandler(app);

  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const transientDb = isTransientDbError(err);
    const status = transientDb ? 503 : (err?.status || err?.statusCode || 500);
    const publicMessage = transientDb
      ? "Service temporarily unavailable. Please retry shortly."
      : status >= 500
        ? "Internal Server Error"
        : (err?.message || "Request failed");

    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: transientDb ? "transient_db_error" : "http_error",
      method: req.method,
      path: req.path,
      status,
      code: typeof err?.code === "string" ? err.code : undefined,
      message: typeof err?.message === "string" ? err.message.slice(0, 300) : "Unknown error",
    }));

    if (!res.headersSent) {
      if (transientDb) {
        res.setHeader("Retry-After", "5");
      }
      res.status(status).json(
        transientDb ? { message: publicMessage, retryAfter: 5 } : { message: publicMessage }
      );
    }
  });

  };

  await listenBeforeInitialization(server, port, async () => {
  installGracefulShutdown(server);
  startRuntimeObservability();
  log(`serving on port ${port}`);
  await initialize();
  });
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), event: "application_initialized",
    bootId: getRuntimeMetrics().bootId,
    runtimeRole: runtimeRole.role,
    hostPlatform: runtimeRole.hostPlatform,
    workersEnabled: runtimeRole.workersEnabled,
    schedulersEnabled: runtimeRole.schedulersEnabled,
    reason: runtimeRole.reason,
  }));

  // Optional database work must never hold the public listener hostage.
  void ensureDevAdmin().catch(err => console.warn("[devAdminBootstrap] non-fatal startup warning:", err?.message));

  if (runtimeRole.schedulersEnabled) {
    void initializeRouteBackgroundWork().catch(err => console.warn("[startup] background initialization failed:", err?.message));
    startAuthorityScheduler();
    startBrokerCreditScheduler();
    startDatabaseBackupScheduler();
    import("./services/brokerCollections")
      .then(m => m.startBrokerCollectionsScheduler())
      .catch(e => console.warn("[brokerCollections] startup error:", e?.message));
    import("./services/invoiceAgingEngine")
      .then(m => m.startInvoiceAgingScheduler())
      .catch(e => console.warn("[agingScheduler] startup error:", e?.message));
    import("./services/calendarScheduler")
      .then(m => m.startCalendarScheduler())
      .catch(e => console.warn("[calendarScheduler] startup error:", e?.message));
  } else {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      event: "schedulers_disabled",
      role: runtimeRole.role,
      hostPlatform: runtimeRole.hostPlatform,
      reason: runtimeRole.reason,
    }));
  }

  if (runtimeRole.workersEnabled) {
    startServiceTicketEmailWorker();
    startBrokerActivityWorker();
    startClientPushWorker();
    startSmsWorker();
    import("./services/emailBroadcast")
      .then(m => m.startEmailBroadcastWorker())
      .catch(e => console.error("[emailBroadcast] startup error:", e?.message));

    // Recover any jobs that were stuck in "queued"/"processing" before the restart
    recoverStuckOcrJobs().catch(e =>
      console.warn("[JobQueue] Startup recovery error:", e?.message)
    );
  } else {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      event: "background_workers_disabled",
      role: runtimeRole.role,
      hostPlatform: runtimeRole.hostPlatform,
      reason: runtimeRole.reason,
    }));
  }

  import("./services/seedTemplates").then(m => m.seedDefaultTemplates()).catch(e =>
    console.warn("[templateSeed] error:", e?.message)
  );

  // Validate Operational Rules Engine schema at startup (no request-time DDL)
  import("./services/operationalRules").then(m => m.validateOperationalRulesSchema()).catch(e =>
    console.warn("[operationalRules] schema validation error:", e?.message)
  );

  // Seed default document validation rules (no-op if already seeded)
  import("./services/docValidation").then(m => m.seedDocumentRules()).catch(e =>
    console.warn("[docValidation] seed error:", e?.message)
  );

  return server;
}

if (process.env.ELECTRON_RUN_AS_NODE !== "1") {
  startServer().catch(async (err) => {
    Sentry.captureException(err);
    console.error("Failed to start server:", err);
    await Sentry.flush(2000);
    process.exit(1);
  });
}
