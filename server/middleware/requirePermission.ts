import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { users } from "@shared/schema";
import { ROLE_DEFAULT_PERMISSIONS } from "@shared/schema";
import { getOperationalRuleGrantedPermissions } from "../services/operationalRules";

const DENIED_MESSAGE = "You don't have permission to access this resource";
// The API-prefix guard and route-specific guards validate the same request.
// Share only that request's lookup, never an account/role across HTTP requests.
const currentUsers = new WeakMap<Request, { id: string; lookup: Promise<typeof users.$inferSelect | undefined> }>();

function sessionUser(req: Request): any {
  return (req.session as any)?.user;
}

export async function auditAuthorizationDenial(req: Request, user: any, permission: string) {
  // Activities are the existing, durable audit trail. Logging is deliberately
  // best-effort: an unavailable audit table must never turn a 403 into a 500.
  try {
    await storage.createActivity({
      userId: user?.id,
      type: "permission_denied",
      description: `Permission denied: ${permission}`,
      entityType: "api",
      metadata: { method: req.method, path: req.originalUrl, permission },
    } as any);
  } catch (error) {
    console.warn("[permissions] denial audit failed:", error instanceof Error ? error.message : "unknown error");
  }
}

export async function authenticateCurrentUser(req: Request, res: Response, next: NextFunction) {
  return authenticateUser(req, res, next, true);
}

// Presence only updates its server-owned JSON field directly in PostgreSQL.
// Saving a stale request's entire session could overwrite a newer heartbeat
// or recreate a logged-out session. Cookie touches remain managed by the store.
export async function authenticateCurrentUserReadOnly(req: Request, res: Response, next: NextFunction) {
  return authenticateUser(req, res, next, false);
}

async function authenticateUser(req: Request, res: Response, next: NextFunction, persistIdentity: boolean) {
  const stored = sessionUser(req);
  if (!stored?.id) return res.status(401).json({ message: "Authentication required" });

  try {
    let cached = currentUsers.get(req);
    if (!cached || cached.id !== stored.id) {
      const lookup = db.select().from(users).where(eq(users.id, stored.id)).limit(1)
        .then(rows => rows[0]);
      cached = { id: stored.id, lookup };
      currentUsers.set(req, cached);
    }
    const current = await cached.lookup;
    if (!current) return res.status(401).json({ message: "Authentication required" });
    if (current.status === "suspended") {
      return res.status(403).json({ message: "Your account has been suspended. Contact your administrator." });
    }
    if (current.status === "inactive") {
      return res.status(403).json({ message: "This account has been deactivated." });
    }
    const user = {
      ...stored,
      id: current.id,
      username: current.email || current.id,
      name: `${current.firstName || ""} ${current.lastName || ""}`.trim(),
      role: current.role,
      firstName: current.firstName || "",
      lastName: current.lastName || "",
      verified: current.verified ?? false,
      profileImageUrl: current.profileImageUrl || "",
    };
    if (persistIdentity) (req.session as any).user = user;
    (req as any).user = user;
    next();
  } catch (error) {
    console.error("[auth] current user lookup failed:", error);
    return res.status(500).json({ message: "Unable to verify authentication" });
  }
}

function satisfiesPermission(permissions: readonly string[], required: string): boolean {
  if (permissions.includes(required)) return true;
  // Full financial "reports" holders also satisfy granular "ar_reviews",
  // while "ar_reviews" alone NEVER unlocks unrelated financial "reports".
  if (required === "ar_reviews" && permissions.includes("reports")) return true;
  return false;
}

export function requirePermission(permission: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    await authenticateCurrentUser(req, res, async () => {
      const user = (req as any).user;
      if (user.role === "admin") return next();
      if (user.role === "employee" && req.path.startsWith("/admin")) {
        await auditAuthorizationDenial(req, user, "admin");
        return res.status(403).json({ message: DENIED_MESSAGE });
      }
      try {
        const cache = ((req as any).__permissionCache ??= new Map<string, string[]>()) as Map<string, string[]>;
        let permissions = cache.get(user.id);
        if (!permissions) {
          const base = await storage.getUserPermissions(user.id);
          const resolvedBase = base.length
            ? base.filter((p) => p !== "__none__")
            : (ROLE_DEFAULT_PERMISSIONS[user.role] ?? ROLE_DEFAULT_PERMISSIONS.employee);
          const ruleGrants = await getOperationalRuleGrantedPermissions(user.id, user.role);
          permissions = Array.from(new Set([...resolvedBase, ...ruleGrants]));
          cache.set(user.id, permissions);
        }
        if (!satisfiesPermission(permissions, permission)) {
          await auditAuthorizationDenial(req, user, permission);
          return res.status(403).json({ message: DENIED_MESSAGE });
        }
        return next();
      } catch (error) {
        console.error("[permissions] lookup failed:", error);
        return res.status(500).json({ message: "Unable to verify permission" });
      }
    });
  };
}

export function requireAnyPermission(permissions: readonly string[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    await authenticateCurrentUser(req, res, async () => {
      const user = (req as any).user;
      if (user.role === "admin") return next();
      if (user.role === "employee" && req.path.startsWith("/admin")) {
        await auditAuthorizationDenial(req, user, "any:" + permissions.join(","));
        return res.status(403).json({ message: DENIED_MESSAGE });
      }
      try {
        const cache = ((req as any).__permissionCache ??= new Map<string, string[]>()) as Map<string, string[]>;
        let granted = cache.get(user.id);
        if (!granted) {
          const base = await storage.getUserPermissions(user.id);
          const resolvedBase = base.length
            ? base.filter((p) => p !== "__none__")
            : (ROLE_DEFAULT_PERMISSIONS[user.role] ?? ROLE_DEFAULT_PERMISSIONS.employee);
          const ruleGrants = await getOperationalRuleGrantedPermissions(user.id, user.role);
          granted = Array.from(new Set([...resolvedBase, ...ruleGrants]));
          cache.set(user.id, granted);
        }
        if (!permissions.some((permission) => granted!.includes(permission))) {
          await auditAuthorizationDenial(req, user, "any:" + permissions.join(","));
          return res.status(403).json({ message: DENIED_MESSAGE });
        }
        return next();
      } catch (error) {
        console.error("[permissions] lookup failed:", error);
        return res.status(500).json({ message: "Unable to verify permission" });
      }
    });
  };
}

export { DENIED_MESSAGE };