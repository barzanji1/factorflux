/**
 * Document Validation Service
 * ────────────────────────────────────────────────────────────────────────────
 * Checks which required documents are present for an invoice or portal
 * submission at each lifecycle stage, resolving applicable category-based
 * and global rules with overlap deduplication.
 */

import { db } from "../db";
import {
  documentRules,
  invoiceDocReviews,
  documents,
  invoices,
} from "../../shared/schema";
import { eq, desc } from "drizzle-orm";
import { documentClassification } from "../../shared/document-display";
import type {
  DocumentRule,
  InvoiceDocReview,
} from "../../shared/schema";
import { resolveRulesForCarrier } from "./rulesEngine";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DocRuleStatus {
  rule: DocumentRule;
  uploaded: boolean;
  document?: {
    id: number;
    originalName: string;
    status: string;
    createdAt: Date | null;
  };
  matchedRuleIds?: number[];
  matchedCategoryNames?: string[];
  isGlobal?: boolean;
  allEligibleAgents?: boolean;
  responsibleAgentCategories?: Array<{ id: number; name: string }>;
  responsibleAgents?: Array<{ id: string; name: string; role: string }>;
}

export interface DocCompleteness {
  rules: DocRuleStatus[];
  completenessPercent: number;
  missingForReview: string[];
  missingForApproval: string[];
  canStartReview: boolean;
  canApprove: boolean;
  reviews: InvoiceDocReview[];
  carrierCategories: Array<{ id: number; name: string; slug: string }>;
  allEligibleAgents: boolean;
  responsibleAgentCategories: Array<{ id: number; name: string }>;
  responsibleAgents: Array<{ id: string; name: string; role: string }>;
}

export function checklistType(type: string): string {
  if (type === "bill_of_lading") return "bol";
  if (["invoice", "carrier_invoice", "freight_invoice"].includes(type)) return "commercial_invoice";
  if (type === "bol_pod") return "bol";
  if (type === "proof_of_delivery") return "pod";
  return type;
}

// ─── Core function ────────────────────────────────────────────────────────────

export async function getDocumentCompleteness(
  invoiceId: number,
  executor: Pick<typeof db, "select"> = db,
): Promise<DocCompleteness> {
  const [[inv], docs, reviews] = await Promise.all([
    executor.select({ id: invoices.id, clientId: invoices.clientId }).from(invoices).where(eq(invoices.id, invoiceId)).limit(1),
    executor.select({
      id: documents.id,
      documentType: documents.documentType,
      finalDocumentType: documents.finalDocumentType,
      candidateDocumentType: documents.candidateDocumentType,
      aiDocumentType: documents.aiDocumentType,
      classificationSource: documents.classificationSource,
      originalName: documents.originalName,
      status: documents.status,
      createdAt: documents.createdAt,
    }).from(documents).where(eq(documents.invoiceId, invoiceId)),
    executor.select().from(invoiceDocReviews)
      .where(eq(invoiceDocReviews.invoiceId, invoiceId))
      .orderBy(desc(invoiceDocReviews.createdAt)),
  ]);

  const resolution = await resolveRulesForCarrier(inv?.clientId ?? null, executor);

  const docsByType = new Map<string, (typeof docs)[number]>(
    docs.map(d => [checklistType(documentClassification(d)), d]),
  );

  const ruleStatuses: DocRuleStatus[] = resolution.requirements.map(req => ({
    rule: req.rule,
    uploaded: docsByType.has(req.canonicalType),
    document: docsByType.get(req.canonicalType),
    matchedRuleIds: req.matchedRuleIds,
    matchedCategoryNames: req.matchedCategoryNames,
    isGlobal: req.isGlobal,
    allEligibleAgents: req.allEligibleAgents,
    responsibleAgentCategories: req.responsibleAgentCategories,
    responsibleAgents: req.responsibleAgents,
  }));

  const required = ruleStatuses.filter(r => r.rule.required);
  const uploaded = required.filter(r => r.uploaded);
  const completenessPercent =
    required.length === 0 ? 100 : Math.round((uploaded.length / required.length) * 100);

  const missingForReview = ruleStatuses
    .filter(r => r.rule.required && r.rule.requiredForStage === "start_review" && !r.uploaded)
    .map(r => r.rule.label);

  const missingForApproval = ruleStatuses
    .filter(r => r.rule.required && r.rule.requiredForStage === "approve" && !r.uploaded)
    .map(r => r.rule.label);

  return {
    rules: ruleStatuses,
    completenessPercent,
    missingForReview,
    missingForApproval,
    canStartReview: missingForReview.length === 0,
    canApprove: missingForReview.length === 0 && missingForApproval.length === 0,
    reviews,
    carrierCategories: resolution.carrierCategories,
    allEligibleAgents: resolution.allEligibleAgents,
    responsibleAgentCategories: resolution.responsibleAgentCategories,
    responsibleAgents: resolution.responsibleAgents,
  };
}

/**
 * Evaluates a Portal Submission's uploaded documents against the carrier's
 * applicable category-based and global rules.
 */
export async function evaluateSubmissionDocuments(
  carrierId: number | null | undefined,
  submissionDocs: Array<{ docType?: string | null; documentType?: string | null; originalName?: string | null }>,
  executor: Pick<typeof db, "select"> = db,
) {
  const resolution = await resolveRulesForCarrier(carrierId ?? null, executor);
  const presentTypes = new Set(
    submissionDocs
      .map(d => d.docType || d.documentType || "")
      .filter(Boolean)
      .map(t => checklistType(t)),
  );

  const requirements = resolution.requirements.map(req => ({
    documentType: req.rule.documentType,
    label: req.rule.label,
    required: req.rule.required,
    requiredForStage: req.rule.requiredForStage,
    present: presentTypes.has(req.canonicalType),
    isGlobal: req.isGlobal,
    matchedCategoryNames: req.matchedCategoryNames,
    responsibleAgents: req.responsibleAgents,
    responsibleAgentCategories: req.responsibleAgentCategories,
  }));

  const missingForReview = requirements.filter(r => r.required && r.requiredForStage === "start_review" && !r.present).map(r => r.label);
  const missingForApproval = requirements.filter(r => r.required && r.requiredForStage === "approve" && !r.present).map(r => r.label);

  return {
    carrierCategories: resolution.carrierCategories,
    allEligibleAgents: resolution.allEligibleAgents,
    responsibleAgentCategories: resolution.responsibleAgentCategories,
    responsibleAgents: resolution.responsibleAgents,
    requirements,
    missingForReview,
    missingForApproval,
    canStartReview: missingForReview.length === 0,
    canApprove: missingForReview.length === 0 && missingForApproval.length === 0,
  };
}

export async function getInvoiceDocumentTypes(invoiceId: number): Promise<Set<string>> {
  const docs = await db.select({
    documentType: documents.documentType,
    finalDocumentType: documents.finalDocumentType,
    candidateDocumentType: documents.candidateDocumentType,
    aiDocumentType: documents.aiDocumentType,
    classificationSource: documents.classificationSource,
  }).from(documents).where(eq(documents.invoiceId, invoiceId));
  return new Set(docs.map(doc => checklistType(documentClassification(doc))));
}

// ─── Guards (called by lifecycle engine) ─────────────────────────────────────

type Ctx = { invoiceId: number };

export async function guardDocsForReview(ctx: Ctx): Promise<{ code: string; message: string; severity: "error" | "warning" } | null> {
  const { missingForReview: missing } = await getDocumentCompleteness(ctx.invoiceId);

  return missing.length === 0 ? null : {
    code: "missing_review_docs",
    message: `Missing documents required to begin review: ${missing.join(", ")}`,
    severity: "error",
  };
}

export async function guardDocsForApproval(ctx: Ctx): Promise<{ code: string; message: string; severity: "error" | "warning" } | null> {
  const completeness = await getDocumentCompleteness(ctx.invoiceId);
  const missing = [...completeness.missingForReview, ...completeness.missingForApproval];

  return missing.length === 0 ? null : {
    code: "missing_approval_docs",
    message: `Missing documents required for approval: ${missing.join(", ")}`,
    severity: "error",
  };
}

// ─── Seed default freight-factoring document rules ────────────────────────────

export async function seedDocumentRules(): Promise<void> {
  const [existing] = await db.select({ id: documentRules.id }).from(documentRules).limit(1);
  if (existing) {
    // Commercial invoices and PODs remain visible checklist items, but they
    // must not block review, approval, or required-document completeness
    // on the default global rules.
    await db.update(documentRules)
      .set({ required: false })
      .where(eq(documentRules.documentType, "invoice"));
    await db.update(documentRules)
      .set({ required: false })
      .where(eq(documentRules.documentType, "proof_of_delivery"));
    return;
  }

  await db.insert(documentRules).values([
    {
      documentType: "rate_confirmation",
      label: "Rate Confirmation",
      description: "Signed rate confirmation from broker/shipper confirming load details and agreed rate",
      required: true,
      requiredForStage: "start_review",
      sortOrder: 1,
      active: true,
      allCarrierCategories: true,
      allEligibleAgents: true,
    },
    {
      documentType: "bill_of_lading",
      label: "Bill of Lading (BOL)",
      description: "Signed BOL confirming pickup and delivery of the freight shipment",
      required: true,
      requiredForStage: "start_review",
      sortOrder: 2,
      active: true,
      allCarrierCategories: true,
      allEligibleAgents: true,
    },
    {
      documentType: "invoice",
      label: "Commercial Invoice",
      description: "Carrier invoice issued to the broker or debtor for the completed load",
      required: false,
      requiredForStage: "approve",
      sortOrder: 3,
      active: true,
      allCarrierCategories: true,
      allEligibleAgents: true,
    },
    {
      documentType: "proof_of_delivery",
      label: "Proof of Delivery (POD)",
      description: "Signed delivery receipt confirming successful delivery to the consignee",
      required: false,
      requiredForStage: "approve",
      sortOrder: 4,
      active: true,
      allCarrierCategories: true,
      allEligibleAgents: true,
    },
  ]);

  console.log("[docValidation] Default document rules seeded");
}
