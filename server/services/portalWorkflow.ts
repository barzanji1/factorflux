import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  brokers,
  carrierSubmissionDocs,
  carrierSubmissions,
  clients,
  submissionRevisions,
  users,
} from "../../shared/schema";
import {
  BILLING_METHODS,
  BillingValidationError,
  calculatePortalBilling,
  diffSubmissionSnapshots,
  hasMaterialFinancialChange,
  type BillingMethod,
  type SubmissionFinancialSnapshot,
} from "../../shared/portal-billing";
import { db, pool } from "../db";
import { storage } from "../storage";
import { evaluateSubmissionDocuments } from "./docValidation";
import { getSignedDownloadUrl, getSignedViewUrl } from "./s3Service";

export class PortalWorkflowError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = "PortalWorkflowError";
    this.status = status;
    this.details = details;
  }
}

export function isSubmissionLocked(sub: {
  status?: string | null;
  fundingStatus?: string | null;
  lockedAt?: Date | string | null;
}): boolean {
  return (
    sub.status === "funded" ||
    sub.fundingStatus === "funded" ||
    Boolean(sub.lockedAt)
  );
}

export function extractSnapshot(sub: Record<string, any>): SubmissionFinancialSnapshot {
  return {
    invoiceNumber: sub.invoiceNumber ?? sub.invoice_number ?? null,
    loadNumber: sub.loadNumber ?? sub.load_number ?? null,
    invoiceDate: sub.invoiceDate ? String(sub.invoiceDate).slice(0, 10) : sub.invoice_date ? String(sub.invoice_date).slice(0, 10) : null,
    billingMethod: sub.billingMethod ?? sub.billing_method ?? "flat_rate",
    hoursWorked: sub.hoursWorked != null ? String(sub.hoursWorked) : sub.hours_worked != null ? String(sub.hours_worked) : null,
    hourlyRate: sub.hourlyRate != null ? String(sub.hourlyRate) : sub.hourly_rate != null ? String(sub.hourly_rate) : null,
    quantity: sub.quantity != null ? String(sub.quantity) : null,
    unitRate: sub.unitRate != null ? String(sub.unitRate) : sub.unit_rate != null ? String(sub.unit_rate) : null,
    grossAmount: sub.grossAmount != null ? String(sub.grossAmount) : sub.gross_amount != null ? String(sub.gross_amount) : sub.amount != null ? String(sub.amount) : null,
    brokerFeePercent: sub.brokerFeePercent != null ? String(sub.brokerFeePercent) : sub.broker_fee_percent != null ? String(sub.broker_fee_percent) : "0.00",
    brokerFeeFixed: sub.brokerFeeFixed != null ? String(sub.brokerFeeFixed) : sub.broker_fee_fixed != null ? String(sub.broker_fee_fixed) : "0.00",
    brokerFeeAmount: sub.brokerFeeAmount != null ? String(sub.brokerFeeAmount) : sub.broker_fee_amount != null ? String(sub.broker_fee_amount) : "0.00",
    fuelSurchargePercent: sub.fuelSurchargePercent != null ? String(sub.fuelSurchargePercent) : sub.fuel_surcharge_percent != null ? String(sub.fuel_surcharge_percent) : "0.00",
    fuelSurchargeFixed: sub.fuelSurchargeFixed != null ? String(sub.fuelSurchargeFixed) : sub.fuel_surcharge_fixed != null ? String(sub.fuel_surcharge_fixed) : "0.00",
    fuelSurchargeAmount: sub.fuelSurchargeAmount != null ? String(sub.fuelSurchargeAmount) : sub.fuel_surcharge_amount != null ? String(sub.fuel_surcharge_amount) : "0.00",
    netAmount: sub.netAmount != null ? String(sub.netAmount) : sub.net_amount != null ? String(sub.net_amount) : sub.amount != null ? String(sub.amount) : null,
    amount: sub.amount != null ? String(sub.amount) : null,
    driverName: sub.driverName ?? sub.driver_name ?? null,
    paymentType: sub.paymentType ?? sub.payment_type ?? null,
  };
}

function totalsOf(snap: SubmissionFinancialSnapshot) {
  return {
    grossAmount: snap.grossAmount,
    brokerFeeAmount: snap.brokerFeeAmount,
    fuelSurchargeAmount: snap.fuelSurchargeAmount,
    netAmount: snap.netAmount ?? snap.amount,
  };
}

/**
 * Strip confidential carrier payout/banking metadata before returning snapshots
 * or diffs to the Broker Portal. Brokers must never see carrier factoring rates,
 * reserves, funding history, bank details, or payout preferences.
 */
export function sanitizeSnapshotForBroker(snap: SubmissionFinancialSnapshot): Omit<SubmissionFinancialSnapshot, "paymentType"> {
  const { paymentType: _omitPaymentType, ...safe } = snap;
  return safe;
}

function sanitizeBrokerRevisions(revisions: Array<typeof submissionRevisions.$inferSelect>) {
  return revisions
    .filter(rev => rev.action !== "staff_funded")
    .map(rev => {
      const changedFields = Array.isArray(rev.changedFields)
        ? (rev.changedFields as Array<Record<string, any>>).filter(d => d?.field !== "paymentType")
        : [];
      const snapshotAfter = rev.snapshotAfter && typeof rev.snapshotAfter === "object"
        ? sanitizeSnapshotForBroker(rev.snapshotAfter as SubmissionFinancialSnapshot)
        : null;
      return {
        id: rev.id,
        submissionId: rev.submissionId,
        revisionNumber: rev.revisionNumber,
        action: rev.action,
        actorRole: rev.actorRole,
        actorId: rev.actorRole === "staff" ? "tpf_staff" : rev.actorId,
        actorName: rev.actorRole === "staff" ? "Trucking Pros Financial" : rev.actorName,
        companyName: rev.companyName,
        reason: rev.reason,
        outcome: rev.outcome === "funded" ? "finalized" : rev.outcome,
        changedFields,
        previousTotals: rev.previousTotals,
        revisedTotals: rev.revisedTotals,
        snapshotAfter,
        createdAt: rev.createdAt,
      };
    });
}

async function notifyActiveStaff(title: string, message: string, submissionId: number) {
  try {
    const activeAgents = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, "active"), inArray(users.role, ["employee", "manager", "admin"])));
    await Promise.all(
      activeAgents.map(agent =>
        storage
          .createNotification({
            userId: agent.id,
            title,
            message,
            type: "warning",
            entityType: "carrier_submission",
            entityId: submissionId,
            actionUrl: "/portal-submissions",
          })
          .catch(() => {}),
      ),
    );
  } catch {
    // Non-blocking notification failure
  }
}

async function notifyCarrierPortalUser(
  portalUserId: number,
  carrierId: number | null | undefined,
  submissionId: number,
  eventKey: string,
  title: string,
  body: string,
) {
  if (!carrierId) return;
  try {
    await pool.query(
      `INSERT INTO client_notifications (event_key, portal_user_id, carrier_id, submission_id, title, body)
       SELECT $1, $2, $3, s.id, $4, $5
       FROM carrier_submissions s
       WHERE s.id = $6 AND s.portal_user_id = $2 AND s.carrier_id = $3
       ON CONFLICT (portal_user_id, event_key) DO NOTHING`,
      [eventKey, portalUserId, carrierId, title, body, submissionId],
    );
  } catch {
    // client_notifications table may differ in isolated tests; never block workflow commit
  }
}

// ─── Carrier Portal Edit / Resubmit ───────────────────────────────────────────

const carrierUpdateSchema = z.object({
  expectedRevisionNumber: z.coerce.number().int().positive().optional(),
  billingMethod: z.enum(BILLING_METHODS).optional(),
  invoiceNumber: z.string().trim().min(1).max(100).optional(),
  loadNumber: z.string().trim().min(1).max(100).optional(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional().nullable(),
  driverName: z.string().trim().max(160).optional().nullable(),
  paymentType: z.enum(["ACH", "wire", "check"]).optional(),
  hoursWorked: z.union([z.number(), z.string()]).optional().nullable(),
  hourlyRate: z.union([z.number(), z.string()]).optional().nullable(),
  quantity: z.union([z.number(), z.string()]).optional().nullable(),
  unitRate: z.union([z.number(), z.string()]).optional().nullable(),
  flatAmount: z.union([z.number(), z.string()]).optional().nullable(),
  brokerFeePercent: z.union([z.number(), z.string()]).optional().nullable(),
  brokerFeeFixed: z.union([z.number(), z.string()]).optional().nullable(),
  fuelSurchargePercent: z.union([z.number(), z.string()]).optional().nullable(),
  fuelSurchargeFixed: z.union([z.number(), z.string()]).optional().nullable(),
  instructionsSubject: z.string().trim().max(250).optional().nullable(),
  instructionsDetails: z.string().trim().max(4000).optional().nullable(),
  correctionReason: z.string().trim().max(2000).optional().nullable(),
  action: z.enum(["save_draft", "save_changes", "resubmit"]).default("resubmit"),
});

export interface CarrierActor {
  portalUserId: number;
  carrierId: number;
  companyName: string;
  email: string;
}

export async function getCarrierSubmissionWorkflowDetail(actor: CarrierActor, submissionId: number) {
  const [sub] = await db
    .select()
    .from(carrierSubmissions)
    .where(
      and(
        eq(carrierSubmissions.id, submissionId),
        eq(carrierSubmissions.portalUserId, actor.portalUserId),
        eq(carrierSubmissions.carrierId, actor.carrierId),
      ),
    )
    .limit(1);
  if (!sub) throw new PortalWorkflowError(404, "Submission not found.");

  const [docs, revisions, ruleEvaluation] = await Promise.all([
    db.select().from(carrierSubmissionDocs).where(eq(carrierSubmissionDocs.submissionId, submissionId)).orderBy(desc(carrierSubmissionDocs.id)),
    db.select().from(submissionRevisions).where(eq(submissionRevisions.submissionId, submissionId)).orderBy(desc(submissionRevisions.revisionNumber), desc(submissionRevisions.id)),
    evaluateSubmissionDocuments(sub.carrierId ?? null, await db.select({ documentType: carrierSubmissionDocs.documentType }).from(carrierSubmissionDocs).where(eq(carrierSubmissionDocs.submissionId, submissionId))),
  ]);

  const currentSnapshot = extractSnapshot(sub);
  const originalSnapshot = (sub.originalSnapshotJson as SubmissionFinancialSnapshot | null) ?? currentSnapshot;
  const diffs = diffSubmissionSnapshots(originalSnapshot, currentSnapshot);

  return {
    ...sub,
    isLocked: isSubmissionLocked(sub),
    originalSnapshot,
    currentSnapshot,
    diffs,
    documents: docs,
    revisions,
    ruleEvaluation,
  };
}

export async function updateCarrierSubmissionWorkflow(
  actor: CarrierActor,
  submissionId: number,
  rawInput: unknown,
) {
  const input = carrierUpdateSchema.parse(rawInput);

  const result = await db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(carrierSubmissions)
      .where(
        and(
          eq(carrierSubmissions.id, submissionId),
          eq(carrierSubmissions.portalUserId, actor.portalUserId),
          eq(carrierSubmissions.carrierId, actor.carrierId),
        ),
      )
      .for("update")
      .limit(1);

    if (!existing) throw new PortalWorkflowError(404, "Submission not found.");
    if (isSubmissionLocked(existing)) {
      throw new PortalWorkflowError(
        423,
        "Funded or locked invoices cannot be edited directly. Submit a post-funding adjustment request for staff review.",
      );
    }
    if (
      input.expectedRevisionNumber !== undefined &&
      input.expectedRevisionNumber !== existing.revisionNumber
    ) {
      throw new PortalWorkflowError(
        409,
        "This submission was updated by another user. Refresh to review the latest version before saving.",
        { currentRevisionNumber: existing.revisionNumber },
      );
    }

    const prevSnapshot = extractSnapshot(existing);
    const originalSnapshot = (existing.originalSnapshotJson as SubmissionFinancialSnapshot | null) ?? prevSnapshot;

    const method = (input.billingMethod ?? existing.billingMethod ?? "flat_rate") as BillingMethod;
    let calc;
    try {
      calc = calculatePortalBilling({
        billingMethod: method,
        hoursWorked: input.hoursWorked !== undefined ? input.hoursWorked : existing.hoursWorked,
        hourlyRate: input.hourlyRate !== undefined ? input.hourlyRate : existing.hourlyRate,
        quantity: input.quantity !== undefined ? input.quantity : existing.quantity,
        unitRate: input.unitRate !== undefined ? input.unitRate : existing.unitRate ?? existing.amount,
        flatAmount: input.flatAmount !== undefined ? input.flatAmount : existing.grossAmount ?? existing.amount,
        brokerFeePercent: input.brokerFeePercent !== undefined ? input.brokerFeePercent : existing.brokerFeePercent,
        brokerFeeFixed: input.brokerFeeFixed !== undefined ? input.brokerFeeFixed : existing.brokerFeeFixed,
        fuelSurchargePercent: input.fuelSurchargePercent !== undefined ? input.fuelSurchargePercent : existing.fuelSurchargePercent,
        fuelSurchargeFixed: input.fuelSurchargeFixed !== undefined ? input.fuelSurchargeFixed : existing.fuelSurchargeFixed,
      });
    } catch (err) {
      if (err instanceof BillingValidationError) {
        throw new PortalWorkflowError(400, err.message);
      }
      throw err;
    }

    const nextSnapshot: SubmissionFinancialSnapshot = {
      invoiceNumber: input.invoiceNumber ?? existing.invoiceNumber,
      loadNumber: input.loadNumber ?? existing.loadNumber,
      invoiceDate: input.invoiceDate !== undefined ? input.invoiceDate : existing.invoiceDate ? String(existing.invoiceDate).slice(0, 10) : null,
      billingMethod: calc.billingMethod,
      hoursWorked: calc.hoursWorked,
      hourlyRate: calc.hourlyRate,
      quantity: calc.quantity,
      unitRate: calc.unitRate,
      grossAmount: calc.grossAmount,
      brokerFeePercent: calc.brokerFeePercent,
      brokerFeeFixed: calc.brokerFeeFixed,
      brokerFeeAmount: calc.brokerFeeAmount,
      fuelSurchargePercent: calc.fuelSurchargePercent,
      fuelSurchargeFixed: calc.fuelSurchargeFixed,
      fuelSurchargeAmount: calc.fuelSurchargeAmount,
      netAmount: calc.netAmount,
      amount: calc.netAmount,
      driverName: input.driverName !== undefined ? input.driverName : existing.driverName,
      paymentType: input.paymentType ?? existing.paymentType,
    };

    const diffs = diffSubmissionSnapshots(prevSnapshot, nextSnapshot);
    const material = hasMaterialFinancialChange(diffs);
    const reason = input.correctionReason?.trim() || null;

    if (material && existing.status !== "draft" && !reason) {
      throw new PortalWorkflowError(
        400,
        "A correction reason is required whenever financial amounts, hours, rates, fees, or surcharges change.",
      );
    }

    const nextRevision = (existing.revisionNumber ?? 1) + 1;

    // Determine next workflow status & approval invalidation
    let nextStatus = existing.status;
    let nextBrokerApprovalStatus = existing.brokerApprovalStatus;

    if (input.action === "save_draft") {
      if (existing.status === "draft") nextStatus = "draft";
    } else if (input.action === "resubmit") {
      nextStatus = "submitted";
      if (existing.brokerApprovalRequired && (material || existing.brokerApprovalStatus !== "approved")) {
        nextBrokerApprovalStatus = "pending";
      }
    } else if (material) {
      // Material change invalidates prior approvals
      if (existing.status === "approved") nextStatus = "submitted";
      if (existing.brokerApprovalRequired && existing.brokerApprovalStatus === "approved") {
        nextBrokerApprovalStatus = "pending";
      }
    }

    const now = new Date();
    const [updated] = await tx
      .update(carrierSubmissions)
      .set({
        invoiceNumber: nextSnapshot.invoiceNumber,
        loadNumber: nextSnapshot.loadNumber,
        invoiceDate: nextSnapshot.invoiceDate,
        driverName: nextSnapshot.driverName,
        paymentType: (nextSnapshot.paymentType as any) ?? existing.paymentType,
        billingMethod: calc.billingMethod,
        hoursWorked: calc.hoursWorked,
        hourlyRate: calc.hourlyRate,
        quantity: calc.quantity,
        unitRate: calc.unitRate,
        grossAmount: calc.grossAmount,
        brokerFeePercent: calc.brokerFeePercent,
        brokerFeeFixed: calc.brokerFeeFixed,
        brokerFeeAmount: calc.brokerFeeAmount,
        fuelSurchargePercent: calc.fuelSurchargePercent,
        fuelSurchargeFixed: calc.fuelSurchargeFixed,
        fuelSurchargeAmount: calc.fuelSurchargeAmount,
        netAmount: calc.netAmount,
        amount: calc.netAmount,
        instructionsSubject: input.instructionsSubject !== undefined ? input.instructionsSubject : existing.instructionsSubject,
        instructionsDetails: input.instructionsDetails !== undefined ? input.instructionsDetails : existing.instructionsDetails,
        originalSnapshotJson: originalSnapshot,
        revisionNumber: nextRevision,
        status: nextStatus as any,
        brokerApprovalStatus: nextBrokerApprovalStatus,
        lastModifiedByRole: "carrier",
        lastModifiedById: String(actor.portalUserId),
        lastModifiedByName: actor.companyName,
        lastModifiedAt: now,
        correctionReason: reason ?? existing.correctionReason,
        ...(input.action === "resubmit" ? { submittedAt: now } : {}),
      })
      .where(
        and(
          eq(carrierSubmissions.id, submissionId),
          eq(carrierSubmissions.portalUserId, actor.portalUserId),
          eq(carrierSubmissions.carrierId, actor.carrierId),
        ),
      )
      .returning();

    const actionName =
      input.action === "resubmit"
        ? "carrier_resubmitted"
        : input.action === "save_draft"
          ? "carrier_draft_saved"
          : "carrier_edited";

    await tx.insert(submissionRevisions).values({
      submissionId,
      revisionNumber: nextRevision,
      action: actionName,
      actorRole: "carrier",
      actorId: String(actor.portalUserId),
      actorName: actor.companyName,
      companyName: actor.companyName,
      reason,
      outcome: nextStatus,
      changedFields: diffs,
      previousTotals: totalsOf(prevSnapshot),
      revisedTotals: totalsOf(nextSnapshot),
      snapshotAfter: nextSnapshot,
    });

    return { updated, diffs, material, actionName };
  });

  // Persistent staff notification on resubmission or material edit
  if (result.actionName === "carrier_resubmitted" || result.material) {
    const label = result.updated.invoiceNumber || result.updated.loadNumber || `#${submissionId}`;
    await notifyActiveStaff(
      result.actionName === "carrier_resubmitted" ? "Carrier resubmitted ticket" : "Carrier updated submission",
      `${actor.companyName} updated submission ${label} (Rev ${result.updated.revisionNumber}, $${result.updated.netAmount ?? result.updated.amount}).`,
      submissionId,
    );
  }

  return getCarrierSubmissionWorkflowDetail(actor, submissionId);
}

export async function requestPostFundingAdjustment(
  actor: { role: "carrier" | "broker"; actorId: string; actorName: string; companyName: string; carrierId?: number; brokerId?: number },
  submissionId: number,
  rawReason: unknown,
) {
  const reason = z.string().trim().min(5, "Describe the requested post-funding adjustment (at least 5 characters).").max(2000).parse(rawReason);

  const [existing] = await db.select().from(carrierSubmissions).where(eq(carrierSubmissions.id, submissionId)).limit(1);
  if (!existing) throw new PortalWorkflowError(404, "Submission not found.");
  if (actor.role === "carrier" && (existing.carrierId !== actor.carrierId || existing.portalUserId !== Number(actor.actorId))) {
    throw new PortalWorkflowError(404, "Submission not found.");
  }
  if (actor.role === "broker" && (existing.brokerId !== actor.brokerId || existing.status === "draft")) {
    throw new PortalWorkflowError(404, "Submission not found.");
  }
  if (!isSubmissionLocked(existing)) {
    throw new PortalWorkflowError(409, "Only finalized or locked submissions require a post-funding adjustment request.");
  }

  const snap = extractSnapshot(existing);
  await db.insert(submissionRevisions).values({
    submissionId,
    revisionNumber: existing.revisionNumber ?? 1,
    action: "correction_request_post_funding",
    actorRole: actor.role,
    actorId: actor.actorId,
    actorName: actor.actorName,
    companyName: actor.companyName,
    reason,
    outcome: "staff_review_requested",
    changedFields: [],
    previousTotals: totalsOf(snap),
    revisedTotals: totalsOf(snap),
    snapshotAfter: snap,
  });

  await notifyActiveStaff(
    "Post-funding adjustment requested",
    `${actor.companyName} (${actor.role}) requested a post-funding adjustment on submission #${submissionId}: ${reason.slice(0, 140)}`,
    submissionId,
  );

  return { success: true, message: "Adjustment request submitted for staff review. Funded amounts were not altered." };
}

// ─── Broker Portal Ticket Review & Approval ───────────────────────────────────

export interface BrokerActor {
  id: number;
  brokerId: number;
  name: string;
  companyName: string;
  email: string;
}

const brokerReviewSchema = z.object({
  expectedRevisionNumber: z.coerce.number().int().positive().optional(),
  action: z.enum(["save", "approve", "reject", "request_corrections"]),
  billingMethod: z.enum(BILLING_METHODS).optional(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional().nullable(),
  hoursWorked: z.union([z.number(), z.string()]).optional().nullable(),
  hourlyRate: z.union([z.number(), z.string()]).optional().nullable(),
  quantity: z.union([z.number(), z.string()]).optional().nullable(),
  unitRate: z.union([z.number(), z.string()]).optional().nullable(),
  flatAmount: z.union([z.number(), z.string()]).optional().nullable(),
  brokerFeePercent: z.union([z.number(), z.string()]).optional().nullable(),
  brokerFeeFixed: z.union([z.number(), z.string()]).optional().nullable(),
  fuelSurchargePercent: z.union([z.number(), z.string()]).optional().nullable(),
  fuelSurchargeFixed: z.union([z.number(), z.string()]).optional().nullable(),
  reason: z.string().trim().max(2000).optional().nullable(),
  brokerNotes: z.string().trim().max(2000).optional().nullable(),
});

export async function listBrokerTicketSubmissions(
  broker: BrokerActor,
  query: { status?: unknown; search?: unknown; page?: unknown },
) {
  const pageNum = Math.max(1, parseInt(String(query.page ?? "1"), 10) || 1);
  const pageSize = 15;
  const offset = (pageNum - 1) * pageSize;
  const statusFilter = typeof query.status === "string" ? query.status.trim() : "all";
  const search = typeof query.search === "string" ? query.search.trim() : "";

  const conditions = [
    eq(carrierSubmissions.brokerId, broker.brokerId),
    sql`${carrierSubmissions.status} <> 'draft'`,
  ];

  if (statusFilter === "pending") {
    conditions.push(inArray(carrierSubmissions.brokerApprovalStatus, ["pending", "not_required"]));
    conditions.push(inArray(carrierSubmissions.status, ["submitted", "under_review"]));
  } else if (statusFilter === "approved") {
    conditions.push(eq(carrierSubmissions.brokerApprovalStatus, "approved"));
  } else if (statusFilter === "rejected") {
    conditions.push(eq(carrierSubmissions.brokerApprovalStatus, "rejected"));
  } else if (statusFilter === "correction_requested") {
    conditions.push(eq(carrierSubmissions.brokerApprovalStatus, "correction_requested"));
  } else if (statusFilter === "finalized" || statusFilter === "locked" || statusFilter === "funded") {
    conditions.push(or(eq(carrierSubmissions.status, "funded"), sql`${carrierSubmissions.lockedAt} is not null`)!);
  }

  if (search) {
    const pattern = `%${search}%`;
    conditions.push(
      or(
        ilike(carrierSubmissions.invoiceNumber, pattern),
        ilike(carrierSubmissions.loadNumber, pattern),
        ilike(carrierSubmissions.driverName, pattern),
      )!,
    );
  }

  const whereClause = and(...conditions);

  const [rows, countRows, summaryRows] = await Promise.all([
    db
      .select({
        submission: carrierSubmissions,
        carrierName: clients.name,
        carrierMc: clients.mcNumber,
      })
      .from(carrierSubmissions)
      .leftJoin(clients, eq(carrierSubmissions.carrierId, clients.id))
      .where(whereClause)
      .orderBy(desc(carrierSubmissions.lastModifiedAt), desc(carrierSubmissions.submittedAt), desc(carrierSubmissions.id))
      .limit(pageSize)
      .offset(offset),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(carrierSubmissions)
      .where(whereClause),
    db
      .select({
        pendingCount: sql<number>`count(*) filter (where ${carrierSubmissions.brokerApprovalStatus} in ('pending','not_required') and ${carrierSubmissions.status} in ('submitted','under_review'))::int`,
        approvedCount: sql<number>`count(*) filter (where ${carrierSubmissions.brokerApprovalStatus} = 'approved')::int`,
        correctionCount: sql<number>`count(*) filter (where ${carrierSubmissions.brokerApprovalStatus} = 'correction_requested')::int`,
        lockedCount: sql<number>`count(*) filter (where ${carrierSubmissions.status} = 'funded' or ${carrierSubmissions.fundingStatus} = 'funded' or ${carrierSubmissions.lockedAt} is not null)::int`,
        totalPendingAmount: sql<string>`coalesce(sum(coalesce(${carrierSubmissions.netAmount}, ${carrierSubmissions.amount})) filter (where ${carrierSubmissions.brokerApprovalStatus} in ('pending','not_required') and ${carrierSubmissions.status} in ('submitted','under_review')), 0)::numeric(14,2)::text`,
      })
      .from(carrierSubmissions)
      .where(and(eq(carrierSubmissions.brokerId, broker.brokerId), sql`${carrierSubmissions.status} <> 'draft'`)),
  ]);

  const subIds = rows.map(r => r.submission.id);
  const docs = subIds.length
    ? await db
        .select({
          id: carrierSubmissionDocs.id,
          submissionId: carrierSubmissionDocs.submissionId,
          documentType: carrierSubmissionDocs.documentType,
          originalName: carrierSubmissionDocs.originalName,
          mimeType: carrierSubmissionDocs.mimeType,
          size: carrierSubmissionDocs.size,
          uploadedAt: carrierSubmissionDocs.uploadedAt,
        })
        .from(carrierSubmissionDocs)
        .where(inArray(carrierSubmissionDocs.submissionId, subIds))
        .orderBy(desc(carrierSubmissionDocs.id))
    : [];

  const docsBySub = new Map<number, typeof docs>();
  for (const d of docs) {
    const arr = docsBySub.get(d.submissionId) ?? [];
    arr.push(d);
    docsBySub.set(d.submissionId, arr);
  }

  // Never expose confidential carrier factoring rates, reserves, funding history,
  // payout methods, or bank details to brokers.
  const items = rows.map(({ submission, carrierName, carrierMc }) => {
    const currentSnapshot = sanitizeSnapshotForBroker(extractSnapshot(submission));
    const originalSnapshot = sanitizeSnapshotForBroker((submission.originalSnapshotJson as SubmissionFinancialSnapshot | null) ?? extractSnapshot(submission));
    const diffs = diffSubmissionSnapshots(originalSnapshot, currentSnapshot);
    const locked = isSubmissionLocked(submission);
    return {
      id: submission.id,
      carrierId: submission.carrierId,
      carrierName: carrierName ?? "Carrier",
      carrierMc: carrierMc ?? null,
      invoiceNumber: submission.invoiceNumber,
      loadNumber: submission.loadNumber,
      invoiceDate: submission.invoiceDate,
      loadType: submission.loadType,
      driverName: submission.driverName,
      billingMethod: submission.billingMethod,
      hoursWorked: submission.hoursWorked,
      hourlyRate: submission.hourlyRate,
      quantity: submission.quantity,
      unitRate: submission.unitRate,
      grossAmount: submission.grossAmount ?? submission.amount,
      brokerFeePercent: submission.brokerFeePercent,
      brokerFeeFixed: submission.brokerFeeFixed,
      brokerFeeAmount: submission.brokerFeeAmount,
      fuelSurchargePercent: submission.fuelSurchargePercent,
      fuelSurchargeFixed: submission.fuelSurchargeFixed,
      fuelSurchargeAmount: submission.fuelSurchargeAmount,
      netAmount: submission.netAmount ?? submission.amount,
      status: locked ? "finalized" : submission.status,
      brokerApprovalRequired: submission.brokerApprovalRequired,
      brokerApprovalStatus: submission.brokerApprovalStatus,
      brokerReviewedAt: submission.brokerReviewedAt,
      brokerNotes: submission.brokerNotes,
      revisionNumber: submission.revisionNumber,
      lastModifiedByRole: submission.lastModifiedByRole,
      lastModifiedByName: submission.lastModifiedByRole === "staff" ? "Trucking Pros Financial" : submission.lastModifiedByName,
      lastModifiedAt: submission.lastModifiedAt,
      submittedAt: submission.submittedAt,
      isLocked: locked,
      hasChanges: diffs.length > 0,
      documentCount: (docsBySub.get(submission.id) ?? []).length,
      documents: docsBySub.get(submission.id) ?? [],
    };
  });

  return {
    items,
    total: countRows[0]?.total ?? 0,
    page: pageNum,
    pageSize,
    summary: summaryRows[0] ?? {
      pendingCount: 0,
      approvedCount: 0,
      correctionCount: 0,
      lockedCount: 0,
      totalPendingAmount: "0.00",
    },
  };
}

export async function getBrokerTicketSubmissionDetail(broker: BrokerActor, submissionId: number) {
  const [row] = await db
    .select({
      submission: carrierSubmissions,
      carrierName: clients.name,
      carrierMc: clients.mcNumber,
    })
    .from(carrierSubmissions)
    .leftJoin(clients, eq(carrierSubmissions.carrierId, clients.id))
    .where(
      and(
        eq(carrierSubmissions.id, submissionId),
        eq(carrierSubmissions.brokerId, broker.brokerId),
        sql`${carrierSubmissions.status} <> 'draft'`,
      ),
    )
    .limit(1);

  if (!row) throw new PortalWorkflowError(404, "Ticket submission not found.");

  const { submission, carrierName, carrierMc } = row;
  const [docs, revisions] = await Promise.all([
    db
      .select({
        id: carrierSubmissionDocs.id,
        documentType: carrierSubmissionDocs.documentType,
        originalName: carrierSubmissionDocs.originalName,
        mimeType: carrierSubmissionDocs.mimeType,
        size: carrierSubmissionDocs.size,
        uploadedAt: carrierSubmissionDocs.uploadedAt,
      })
      .from(carrierSubmissionDocs)
      .where(eq(carrierSubmissionDocs.submissionId, submissionId))
      .orderBy(desc(carrierSubmissionDocs.id)),
    db
      .select()
      .from(submissionRevisions)
      .where(eq(submissionRevisions.submissionId, submissionId))
      .orderBy(desc(submissionRevisions.revisionNumber), desc(submissionRevisions.id)),
  ]);

  const currentSnapshot = sanitizeSnapshotForBroker(extractSnapshot(submission));
  const originalSnapshot = sanitizeSnapshotForBroker((submission.originalSnapshotJson as SubmissionFinancialSnapshot | null) ?? extractSnapshot(submission));
  const diffs = diffSubmissionSnapshots(originalSnapshot, currentSnapshot);
  const locked = isSubmissionLocked(submission);

  return {
    id: submission.id,
    carrierId: submission.carrierId,
    carrierName: carrierName ?? "Carrier",
    carrierMc: carrierMc ?? null,
    invoiceNumber: submission.invoiceNumber,
    loadNumber: submission.loadNumber,
    invoiceDate: submission.invoiceDate,
    loadType: submission.loadType,
    driverName: submission.driverName,
    billingMethod: submission.billingMethod,
    hoursWorked: submission.hoursWorked,
    hourlyRate: submission.hourlyRate,
    quantity: submission.quantity,
    unitRate: submission.unitRate,
    grossAmount: submission.grossAmount ?? submission.amount,
    brokerFeePercent: submission.brokerFeePercent,
    brokerFeeFixed: submission.brokerFeeFixed,
    brokerFeeAmount: submission.brokerFeeAmount,
    fuelSurchargePercent: submission.fuelSurchargePercent,
    fuelSurchargeFixed: submission.fuelSurchargeFixed,
    fuelSurchargeAmount: submission.fuelSurchargeAmount,
    netAmount: submission.netAmount ?? submission.amount,
    status: locked ? "finalized" : submission.status,
    brokerApprovalRequired: submission.brokerApprovalRequired,
    brokerApprovalStatus: submission.brokerApprovalStatus,
    brokerReviewedAt: submission.brokerReviewedAt,
    brokerNotes: submission.brokerNotes,
    revisionNumber: submission.revisionNumber,
    lastModifiedByRole: submission.lastModifiedByRole,
    lastModifiedByName: submission.lastModifiedByRole === "staff" ? "Trucking Pros Financial" : submission.lastModifiedByName,
    lastModifiedAt: submission.lastModifiedAt,
    submittedAt: submission.submittedAt,
    isLocked: locked,
    originalSnapshot,
    currentSnapshot,
    diffs,
    documents: docs.map(d => ({
      ...d,
      viewUrl: `/api/broker/ticket-submissions/${submissionId}/documents/${d.id}/view`,
      downloadUrl: `/api/broker/ticket-submissions/${submissionId}/documents/${d.id}/download`,
    })),
    revisions: sanitizeBrokerRevisions(revisions),
  };
}

export async function getBrokerTicketDocumentSignedUrl(
  broker: BrokerActor,
  submissionId: number,
  documentId: number,
  disposition: "inline" | "attachment",
) {
  const [row] = await db
    .select({
      s3Key: carrierSubmissionDocs.s3Key,
      originalName: carrierSubmissionDocs.originalName,
    })
    .from(carrierSubmissionDocs)
    .innerJoin(carrierSubmissions, eq(carrierSubmissionDocs.submissionId, carrierSubmissions.id))
    .where(
      and(
        eq(carrierSubmissionDocs.id, documentId),
        eq(carrierSubmissions.id, submissionId),
        eq(carrierSubmissions.brokerId, broker.brokerId),
        sql`${carrierSubmissions.status} <> 'draft'`,
      ),
    )
    .limit(1);

  if (!row?.s3Key) throw new PortalWorkflowError(404, "Document not found.");
  return disposition === "attachment"
    ? getSignedDownloadUrl(row.s3Key, row.originalName || "document.pdf")
    : getSignedViewUrl(row.s3Key);
}

export async function reviewBrokerTicketSubmission(
  broker: BrokerActor,
  submissionId: number,
  rawInput: unknown,
) {
  const input = brokerReviewSchema.parse(rawInput);

  const txResult = await db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(carrierSubmissions)
      .where(
        and(
          eq(carrierSubmissions.id, submissionId),
          eq(carrierSubmissions.brokerId, broker.brokerId),
          sql`${carrierSubmissions.status} <> 'draft'`,
        ),
      )
      .for("update")
      .limit(1);

    if (!existing) throw new PortalWorkflowError(404, "Ticket submission not found.");
    if (isSubmissionLocked(existing)) {
      throw new PortalWorkflowError(
        423,
        "This invoice has already been funded and locked. Submit a post-funding adjustment request for staff review.",
      );
    }
    if (
      input.expectedRevisionNumber !== undefined &&
      input.expectedRevisionNumber !== existing.revisionNumber
    ) {
      throw new PortalWorkflowError(
        409,
        "This ticket was updated while you were reviewing it. Refresh to see the latest values.",
        { currentRevisionNumber: existing.revisionNumber },
      );
    }

    const prevSnapshot = extractSnapshot(existing);
    const originalSnapshot = (existing.originalSnapshotJson as SubmissionFinancialSnapshot | null) ?? prevSnapshot;

    const method = (input.billingMethod ?? existing.billingMethod ?? "flat_rate") as BillingMethod;
    let calc;
    try {
      calc = calculatePortalBilling({
        billingMethod: method,
        hoursWorked: input.hoursWorked !== undefined ? input.hoursWorked : existing.hoursWorked,
        hourlyRate: input.hourlyRate !== undefined ? input.hourlyRate : existing.hourlyRate,
        quantity: input.quantity !== undefined ? input.quantity : existing.quantity,
        unitRate: input.unitRate !== undefined ? input.unitRate : existing.unitRate ?? existing.amount,
        flatAmount: input.flatAmount !== undefined ? input.flatAmount : existing.grossAmount ?? existing.amount,
        brokerFeePercent: input.brokerFeePercent !== undefined ? input.brokerFeePercent : existing.brokerFeePercent,
        brokerFeeFixed: input.brokerFeeFixed !== undefined ? input.brokerFeeFixed : existing.brokerFeeFixed,
        fuelSurchargePercent: input.fuelSurchargePercent !== undefined ? input.fuelSurchargePercent : existing.fuelSurchargePercent,
        fuelSurchargeFixed: input.fuelSurchargeFixed !== undefined ? input.fuelSurchargeFixed : existing.fuelSurchargeFixed,
      });
    } catch (err) {
      if (err instanceof BillingValidationError) {
        throw new PortalWorkflowError(400, err.message);
      }
      throw err;
    }

    const nextSnapshot: SubmissionFinancialSnapshot = {
      ...prevSnapshot,
      invoiceDate: input.invoiceDate !== undefined ? input.invoiceDate : prevSnapshot.invoiceDate,
      billingMethod: calc.billingMethod,
      hoursWorked: calc.hoursWorked,
      hourlyRate: calc.hourlyRate,
      quantity: calc.quantity,
      unitRate: calc.unitRate,
      grossAmount: calc.grossAmount,
      brokerFeePercent: calc.brokerFeePercent,
      brokerFeeFixed: calc.brokerFeeFixed,
      brokerFeeAmount: calc.brokerFeeAmount,
      fuelSurchargePercent: calc.fuelSurchargePercent,
      fuelSurchargeFixed: calc.fuelSurchargeFixed,
      fuelSurchargeAmount: calc.fuelSurchargeAmount,
      netAmount: calc.netAmount,
      amount: calc.netAmount,
    };

    const diffs = diffSubmissionSnapshots(prevSnapshot, nextSnapshot);
    const material = hasMaterialFinancialChange(diffs);
    const reason = (input.reason ?? input.brokerNotes)?.trim() || null;

    if (material && !reason) {
      throw new PortalWorkflowError(
        400,
        "Please provide a correction note explaining the changes to hours, rate, fees, or surcharges.",
      );
    }
    if ((input.action === "reject" || input.action === "request_corrections") && !reason) {
      throw new PortalWorkflowError(
        400,
        input.action === "reject"
          ? "Please provide a reason for rejecting this ticket."
          : "Please explain what corrections the carrier needs to make.",
      );
    }

    const nextRevision = (existing.revisionNumber ?? 1) + 1;
    const now = new Date();

    let nextBrokerApprovalStatus = existing.brokerApprovalStatus;
    let nextStatus = existing.status;
    let actionName = "broker_edited";

    if (input.action === "approve") {
      nextBrokerApprovalStatus = "approved";
      // Revised/approved ticket flows straight into internal Portal Submissions for agent review & funding
      nextStatus = material ? "submitted" : existing.status === "rejected" || existing.status === "correction_requested" ? "submitted" : existing.status;
      actionName = "broker_approved";
    } else if (input.action === "reject") {
      nextBrokerApprovalStatus = "rejected";
      nextStatus = "rejected";
      actionName = "broker_rejected";
    } else if (input.action === "request_corrections") {
      nextBrokerApprovalStatus = "correction_requested";
      nextStatus = "correction_requested";
      actionName = "broker_correction_requested";
    } else if (material) {
      // Saving material edits invalidates any prior staff approval
      if (existing.status === "approved") nextStatus = "submitted";
    }

    const [updated] = await tx
      .update(carrierSubmissions)
      .set({
        invoiceDate: nextSnapshot.invoiceDate,
        billingMethod: calc.billingMethod,
        hoursWorked: calc.hoursWorked,
        hourlyRate: calc.hourlyRate,
        quantity: calc.quantity,
        unitRate: calc.unitRate,
        grossAmount: calc.grossAmount,
        brokerFeePercent: calc.brokerFeePercent,
        brokerFeeFixed: calc.brokerFeeFixed,
        brokerFeeAmount: calc.brokerFeeAmount,
        fuelSurchargePercent: calc.fuelSurchargePercent,
        fuelSurchargeFixed: calc.fuelSurchargeFixed,
        fuelSurchargeAmount: calc.fuelSurchargeAmount,
        netAmount: calc.netAmount,
        amount: calc.netAmount,
        originalSnapshotJson: originalSnapshot,
        revisionNumber: nextRevision,
        status: nextStatus as any,
        brokerApprovalStatus: nextBrokerApprovalStatus,
        brokerReviewedBy: broker.id,
        brokerReviewedAt: now,
        brokerNotes: reason ?? existing.brokerNotes,
        lastModifiedByRole: "broker",
        lastModifiedById: String(broker.id),
        lastModifiedByName: `${broker.name} (${broker.companyName})`,
        lastModifiedAt: now,
        correctionReason: reason ?? existing.correctionReason,
      })
      .where(
        and(
          eq(carrierSubmissions.id, submissionId),
          eq(carrierSubmissions.brokerId, broker.brokerId),
        ),
      )
      .returning();

    await tx.insert(submissionRevisions).values({
      submissionId,
      revisionNumber: nextRevision,
      action: actionName,
      actorRole: "broker",
      actorId: String(broker.id),
      actorName: broker.name,
      companyName: broker.companyName,
      reason,
      outcome: nextBrokerApprovalStatus,
      changedFields: diffs,
      previousTotals: totalsOf(prevSnapshot),
      revisedTotals: totalsOf(nextSnapshot),
      snapshotAfter: nextSnapshot,
    });

    return { updated, actionName, material, reason };
  });

  // Persistent notifications for carrier and staff
  const label = txResult.updated.invoiceNumber || txResult.updated.loadNumber || `#${submissionId}`;
  const amountFmt = `$${Number(txResult.updated.netAmount ?? txResult.updated.amount ?? 0).toFixed(2)}`;

  if (txResult.actionName === "broker_approved") {
    await Promise.all([
      notifyActiveStaff(
        txResult.material ? "Broker corrected & approved ticket" : "Broker approved ticket",
        `${broker.companyName} approved ticket ${label} (${amountFmt}${txResult.material ? " — revised values" : ""}). Ready in Portal Submissions.`,
        submissionId,
      ),
      notifyCarrierPortalUser(
        txResult.updated.portalUserId,
        txResult.updated.carrierId,
        submissionId,
        `broker_approved/${submissionId}/${txResult.updated.revisionNumber}`,
        "Broker approved your ticket",
        `${broker.companyName} approved ticket ${label} for ${amountFmt}.${txResult.reason ? ` Note: ${txResult.reason}` : ""}`,
      ),
    ]);
  } else if (txResult.actionName === "broker_correction_requested") {
    await Promise.all([
      notifyActiveStaff(
        "Broker requested ticket corrections",
        `${broker.companyName} requested corrections on ticket ${label}: ${txResult.reason ?? ""}`,
        submissionId,
      ),
      notifyCarrierPortalUser(
        txResult.updated.portalUserId,
        txResult.updated.carrierId,
        submissionId,
        `broker_correction_requested/${submissionId}/${txResult.updated.revisionNumber}`,
        "Corrections requested by broker",
        `${broker.companyName} requested corrections on ticket ${label}: ${txResult.reason ?? ""}`,
      ),
    ]);
  } else if (txResult.actionName === "broker_rejected") {
    await Promise.all([
      notifyActiveStaff(
        "Broker rejected ticket",
        `${broker.companyName} rejected ticket ${label}: ${txResult.reason ?? ""}`,
        submissionId,
      ),
      notifyCarrierPortalUser(
        txResult.updated.portalUserId,
        txResult.updated.carrierId,
        submissionId,
        `broker_rejected/${submissionId}/${txResult.updated.revisionNumber}`,
        "Ticket rejected by broker",
        `${broker.companyName} rejected ticket ${label}: ${txResult.reason ?? ""}`,
      ),
    ]);
  } else if (txResult.material) {
    await notifyActiveStaff(
      "Broker edited ticket figures",
      `${broker.companyName} updated ticket ${label} to ${amountFmt}.`,
      submissionId,
    );
  }

  return getBrokerTicketSubmissionDetail(broker, submissionId);
}

// ─── Staff Portal Submissions Workflow Helpers ────────────────────────────────

export async function getStaffSubmissionRevisions(submissionId: number) {
  return db
    .select()
    .from(submissionRevisions)
    .where(eq(submissionRevisions.submissionId, submissionId))
    .orderBy(desc(submissionRevisions.revisionNumber), desc(submissionRevisions.id));
}

export async function staffRequestSubmissionCorrections(
  staffUser: { id: string; firstName?: string | null; lastName?: string | null; email?: string | null },
  submissionId: number,
  rawReason: unknown,
) {
  const reason = z.string().trim().min(3, "Provide a correction note for the carrier.").max(2000).parse(rawReason);
  const staffName = [staffUser.firstName, staffUser.lastName].filter(Boolean).join(" ").trim() || staffUser.email || "TPF Staff";

  const updated = await db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(carrierSubmissions)
      .where(eq(carrierSubmissions.id, submissionId))
      .for("update")
      .limit(1);
    if (!existing) throw new PortalWorkflowError(404, "Submission not found.");
    if (isSubmissionLocked(existing)) {
      throw new PortalWorkflowError(423, "Funded submissions are locked and cannot be sent back for portal editing.");
    }

    const nextRevision = (existing.revisionNumber ?? 1) + 1;
    const snap = extractSnapshot(existing);
    const [row] = await tx
      .update(carrierSubmissions)
      .set({
        status: "correction_requested" as any,
        notes: reason,
        revisionNumber: nextRevision,
        lastModifiedByRole: "staff",
        lastModifiedById: staffUser.id,
        lastModifiedByName: staffName,
        lastModifiedAt: new Date(),
        correctionReason: reason,
      })
      .where(eq(carrierSubmissions.id, submissionId))
      .returning();

    await tx.insert(submissionRevisions).values({
      submissionId,
      revisionNumber: nextRevision,
      action: "staff_correction_requested",
      actorRole: "staff",
      actorId: staffUser.id,
      actorName: staffName,
      companyName: "Trucking Pros Financial",
      reason,
      outcome: "correction_requested",
      changedFields: [],
      previousTotals: totalsOf(snap),
      revisedTotals: totalsOf(snap),
      snapshotAfter: snap,
    });

    return row;
  });

  const label = updated.invoiceNumber || updated.loadNumber || `#${submissionId}`;
  await notifyCarrierPortalUser(
    updated.portalUserId,
    updated.carrierId,
    submissionId,
    `staff_correction_requested/${submissionId}/${updated.revisionNumber}`,
    "TPF requested submission corrections",
    `Please review and update submission ${label}: ${reason}`,
  );

  return updated;
}

export async function recordInitialSubmissionRevision(
  submission: typeof carrierSubmissions.$inferSelect,
  companyName: string,
) {
  const snap = extractSnapshot(submission);
  await db.insert(submissionRevisions).values({
    submissionId: submission.id,
    revisionNumber: submission.revisionNumber ?? 1,
    action: "submitted",
    actorRole: "carrier",
    actorId: String(submission.portalUserId),
    actorName: companyName,
    companyName,
    reason: null,
    outcome: submission.status,
    changedFields: [],
    previousTotals: null,
    revisedTotals: totalsOf(snap),
    snapshotAfter: snap,
  });
}

export async function lockSubmissionOnFunding(
  submissionId: number,
  staffUserId: string,
  staffName: string,
  fundingInvoiceId?: number | null,
) {
  const [existing] = await db
    .select()
    .from(carrierSubmissions)
    .where(eq(carrierSubmissions.id, submissionId))
    .limit(1);
  if (!existing) return null;

  const now = new Date();
  const nextRevision = (existing.revisionNumber ?? 1) + 1;
  const snap = extractSnapshot(existing);

  const [updated] = await db
    .update(carrierSubmissions)
    .set({
      status: "funded",
      fundingStatus: "funded",
      step3FundedAt: existing.step3FundedAt ?? now,
      lockedAt: existing.lockedAt ?? now,
      fundingInvoiceId: fundingInvoiceId ?? existing.fundingInvoiceId,
      revisionNumber: nextRevision,
      lastModifiedByRole: "staff",
      lastModifiedById: staffUserId,
      lastModifiedByName: staffName,
      lastModifiedAt: now,
    })
    .where(eq(carrierSubmissions.id, submissionId))
    .returning();

  await db.insert(submissionRevisions).values({
    submissionId,
    revisionNumber: nextRevision,
    action: "staff_funded",
    actorRole: "staff",
    actorId: staffUserId,
    actorName: staffName,
    companyName: "Trucking Pros Financial",
    reason: "Invoice funded and financially locked",
    outcome: "funded",
    changedFields: [],
    previousTotals: totalsOf(snap),
    revisedTotals: totalsOf(snap),
    snapshotAfter: snap,
  });

  const label = updated.invoiceNumber || updated.loadNumber || `#${submissionId}`;
  await notifyCarrierPortalUser(
    updated.portalUserId,
    updated.carrierId,
    submissionId,
    `staff_funded/${submissionId}/${updated.revisionNumber}`,
    "Invoice funded",
    `Submission ${label} ($${Number(updated.netAmount ?? updated.amount ?? 0).toFixed(2)}) has been funded.`,
  );

  return updated;
}

export async function doesBrokerRequireTicketApproval(brokerId: number | null | undefined): Promise<boolean> {
  if (!brokerId) return false;
  const [row] = await db
    .select({ requirePortalTicketApproval: brokers.requirePortalTicketApproval })
    .from(brokers)
    .where(eq(brokers.id, brokerId))
    .limit(1);
  return Boolean(row?.requirePortalTicketApproval);
}
