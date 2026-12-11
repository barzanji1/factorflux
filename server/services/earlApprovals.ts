import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { aiChatLogs } from "@shared/schema";

export const EARL_ACTION_TTL_MS = 5 * 60 * 1000;

/** Strict allowlist of confirmation-gated mutation tools Earl may propose. */
export const EARL_ALLOWED_MUTATION_TOOLS = new Set([
  "hold_invoice",
  "assign_task",
  "send_carrier_message",
  "resend_broker_confirmation",
]);

/**
 * Financial mutations Earl must NEVER execute or propose directly:
 * funding, payouts, settlement, chargebacks, reserve adjustments, invoice creation.
 */
export function isEarlMutationToolAllowed(tool: string): boolean {
  return EARL_ALLOWED_MUTATION_TOOLS.has(tool);
}

export type EarlApprovalStatus = "pending" | "executing" | "completed" | "failed" | "revoked" | "expired";

export interface DurableEarlPendingAction {
  actionId: string;
  userId: string;
  tool: string;
  args: Record<string, unknown>;
  status: EarlApprovalStatus;
  createdAt: string;
  expiresAt: string;
  claimedAt?: string;
  completedAt?: string;
  failedAt?: string;
  revokedAt?: string;
  failureReason?: string;
}

export type ClaimEarlApprovalResult =
  | { kind: "claimed"; action: DurableEarlPendingAction }
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "already_executing" }
  | { kind: "already_completed" }
  | { kind: "already_failed"; reason?: string }
  | { kind: "already_revoked" }
  | { kind: "forbidden" };

export type EarlApprovalFinalizeOutcome =
  | { status: "completed" }
  | { status: "failed"; reason: string }
  | { status: "revoked"; reason: string };

const APPROVAL_LABELS: Record<string, string> = {
  hold_invoice: "Place invoice on hold",
  assign_task: "Create and assign task",
  send_carrier_message: "Send carrier portal message",
  resend_broker_confirmation: "Resend broker confirmation",
};

export function describeEarlApproval(tool: string, args: Record<string, unknown>): { title: string; description: string } {
  const title = APPROVAL_LABELS[tool] ?? tool.replace(/_/g, " ");
  const description =
    tool === "resend_broker_confirmation"
      ? `Resend broker receipt confirmation for invoice ${args.invoice_id}`
      : tool === "hold_invoice"
        ? `Place invoice ${args.invoice_id} on hold for: ${args.reason}`
        : tool === "assign_task"
          ? `Assign task “${args.title}” to ${args.assigned_to}`
          : `Send a message to carrier ${args.carrier_id}`;
  return { title, description };
}

/**
 * Persists a pending approval in PostgreSQL (ai_chat_logs) so confirmations survive
 * container restarts, work across autoscale instances, and can be claimed atomically once.
 */
export async function createDurableEarlApproval(params: {
  userId: string;
  tool: string;
  args: Record<string, unknown>;
  ttlMs?: number;
}): Promise<{
  id: string;
  tool: string;
  title: string;
  description: string;
  expiresAt: string;
}> {
  if (!isEarlMutationToolAllowed(params.tool)) {
    throw new Error(`Tool '${params.tool}' is not permitted for approval workflows.`);
  }
  const actionId = crypto.randomBytes(24).toString("hex");
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + (params.ttlMs ?? EARL_ACTION_TTL_MS)).toISOString();

  const record = {
    role: "approval_store",
    kind: "earl_pending_action",
    actionId,
    userId: params.userId,
    tool: params.tool,
    args: params.args,
    status: "pending" as const,
    createdAt,
    expiresAt,
  };

  await db.insert(aiChatLogs).values({
    userId: params.userId,
    messages: [record],
  });

  const { title, description } = describeEarlApproval(params.tool, params.args);
  return { id: actionId, tool: params.tool, title, description, expiresAt };
}

/**
 * Atomically claims a pending approval inside a database transaction with row-level locking
 * (FOR UPDATE) so concurrent or repeated confirm requests can NEVER execute the same action twice.
 */
export async function claimDurableEarlApproval(
  actionId: string,
  requestingUserId: string,
): Promise<ClaimEarlApprovalResult> {
  if (!/^[a-f0-9]{16,128}$/i.test(actionId)) {
    return { kind: "not_found" };
  }

  return db.transaction(async tx => {
    const found = await tx.execute<{ id: number; user_id: string | null; messages: any }>(sql`
      SELECT id, user_id, messages
      FROM ai_chat_logs
      WHERE messages->0->>'kind' = 'earl_pending_action'
        AND messages->0->>'actionId' = ${actionId}
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
    `);

    const row = found.rows[0];
    if (!row) return { kind: "not_found" };

    const entry = Array.isArray(row.messages) ? row.messages[0] : null;
    if (!entry || entry.kind !== "earl_pending_action") return { kind: "not_found" };

    if (entry.userId !== requestingUserId) {
      return { kind: "forbidden" };
    }

    if (entry.status === "executing") {
      return { kind: "already_executing" };
    }
    if (entry.status === "completed" || entry.status === "consumed") {
      return { kind: "already_completed" };
    }
    if (entry.status === "failed") {
      return { kind: "already_failed", reason: typeof entry.failureReason === "string" ? entry.failureReason : undefined };
    }
    if (entry.status === "revoked") {
      return { kind: "already_revoked" };
    }
    if (entry.status === "expired") {
      return { kind: "expired" };
    }
    if (entry.status !== "pending") {
      return { kind: "already_executing" };
    }

    const expiresAtMs = Date.parse(String(entry.expiresAt ?? ""));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
      const expiredEntry = { ...entry, status: "expired", expiredAt: new Date().toISOString() };
      await tx.update(aiChatLogs).set({ messages: [expiredEntry] }).where(eq(aiChatLogs.id, row.id));
      return { kind: "expired" };
    }

    const claimedAt = new Date().toISOString();
    const executingEntry: DurableEarlPendingAction = {
      actionId: String(entry.actionId),
      userId: String(entry.userId),
      tool: String(entry.tool),
      args: entry.args && typeof entry.args === "object" ? entry.args : {},
      status: "executing",
      createdAt: String(entry.createdAt),
      expiresAt: String(entry.expiresAt),
      claimedAt,
    };

    await tx
      .update(aiChatLogs)
      .set({ messages: [{ ...entry, status: "executing", claimedAt }] })
      .where(eq(aiChatLogs.id, row.id));

    return { kind: "claimed", action: executingEntry };
  });
}

/**
 * Transitions a claimed ('executing') approval to its terminal durable state
 * ('completed', 'failed', or 'revoked'). Never reverts to 'pending', so failed
 * or interrupted actions can never report false success or replay duplicates.
 */
export async function finalizeDurableEarlApproval(
  actionId: string,
  outcome: EarlApprovalFinalizeOutcome,
): Promise<boolean> {
  if (!/^[a-f0-9]{16,128}$/i.test(actionId)) return false;

  return db.transaction(async tx => {
    const found = await tx.execute<{ id: number; messages: any }>(sql`
      SELECT id, messages
      FROM ai_chat_logs
      WHERE messages->0->>'kind' = 'earl_pending_action'
        AND messages->0->>'actionId' = ${actionId}
      ORDER BY id DESC
      LIMIT 1
      FOR UPDATE
    `);
    const row = found.rows[0];
    if (!row) return false;

    const entry = Array.isArray(row.messages) ? row.messages[0] : null;
    if (!entry || entry.kind !== "earl_pending_action" || entry.status !== "executing") {
      return false;
    }

    const nowIso = new Date().toISOString();
    const updated =
      outcome.status === "completed"
        ? { ...entry, status: "completed", completedAt: nowIso }
        : outcome.status === "revoked"
          ? { ...entry, status: "revoked", revokedAt: nowIso, failureReason: outcome.reason.slice(0, 300) }
          : { ...entry, status: "failed", failedAt: nowIso, failureReason: outcome.reason.slice(0, 300) };

    await tx.update(aiChatLogs).set({ messages: [updated] }).where(eq(aiChatLogs.id, row.id));
    return true;
  });
}

export async function getDurableEarlApproval(actionId: string): Promise<DurableEarlPendingAction | null> {
  if (!/^[a-f0-9]{16,128}$/i.test(actionId)) return null;
  const found = await db.execute<{ messages: any }>(sql`
    SELECT messages
    FROM ai_chat_logs
    WHERE messages->0->>'kind' = 'earl_pending_action'
      AND messages->0->>'actionId' = ${actionId}
    ORDER BY id DESC
    LIMIT 1
  `);
  const entry = Array.isArray(found.rows[0]?.messages) ? found.rows[0].messages[0] : null;
  if (!entry || entry.kind !== "earl_pending_action") return null;
  return {
    actionId: String(entry.actionId),
    userId: String(entry.userId),
    tool: String(entry.tool),
    args: entry.args && typeof entry.args === "object" ? entry.args : {},
    status: entry.status as EarlApprovalStatus,
    createdAt: String(entry.createdAt),
    expiresAt: String(entry.expiresAt),
    claimedAt: entry.claimedAt ? String(entry.claimedAt) : undefined,
    completedAt: entry.completedAt ? String(entry.completedAt) : undefined,
    failedAt: entry.failedAt ? String(entry.failedAt) : undefined,
    revokedAt: entry.revokedAt ? String(entry.revokedAt) : undefined,
    failureReason: entry.failureReason ? String(entry.failureReason) : undefined,
  };
}
