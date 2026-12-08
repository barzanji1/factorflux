import { z } from "zod";

export interface SupportedDocumentType {
  value: string;
  label: string;
  description: string;
  canonicalType: string;
}

export const SUPPORTED_DOCUMENT_TYPES: readonly SupportedDocumentType[] = [
  {
    value: "rate_confirmation",
    label: "Rate Confirmation",
    description: "Signed rate confirmation from broker or shipper confirming load details and agreed rate",
    canonicalType: "rate_confirmation",
  },
  {
    value: "bill_of_lading",
    label: "Bill of Lading (BOL)",
    description: "Signed BOL confirming pickup and delivery of the freight shipment",
    canonicalType: "bol",
  },
  {
    value: "invoice",
    label: "Commercial Invoice",
    description: "Carrier invoice issued to the broker or debtor for the completed load",
    canonicalType: "commercial_invoice",
  },
  {
    value: "proof_of_delivery",
    label: "Proof of Delivery (POD)",
    description: "Signed delivery receipt confirming successful delivery to the consignee",
    canonicalType: "pod",
  },
  {
    value: "lumper_receipt",
    label: "Lumper Receipt",
    description: "Receipt documenting lumper unloading or loading fees for the load",
    canonicalType: "lumper_receipt",
  },
  {
    value: "receipt",
    label: "Receipt",
    description: "Supporting operational or accessorial receipt for the shipment",
    canonicalType: "receipt",
  },
  {
    value: "noa",
    label: "Notice of Assignment",
    description: "Notice of Assignment directing debtor payments to Trucking Pros Financial",
    canonicalType: "noa",
  },
  {
    value: "release_letter",
    label: "Release Letter",
    description: "Signed release letter from a prior factoring company or lienholder",
    canonicalType: "release_letter",
  },
  {
    value: "other",
    label: "Other Document",
    description: "Additional supporting paperwork required for specific carrier categories",
    canonicalType: "other",
  },
] as const;

export const SUPPORTED_DOCUMENT_TYPE_VALUES = SUPPORTED_DOCUMENT_TYPES.map(t => t.value);

export function findSupportedDocumentType(value: string): SupportedDocumentType | undefined {
  return SUPPORTED_DOCUMENT_TYPES.find(t => t.value === value);
}

export function slugifyCategoryName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 100);
}

export const carrierCategoryInputSchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional().default(true),
  cargoType: z.enum(["otr_load", "dump_truck_ticket", "hotshot", "other"]).nullable().optional(),
});

export const agentCategoryInputSchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional().default(true),
});

export const brokerCategoryInputSchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(120),
  description: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional().default(true),
});

export const documentRuleInputSchema = z.object({
  documentType: z.string().trim().min(1, "Document type is required").max(80),
  label: z.string().trim().min(1, "Display label is required").max(160),
  description: z.string().trim().max(1000).nullable().optional(),
  required: z.boolean().default(true),
  requiredForStage: z.enum(["start_review", "approve"]).default("start_review"),
  sortOrder: z.number().int().min(0).max(9999).default(0),
  active: z.boolean().default(true),
  allCarrierCategories: z.boolean().default(true),
  allEligibleAgents: z.boolean().default(true),
  carrierCategoryIds: z.array(z.number().int().positive()).default([]),
  agentCategoryIds: z.array(z.number().int().positive()).default([]),
  agentIds: z.array(z.string().trim().min(1)).default([]),
});

export const documentRulePatchSchema = documentRuleInputSchema.partial();

export const csvImportTargetSchema = z.enum(["carrier_categories", "agent_categories", "broker_categories"]);

export const csvFieldMappingSchema = z.object({
  categoryName: z.string().trim().min(1),
  description: z.string().trim().optional().default(""),
  active: z.string().trim().optional().default(""),
  memberIdentifier: z.string().trim().optional().default(""),
});

export const csvImportPreviewRequestSchema = z.object({
  target: csvImportTargetSchema,
  csvText: z.string().min(1, "CSV content is required").max(1_000_000),
  mapping: csvFieldMappingSchema.optional(),
});

export const csvImportApplyRequestSchema = z.object({
  target: csvImportTargetSchema,
  csvText: z.string().min(1, "CSV content is required").max(1_000_000),
  mapping: csvFieldMappingSchema,
  skipInvalidRows: z.boolean().default(true),
});

export interface CategorySummary {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  active: boolean;
  cargoType?: string | null;
  memberCount: number;
  memberIds?: (number | string)[];
  createdAt?: string | Date | null;
}

export interface AgentSummary {
  id: string;
  name: string;
  email: string | null;
  role: string;
  status: string;
  categoryIds: number[];
}

export interface CarrierSummary {
  id: number;
  name: string;
  mcNumber: string | null;
  cargoType: string | null;
  status: string;
  categoryIds: number[];
}

export interface BrokerSummary {
  id: number;
  name: string;
  mcNumber: string | null;
  status: string;
  categoryIds: number[];
}

export interface EnrichedDocumentRule {
  id: number;
  documentType: string;
  label: string;
  description: string | null;
  required: boolean;
  requiredForStage: "start_review" | "approve";
  sortOrder: number;
  active: boolean;
  allCarrierCategories: boolean;
  allEligibleAgents: boolean;
  carrierCategoryIds: number[];
  carrierCategories: Array<{ id: number; name: string; active: boolean }>;
  agentCategoryIds: number[];
  agentCategories: Array<{ id: number; name: string; active: boolean }>;
  agentIds: string[];
  agents: Array<{ id: string; name: string; role: string }>;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
}

export interface CsvImportPreviewRow {
  rowNumber: number;
  categoryName: string;
  description: string | null;
  active: boolean;
  memberIdentifier: string | null;
  matchedMemberId: number | string | null;
  matchedMemberName: string | null;
  duplicateCategory: boolean;
  duplicateInFile: boolean;
  errors: string[];
  valid: boolean;
}

export interface CsvImportPreviewResponse {
  target: "carrier_categories" | "agent_categories" | "broker_categories";
  headers: string[];
  suggestedMapping: z.infer<typeof csvFieldMappingSchema>;
  rows: CsvImportPreviewRow[];
  summary: {
    totalRows: number;
    validRows: number;
    invalidRows: number;
    newCategories: number;
    existingCategories: number;
    duplicateRowsInFile: number;
    matchedMembers: number;
  };
}
