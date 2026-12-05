import { z } from "zod";

export const LEGAL_STATES = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR".split(" ");
const text = z.string().trim().max(10000).default("");
const short = z.string().trim().max(240).default("");
const date = z.string().refine(v => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v), "Use a valid YYYY-MM-DD date").default("");
const state = z.string().refine(v => LEGAL_STATES.includes(v), "Select a US jurisdiction");
export const legalDraftSchema = z.object({
  kind: z.enum(["ucc", "corporate"]),
  type: z.enum(["ucc_search", "ucc1", "ucc3_amendment", "ucc3_continuation", "ucc3_termination", "corporate_verification"]),
  legalName: z.string().trim().min(1).max(240), jurisdiction: state,
  debtorAddress: text, securedParty: short, securedPartyAddress: text, collateral: text,
  initialFilingNumber: short, amendmentDetails: text, filingNumber: short,
  filedOn: date, expiresOn: date, registrationNumber: short, registrationStatus: short,
  formationState: z.string().refine(v => !v || LEGAL_STATES.includes(v), "Select a formation state").default(""),
  goodStanding: z.enum(["unknown", "yes", "no"]).default("unknown"),
  finding: z.enum(["inconclusive", "no_liens_found", "liens_found"]).default("inconclusive"),
  sourceUrl: z.string().max(2000).refine(v => {
    if (!v) return true;
    try { return new URL(v).protocol === "https:"; } catch { return false; }
  }, "Evidence links must use HTTPS").default(""),
  observedOn: date, notes: text,
  documentIds: z.array(z.number().int().positive()).max(30).default([]),
  liens: z.array(z.object({ debtorName: short, securedParty: short, filingNumber: short, status: short, expiresOn: date }).strict()).max(50).default([]),
}).strict().superRefine((v, ctx) => {
  if ((v.kind === "corporate") !== (v.type === "corporate_verification")) ctx.addIssue({ code: "custom", message: "Review type does not match workflow" });
  if (v.expiresOn && v.filedOn && v.expiresOn < v.filedOn) ctx.addIssue({ code: "custom", message: "Expiration must not precede filing" });
});
export type LegalDraft = z.infer<typeof legalDraftSchema>;
export type LegalRecord = LegalDraft & {
  id: string; version: number; status: "draft" | "reviewed" | "approved" | "submitted_externally" | "confirmed_externally" | "rejected";
  provenance: "manual"; createdAt: string; updatedAt: string; createdBy: string; updatedBy: string;
  approvedBy?: string; approvedAt?: string; reminderIds?: number[]; supersededBy?: string;
};
export const legalActionSchema = z.object({
  action: z.enum(["save", "review", "approve", "record_submission", "record_confirmation", "reject"]),
  expectedVersion: z.number().int().positive(), record: legalDraftSchema.optional(),
  note: z.string().trim().max(10000).default(""), reference: z.string().trim().max(240).default(""),
  documentIds: z.array(z.number().int().positive()).max(30).optional(),
  filedOn: date.optional(), expiresOn: date.optional(),
}).strict();
export type LegalAction = z.infer<typeof legalActionSchema>;
export function applyLegalAction(current: LegalRecord, input: LegalAction, actor: { id: string; manager: boolean }, now = new Date()): LegalRecord {
  if (input.expectedVersion !== current.version) throw Object.assign(new Error("This review changed. Refresh before trying again."), { status: 409 });
  if (input.action !== "save" && !actor.manager) throw Object.assign(new Error("Manager or administrator approval is required"), { status: 403 });
  const filing = !["ucc_search", "corporate_verification"].includes(current.type);
  const valid = input.action === "save" ? current.status === "draft"
    : input.action === "review" ? !filing && current.status === "draft"
    : input.action === "approve" ? filing && current.status === "draft"
    : input.action === "record_submission" ? filing && current.status === "approved"
    : input.action === "record_confirmation" ? filing && current.status === "submitted_externally"
    : ["draft", "approved", "submitted_externally"].includes(current.status);
  if (!valid) throw Object.assign(new Error("This action is not allowed in the current review state"), { status: 409 });
  if (input.action !== "save" && input.record) throw Object.assign(new Error("Save the draft before requesting a decision"), { status: 400 });
  let next: LegalRecord = { ...current };
  if (input.action === "save") {
    if (!input.record || input.record.kind !== current.kind || input.record.type !== current.type) throw Object.assign(new Error("Save requires the same review type"), { status: 400 });
    next = { ...next, ...input.record };
  }
  if (input.action === "approve" && (!current.debtorAddress || !current.securedParty || !current.securedPartyAddress || (current.type === "ucc1" && !current.collateral) || (current.type.startsWith("ucc3") && !current.initialFilingNumber) || (current.type === "ucc3_amendment" && !current.amendmentDetails))) {
    throw Object.assign(new Error("Complete debtor, secured party, collateral or amendment details and original filing reference before approval"), { status: 400 });
  }
  if (input.action === "review" && (!current.documentIds.length || !current.observedOn || !current.sourceUrl)) throw Object.assign(new Error("Review requires supporting documents, source URL and observation date"), { status: 400 });
  if (input.action === "review" && current.type === "ucc_search" && (current.finding === "no_liens_found" && current.liens.length || current.finding === "liens_found" && (!current.liens.length || current.liens.some(l => !l.securedParty || !l.filingNumber)))) {
    throw Object.assign(new Error("Reconcile the lien finding with creditor and filing-reference entries"), { status: 400 });
  }
  if (current.observedOn && current.observedOn > now.toISOString().slice(0, 10)) throw Object.assign(new Error("Observation date cannot be in the future"), { status: 400 });
  if (input.action === "record_submission" || input.action === "record_confirmation") {
    next.documentIds = [...new Set([...current.documentIds, ...(input.documentIds ?? [])])];
    if (next.documentIds.length > 30) throw Object.assign(new Error("A review can link at most 30 evidence documents"), { status: 400 });
    if (input.filedOn) next.filedOn = input.filedOn;
    if (input.expiresOn) next.expiresOn = input.expiresOn;
    if (!input.note || !input.reference || !next.documentIds.length) throw Object.assign(new Error("External filing updates require evidence documents, reference and explanatory note"), { status: 400 });
    next.filingNumber = input.reference;
  }
  if (next.filedOn && next.expiresOn && next.expiresOn < next.filedOn) throw Object.assign(new Error("Expiration must not precede filing"), { status: 400 });
  if (input.action === "record_confirmation" && (!next.filedOn || !next.expiresOn && current.type !== "ucc3_termination")) throw Object.assign(new Error("Record actual filing and expiration dates with the confirmation; do not infer a legal expiration"), { status: 400 });
  if (input.action === "record_confirmation" && next.filedOn > now.toISOString().slice(0, 10)) throw Object.assign(new Error("Confirmed filings cannot have a future filing date"), { status: 400 });
  if (input.action === "reject" && !input.note) throw Object.assign(new Error("Explain the rejection"), { status: 400 });
  if (input.action === "review") next.status = "reviewed";
  if (input.action === "approve") { next.status = "approved"; next.approvedBy = actor.id; next.approvedAt = now.toISOString(); }
  if (input.action === "record_submission") next.status = "submitted_externally";
  if (input.action === "record_confirmation") next.status = "confirmed_externally";
  if (input.action === "reject") next.status = "rejected";
  return { ...next, version: current.version + 1, updatedAt: now.toISOString(), updatedBy: actor.id, provenance: "manual" };
}
