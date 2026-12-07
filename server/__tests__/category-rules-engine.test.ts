import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../db";
import {
  agentCategories,
  agentCategoryAssignments,
  carrierCategories,
  carrierCategoryAssignments,
  clients,
  documentRuleAgentCategories,
  documentRuleAgents,
  documentRuleCarrierCategories,
  documentRules,
  documents,
  invoices,
  ruleAuditLogs,
  users,
} from "../../shared/schema";
import { eq, inArray } from "drizzle-orm";
import {
  applyCategoryCsvImport,
  createAgentCategory,
  createCarrierCategory,
  createEnrichedDocumentRule,
  deleteDocumentRuleWithAudit,
  listRuleAuditLogs,
  previewCategoryCsvImport,
  resolveRulesForCarrier,
  setAgentCategoryMembers,
  setCarrierCategoryMembers,
  updateCarrierCategory,
  updateEnrichedDocumentRule,
} from "../services/rulesEngine";
import {
  evaluateSubmissionDocuments,
  getDocumentCompleteness,
  guardDocsForApproval,
  guardDocsForReview,
} from "../services/docValidation";

const PREFIX = `rules_test_${Date.now()}`;

async function seedFixtures() {
  const [admin] = await db.insert(users).values({
    id: `${PREFIX}_admin`,
    email: `${PREFIX}_admin@example.com`,
    firstName: "Rules",
    lastName: "Admin",
    role: "admin",
    status: "active",
  }).returning();

  const [agentA] = await db.insert(users).values({
    id: `${PREFIX}_agent_a`,
    email: `${PREFIX}_agent_a@example.com`,
    firstName: "Alice",
    lastName: "Reviewer",
    role: "employee",
    status: "active",
  }).returning();

  const [agentB] = await db.insert(users).values({
    id: `${PREFIX}_agent_b`,
    email: `${PREFIX}_agent_b@example.com`,
    firstName: "Bob",
    lastName: "Specialist",
    role: "employee",
    status: "active",
  }).returning();

  const [carrierOtr] = await db.insert(clients).values({
    name: `${PREFIX} OTR Carrier`,
    mcNumber: `MC${String(Date.now()).slice(-6)}1`,
    cargoType: "otr_load",
    status: "active",
  }).returning();

  const [carrierDump] = await db.insert(clients).values({
    name: `${PREFIX} Dump Carrier`,
    mcNumber: `MC${String(Date.now()).slice(-6)}2`,
    cargoType: "dump_truck_ticket",
    status: "active",
  }).returning();

  return { admin, agentA, agentB, carrierOtr, carrierDump };
}

test("Category-based Rules & Agent Assignment Engine end-to-end", async () => {
  const createdRuleIds: number[] = [];
  const createdCarrierCatIds: number[] = [];
  const createdAgentCatIds: number[] = [];
  const createdInvoiceIds: number[] = [];
  const { admin, agentA, agentB, carrierOtr, carrierDump } = await seedFixtures();

  try {
    // 1. Carrier Category CRUD + Member Assignment (reusing LOAD_TYPES + custom categories)
    const hazmatCat = await createCarrierCategory(
      { name: `${PREFIX} Hazmat`, description: "Hazardous freight carriers", active: true },
      admin.id,
    );
    createdCarrierCatIds.push(hazmatCat.id);

    const reeferCat = await createCarrierCategory(
      { name: `${PREFIX} Reefer`, description: "Temperature controlled carriers", active: true },
      admin.id,
    );
    createdCarrierCatIds.push(reeferCat.id);

    await setCarrierCategoryMembers(hazmatCat.id, [carrierOtr.id], admin.id);
    const updatedReefer = await setCarrierCategoryMembers(reeferCat.id, [carrierOtr.id], admin.id);
    assert.equal(updatedReefer.memberCount, 1);

    // 2. Agent Category CRUD + Member Assignment
    const seniorDesk = await createAgentCategory(
      { name: `${PREFIX} Senior Desk`, description: "High-compliance review desk", active: true },
      admin.id,
    );
    createdAgentCatIds.push(seniorDesk.id);
    await setAgentCategoryMembers(seniorDesk.id, [agentA.id], admin.id);

    // 3. Reject unsupported raw document types
    await assert.rejects(
      () =>
        createEnrichedDocumentRule(
          {
            documentType: "made_up_manual_type",
            label: "Bad Type",
            required: true,
            requiredForStage: "start_review",
            allCarrierCategories: true,
            allEligibleAgents: true,
          },
          admin.id,
        ),
      /Unsupported document type/,
    );

    // 4. Overlapping category rules deduplication:
    //    - Hazmat requires lumper_receipt at "approve" (optional=false -> required=true)
    //    - Reefer requires lumper_receipt at "start_review" (stricter stage!)
    const hazmatLumper = await createEnrichedDocumentRule(
      {
        documentType: "lumper_receipt",
        label: "Hazmat Lumper Receipt",
        required: true,
        requiredForStage: "approve",
        sortOrder: 20,
        active: true,
        allCarrierCategories: false,
        carrierCategoryIds: [hazmatCat.id],
        allEligibleAgents: false,
        agentCategoryIds: [seniorDesk.id],
        agentIds: [],
      },
      admin.id,
    );
    createdRuleIds.push(hazmatLumper.id);

    const reeferLumper = await createEnrichedDocumentRule(
      {
        documentType: "lumper_receipt",
        label: "Reefer Lumper Receipt",
        required: true,
        requiredForStage: "start_review",
        sortOrder: 15,
        active: true,
        allCarrierCategories: false,
        carrierCategoryIds: [reeferCat.id],
        allEligibleAgents: false,
        agentCategoryIds: [],
        agentIds: [agentB.id],
      },
      admin.id,
    );
    createdRuleIds.push(reeferLumper.id);

    // Carrier OTR belongs to both Hazmat and Reefer -> lumper_receipt must appear ONCE with earliest stage "start_review"
    const otrResolution = await resolveRulesForCarrier(carrierOtr.id);
    const lumperReqs = otrResolution.requirements.filter(r => r.canonicalType === "lumper_receipt");
    assert.equal(lumperReqs.length, 1, "Overlapping lumper_receipt rules must deduplicate into one requirement");
    assert.equal(lumperReqs[0].rule.required, true);
    assert.equal(lumperReqs[0].rule.requiredForStage, "start_review", "Earliest stage (start_review) must win");
    assert.equal(lumperReqs[0].matchedRuleIds.length, 2);
    assert.ok(lumperReqs[0].responsibleAgents.some(a => a.id === agentA.id), "Agent from category must be resolved");
    assert.ok(lumperReqs[0].responsibleAgents.some(a => a.id === agentB.id), "Individual assigned agent must be resolved");

    // Carrier Dump is NOT in Hazmat or Reefer -> lumper_receipt must NOT apply
    const dumpResolution = await resolveRulesForCarrier(carrierDump.id);
    assert.equal(
      dumpResolution.requirements.some(r => r.canonicalType === "lumper_receipt"),
      false,
      "Category-scoped rules must not leak to unrelated carriers",
    );

    // 5. Deactivating a category removes its rules from resolution
    await updateCarrierCategory(reeferCat.id, { active: false }, admin.id);
    const afterDeactivate = await resolveRulesForCarrier(carrierOtr.id);
    const lumperAfter = afterDeactivate.requirements.find(r => r.canonicalType === "lumper_receipt");
    assert.ok(lumperAfter, "Hazmat rule still applies");
    assert.equal(lumperAfter!.rule.requiredForStage, "approve", "Inactive Reefer category rule no longer tightens stage");

    // 6. Invoice lifecycle completeness & guards enforce category rules
    const [inv] = await db.insert(invoices).values({
      invoiceNumber: `INV-${PREFIX}`,
      loadId: null,
      clientId: carrierOtr.id,
      amount: "1500.00",
      status: "submitted",
      submittedBy: agentA.id,
    }).returning();
    createdInvoiceIds.push(inv.id);

    // Upload only Rate Con + BOL (missing Hazmat lumper_receipt required for approve)
    await db.insert(documents).values([
      { invoiceId: inv.id, loadId: null, clientId: carrierOtr.id, documentType: "rate_confirmation", filename: "rc.pdf", originalName: "rc.pdf", size: 100, mimeType: "application/pdf", uploadedBy: agentA.id },
      { invoiceId: inv.id, loadId: null, clientId: carrierOtr.id, documentType: "bill_of_lading", filename: "bol.pdf", originalName: "bol.pdf", size: 100, mimeType: "application/pdf", uploadedBy: agentA.id },
    ]);

    const completeness = await getDocumentCompleteness(inv.id);
    assert.equal(completeness.canStartReview, true);
    assert.equal(completeness.canApprove, false, "Missing Hazmat lumper receipt must block approval");
    assert.ok(completeness.missingForApproval.includes("Hazmat Lumper Receipt"));

    const reviewGuard = await guardDocsForReview({ invoiceId: inv.id });
    assert.equal(reviewGuard, null);
    const approvalGuard = await guardDocsForApproval({ invoiceId: inv.id });
    assert.ok(approvalGuard && approvalGuard.code === "missing_approval_docs");

    // 7. Portal submission evaluation enforces the same category rules
    const subEvalMissing = await evaluateSubmissionDocuments(carrierOtr.id, [
      { documentType: "rate_confirmation" },
      { documentType: "bill_of_lading" },
    ]);
    assert.equal(subEvalMissing.canApprove, false);
    assert.ok(subEvalMissing.missingForApproval.includes("Hazmat Lumper Receipt"));

    const subEvalComplete = await evaluateSubmissionDocuments(carrierOtr.id, [
      { documentType: "rate_confirmation" },
      { documentType: "bill_of_lading" },
      { documentType: "lumper_receipt" },
    ]);
    assert.equal(subEvalComplete.canApprove, true);

    // 8. Validated CSV preview & apply (including Formidable-style headers, duplicates, and row errors)
    const csvText = [
      `"Category","Where?","Status","Email"`,
      `"${PREFIX} Followup Cat","Collections","Active","${agentA.email}"`,
      `"${PREFIX} Followup Cat","Collections","Active","${agentA.email}"`, // duplicate in file
      `"","Missing Name","Active",""`, // invalid row
      `"${PREFIX} Bad Agent Cat","Desk","Active","nonexistent@example.com"`, // invalid member
    ].join("\n");

    const preview = await previewCategoryCsvImport({ target: "agent_categories", csvText });
    assert.equal(preview.summary.totalRows, 4);
    assert.equal(preview.summary.validRows, 2);
    assert.equal(preview.summary.invalidRows, 2);
    assert.equal(preview.summary.duplicateRowsInFile, 1);
    assert.equal(preview.summary.matchedMembers, 2);

    const applied = await applyCategoryCsvImport(
      {
        target: "agent_categories",
        csvText,
        mapping: preview.suggestedMapping,
        skipInvalidRows: true,
      },
      admin.id,
    );
    assert.equal(applied.createdCategories, 1);
    assert.equal(applied.assignmentsCreated, 1);

    // Clean up CSV-created agent category after tracking its ID
    const csvCats = await db.select().from(agentCategories).where(eq(agentCategories.name, `${PREFIX} Followup Cat`));
    for (const c of csvCats) createdAgentCatIds.push(c.id);

    // 9. Update + Delete rule + Audit log verification
    await updateEnrichedDocumentRule(hazmatLumper.id, { required: false }, admin.id);
    await deleteDocumentRuleWithAudit(reeferLumper.id, admin.id);

    const logs = await listRuleAuditLogs(25);
    assert.ok(logs.some(l => l.entityType === "rule" && l.action === "created"));
    assert.ok(logs.some(l => l.entityType === "rule" && l.action === "deleted"));
    assert.ok(logs.some(l => l.entityType === "csv_import" && l.action === "imported"));
  } finally {
    // Clean up all test fixtures cleanly
    if (createdInvoiceIds.length) {
      await db.delete(documents).where(inArray(documents.invoiceId, createdInvoiceIds));
      await db.delete(invoices).where(inArray(invoices.id, createdInvoiceIds));
    }
    if (createdRuleIds.length) {
      await db.delete(documentRuleCarrierCategories).where(inArray(documentRuleCarrierCategories.ruleId, createdRuleIds));
      await db.delete(documentRuleAgentCategories).where(inArray(documentRuleAgentCategories.ruleId, createdRuleIds));
      await db.delete(documentRuleAgents).where(inArray(documentRuleAgents.ruleId, createdRuleIds));
      await db.delete(documentRules).where(inArray(documentRules.id, createdRuleIds));
    }
    if (createdCarrierCatIds.length) {
      await db.delete(carrierCategoryAssignments).where(inArray(carrierCategoryAssignments.categoryId, createdCarrierCatIds));
      await db.delete(carrierCategories).where(inArray(carrierCategories.id, createdCarrierCatIds));
    }
    if (createdAgentCatIds.length) {
      await db.delete(agentCategoryAssignments).where(inArray(agentCategoryAssignments.categoryId, createdAgentCatIds));
      await db.delete(agentCategories).where(inArray(agentCategories.id, createdAgentCatIds));
    }
    await db.delete(ruleAuditLogs).where(eq(ruleAuditLogs.actorId, admin.id));
    await db.delete(clients).where(inArray(clients.id, [carrierOtr.id, carrierDump.id]));
    await db.delete(users).where(inArray(users.id, [admin.id, agentA.id, agentB.id]));
  }
});
