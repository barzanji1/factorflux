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

export interface DurableEarlPendingAction {
  actionId: string;
  userId: string;
  tool: string;
  args: Record<string, unknown>;
  status: "pending" | "consumed";
  createdAt: string;
  expiresAt: string;
  consumedAt?: string;
}

export type ClaimEarlApprovalResult =
  | { kind: "claimed"; action: DurableEarlPendingAction }
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "already_consumed" }
  | { kind: "forbidden" };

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

    if (entry.status !== "pending") {
      return { kind: "already_consumed" };
    }

    const expiresAtMs = Date.parse(String(entry.expiresAt ?? ""));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
      const expiredEntry = { ...entry, status: "expired", expiredAt: new Date().toISOString() };
      await tx.update(aiChatLogs).set({ messages: [expiredEntry] }).where(eq(aiChatLogs.id, row.id));
      return { kind: "expired" };
    }

    const consumedAt = new Date().toISOString();
    const consumedEntry: DurableEarlPendingAction = {
      actionId: String(entry.actionId),
      userId: String(entry.userId),
      tool: String(entry.tool),
      args: entry.args && typeof entry.args === "object" ? entry.args : {},
      status: "consumed",
      createdAt: String(entry.createdAt),
      expiresAt: String(entry.expiresAt),
      consumedAt,
    };

    await tx
      .update(aiChatLogs)
      .set({ messages: [{ ...entry, status: "consumed", consumedAt }] })
      .where(eq(aiChatLogs.id, row.id));

    return { kind: "claimed", action: consumedEntry };
  });
}
