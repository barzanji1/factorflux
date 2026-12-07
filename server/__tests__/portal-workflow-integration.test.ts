import test from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../db";
import {
  brokers,
  carrierPortalUsers,
  carrierSubmissionDocs,
  carrierSubmissions,
  clients,
  submissionRevisions,
  users,
} from "../../shared/schema";
import {
  BillingValidationError,
  calculatePortalBilling,
  diffSubmissionSnapshots,
  hasMaterialFinancialChange,
} from "../../shared/portal-billing";
import {
  PortalWorkflowError,
  extractSnapshot,
  getBrokerTicketSubmissionDetail,
  getCarrierSubmissionWorkflowDetail,
  getStaffSubmissionRevisions,
  listBrokerTicketSubmissions,
  lockSubmissionOnFunding,
  recordInitialSubmissionRevision,
  requestPostFundingAdjustment,
  reviewBrokerTicketSubmission,
  staffRequestSubmissionCorrections,
  updateCarrierSubmissionWorkflow,
} from "../services/portalWorkflow";

const PREFIX = `pwf_test_${Date.now()}`;

test("Quarter-hour hourly & dynamic billing server-authoritative integer-cent arithmetic", () => {
  // 1. Exact spec example: 21.75 hrs * $200/hr = $4,350.00
  const ex1 = calculatePortalBilling({
    billingMethod: "hourly",
    hoursWorked: "21.75",
    hourlyRate: "200.00",
  });
  assert.equal(ex1.grossAmount, "4350.00");
  assert.equal(ex1.netAmount, "4350.00");

  // 2. Screenshot example: 11.75 hrs * $140/hr = $1,645.00; 3% broker fee = $49.35 -> Net = $1,595.65
  const ex2 = calculatePortalBilling({
    billingMethod: "hourly",
    hoursWorked: "11.75",
    hourlyRate: "140.00",
    brokerFeePercent: "3",
    brokerFeeFixed: "0",
    fuelSurchargePercent: "0",
    fuelSurchargeFixed: "0",
  });
  assert.equal(ex2.grossAmount, "1645.00");
  assert.equal(ex2.brokerFeeAmount, "49.35");
  assert.equal(ex2.netAmount, "1595.65");

  // 3. Reject non-quarter-hour increments (.10, .33, .60)
  assert.throws(
    () => calculatePortalBilling({ billingMethod: "hourly", hoursWorked: "11.30", hourlyRate: "140" }),
    BillingValidationError,
  );
  assert.throws(
    () => calculatePortalBilling({ billingMethod: "hourly", hoursWorked: "8.15", hourlyRate: "120" }),
    BillingValidationError,
  );

  // 4. Per-ton with fixed broker fee + percentage fuel surcharge
  const ex3 = calculatePortalBilling({
    billingMethod: "per_ton",
    quantity: "24.50",
    unitRate: "40.00",
    brokerFeeFixed: "25.00",
    fuelSurchargePercent: "5",
  });
  assert.equal(ex3.grossAmount, "980.00");
  assert.equal(ex3.brokerFeeAmount, "25.00");
  assert.equal(ex3.fuelSurchargeAmount, "49.00");
  assert.equal(ex3.netAmount, "1004.00");

  // 5. Per-mile & flat-rate & per-load
  const ex4 = calculatePortalBilling({ billingMethod: "per_mile", quantity: "350", unitRate: "3.25" });
  assert.equal(ex4.grossAmount, "1137.50");
  const ex5 = calculatePortalBilling({ billingMethod: "flat_rate", flatAmount: "2450.00" });
  assert.equal(ex5.netAmount, "2450.00");
  const ex6 = calculatePortalBilling({ billingMethod: "per_load", quantity: "3", unitRate: "650.00" });
  assert.equal(ex6.netAmount, "1950.00");
});

test("End-to-end Carrier -> Broker edit/approve -> Portal Submissions -> Funding Lock & Isolation", async () => {
  const createdSubIds: number[] = [];
  const [staff] = await db.insert(users).values({
    id: `${PREFIX}_staff`,
    email: `${PREFIX}_staff@example.com`,
    firstName: "Portal",
    lastName: "Agent",
    role: "manager",
    status: "active",
  }).returning();

  const [carrier] = await db.insert(clients).values({
    name: `${PREFIX} Dump Carrier LLC`,
    mcNumber: `MC${String(Date.now()).slice(-6)}9`,
    cargoType: "dump_truck_ticket",
    status: "active",
  }).returning();

  const [brokerA] = await db.insert(brokers).values({
    name: `${PREFIX} Authorized Broker LLC`,
    contactPerson: "Enrique Marsenaro",
    email: `${PREFIX}_broker_a@example.com`,
    phone: "555-0101",
    status: "active",
    requirePortalTicketApproval: true,
  }).returning();

  const [brokerB] = await db.insert(brokers).values({
    name: `${PREFIX} Unrelated Broker LLC`,
    contactPerson: "Other Contact",
    email: `${PREFIX}_broker_b@example.com`,
    phone: "555-0102",
    status: "active",
    requirePortalTicketApproval: false,
  }).returning();

  const { rows: [brokerAcctA] } = await pool.query<{ id: number; email: string }>(
    `INSERT INTO broker_portal_users(broker_id, company_name, contact_name, email, phone, password_hash)
     VALUES($1, $2, $3, $4, $5, $6) RETURNING id, email`,
    [brokerA.id, brokerA.name, "Enrique Marsenaro", `${PREFIX}_broker_a@example.com`, "555-0101", "hash"],
  );
  const { rows: [brokerAcctB] } = await pool.query<{ id: number; email: string }>(
    `INSERT INTO broker_portal_users(broker_id, company_name, contact_name, email, phone, password_hash)
     VALUES($1, $2, $3, $4, $5, $6) RETURNING id, email`,
    [brokerB.id, brokerB.name, "Other Broker", `${PREFIX}_broker_b@example.com`, "555-0102", "hash"],
  );

  const [portalUser] = await db.insert(carrierPortalUsers).values({
    carrierId: carrier.id,
    email: `${PREFIX}_carrier@example.com`,
    passwordHash: "hash",
    companyName: carrier.name,
    status: "active",
  }).returning();

  try {
    // 1. Carrier submits an hourly dump truck ticket (21.75 hrs * $200 = $4,350.00) with supporting doc
    const initialCalc = calculatePortalBilling({
      billingMethod: "hourly",
      hoursWorked: "21.75",
      hourlyRate: "200.00",
    });
    const initialSnap = {
      invoiceNumber: `INV-${PREFIX}`,
      loadNumber: `TKT-${PREFIX}`,
      invoiceDate: "2026-12-07",
      billingMethod: initialCalc.billingMethod,
      hoursWorked: initialCalc.hoursWorked,
      hourlyRate: initialCalc.hourlyRate,
      quantity: initialCalc.quantity,
      unitRate: initialCalc.unitRate,
      grossAmount: initialCalc.grossAmount,
      brokerFeePercent: initialCalc.brokerFeePercent,
      brokerFeeFixed: initialCalc.brokerFeeFixed,
      brokerFeeAmount: initialCalc.brokerFeeAmount,
      fuelSurchargePercent: initialCalc.fuelSurchargePercent,
      fuelSurchargeFixed: initialCalc.fuelSurchargeFixed,
      fuelSurchargeAmount: initialCalc.fuelSurchargeAmount,
      netAmount: initialCalc.netAmount,
      amount: initialCalc.netAmount,
      driverName: "Luis Mendez",
      paymentType: "ACH",
    };

    const [sub] = await db.insert(carrierSubmissions).values({
      portalUserId: portalUser.id,
      carrierId: carrier.id,
      brokerId: brokerA.id,
      brokerName: brokerA.name,
      invoiceNumber: `INV-${PREFIX}`,
      loadNumber: `TKT-${PREFIX}`,
      invoiceDate: "2026-12-07",
      loadType: "dump_truck_ticket",
      driverName: "Luis Mendez",
      amount: initialCalc.netAmount,
      billingMethod: initialCalc.billingMethod,
      hoursWorked: initialCalc.hoursWorked,
      hourlyRate: initialCalc.hourlyRate,
      grossAmount: initialCalc.grossAmount,
      brokerFeePercent: initialCalc.brokerFeePercent,
      brokerFeeFixed: initialCalc.brokerFeeFixed,
      brokerFeeAmount: initialCalc.brokerFeeAmount,
      fuelSurchargePercent: initialCalc.fuelSurchargePercent,
      fuelSurchargeFixed: initialCalc.fuelSurchargeFixed,
      fuelSurchargeAmount: initialCalc.fuelSurchargeAmount,
      netAmount: initialCalc.netAmount,
      originalSnapshotJson: initialSnap,
      revisionNumber: 1,
      brokerApprovalRequired: true,
      brokerApprovalStatus: "pending",
      status: "submitted",
    }).returning();
    createdSubIds.push(sub.id);

    await db.insert(carrierSubmissionDocs).values({
      submissionId: sub.id,
      documentType: "bol",
      filename: "ticket.pdf",
      originalName: "truck_ticket_77032.pdf",
      mimeType: "application/pdf",
      size: 2048,
      s3Key: `portal/test/${PREFIX}/ticket.pdf`,
    });
    await recordInitialSubmissionRevision(sub, carrier.name);

    const brokerActorA = {
      id: brokerAcctA.id,
      brokerId: brokerA.id,
      name: "Enrique Marsenaro",
      companyName: brokerA.name,
      email: brokerAcctA.email,
    };
    const brokerActorB = {
      id: brokerAcctB.id,
      brokerId: brokerB.id,
      name: "Other Broker",
      companyName: brokerB.name,
      email: brokerAcctB.email,
    };
    const carrierActor = {
      portalUserId: portalUser.id,
      carrierId: carrier.id,
      companyName: carrier.name,
      email: portalUser.email,
    };

    // 2. Cross-company isolation: Unrelated Broker B CANNOT view or modify Broker A's ticket
    const brokerBList = await listBrokerTicketSubmissions(brokerActorB, { status: "all", page: 1 });
    assert.equal(brokerBList.items.some(i => i.id === sub.id), false, "Unrelated broker must never see ticket");
    await assert.rejects(
      () => getBrokerTicketSubmissionDetail(brokerActorB, sub.id),
      (e: any) => e instanceof PortalWorkflowError && e.status === 404,
    );

    // 3. Authorized Broker A sees the ticket in pending queue & opens it
    const brokerAList = await listBrokerTicketSubmissions(brokerActorA, { status: "pending", page: 1 });
    assert.ok(brokerAList.items.some(i => i.id === sub.id));
    const detailA = await getBrokerTicketSubmissionDetail(brokerActorA, sub.id);
    assert.equal(detailA.grossAmount, "4350.00");

    // 4. Material financial edit without reason is rejected
    await assert.rejects(
      () => reviewBrokerTicketSubmission(brokerActorA, sub.id, {
        expectedRevisionNumber: 1,
        action: "approve",
        hoursWorked: "20.50",
        hourlyRate: "200.00",
        reason: "",
      }),
      (e: any) => e instanceof PortalWorkflowError && e.status === 400,
    );

    // 5. Broker A corrects hours (21.75 -> 20.50) + adds 3% broker fee + note + approves
    //    20.50 * $200 = $4,100.00 gross; 3% fee = $123.00 -> Net = $3,977.00
    const approvedByBroker = await reviewBrokerTicketSubmission(brokerActorA, sub.id, {
      expectedRevisionNumber: 1,
      action: "approve",
      hoursWorked: "20.50",
      hourlyRate: "200.00",
      brokerFeePercent: "3",
      reason: "Adjusted 1.25h lunch break per signed scale ticket and applied 3% broker fee",
    });
    assert.equal(approvedByBroker.revisionNumber, 2);
    assert.equal(approvedByBroker.grossAmount, "4100.00");
    assert.equal(approvedByBroker.brokerFeeAmount, "123.00");
    assert.equal(approvedByBroker.netAmount, "3977.00");
    assert.equal(approvedByBroker.brokerApprovalStatus, "approved");
    assert.ok(approvedByBroker.diffs.some(d => d.field === "hoursWorked" && d.originalValue === "21.75" && d.revisedValue === "20.50"));

    // 6. Optimistic concurrency check: stale revisionNumber (1) is rejected with 409
    await assert.rejects(
      () => updateCarrierSubmissionWorkflow(carrierActor, sub.id, {
        expectedRevisionNumber: 1,
        action: "resubmit",
        hoursWorked: "20.50",
        hourlyRate: "200.00",
      }),
      (e: any) => e instanceof PortalWorkflowError && e.status === 409,
    );

    // 7. Carrier material edit invalidates prior broker approval and updates existing submission (no duplicate!)
    const carrierRevised = await updateCarrierSubmissionWorkflow(carrierActor, sub.id, {
      expectedRevisionNumber: 2,
      action: "resubmit",
      hoursWorked: "21.00",
      hourlyRate: "200.00",
      brokerFeePercent: "3",
      correctionReason: "Included 0.50h standby time confirmed by site foreman",
    });
    assert.equal(carrierRevised.revisionNumber, 3);
    assert.equal(carrierRevised.grossAmount, "4200.00");
    assert.equal(carrierRevised.netAmount, "4074.00");
    assert.equal(carrierRevised.brokerApprovalStatus, "pending", "Material carrier edit must invalidate prior broker approval");

    // 8. Broker re-approves Rev 3 -> Rev 4
    const reApproved = await reviewBrokerTicketSubmission(brokerActorA, sub.id, {
      expectedRevisionNumber: 3,
      action: "approve",
      hoursWorked: "21.00",
      hourlyRate: "200.00",
      brokerFeePercent: "3",
      reason: "Standby time verified",
    });
    assert.equal(reApproved.revisionNumber, 4);
    assert.equal(reApproved.brokerApprovalStatus, "approved");

    // 9. Staff requests corrections then funds & locks the submission
    await staffRequestSubmissionCorrections(staff, sub.id, "Please confirm ticket date");
    const revisionsBeforeFund = await getStaffSubmissionRevisions(sub.id);
    assert.ok(revisionsBeforeFund.length >= 5);

    const locked = await lockSubmissionOnFunding(sub.id, staff.id, "Portal Agent", null);
    assert.ok(locked && locked.lockedAt);
    assert.equal(locked!.status, "funded");

    // 10. Funded invoice protection: neither carrier nor broker can directly edit a funded record (423 Locked)
    await assert.rejects(
      () => updateCarrierSubmissionWorkflow(carrierActor, sub.id, {
        expectedRevisionNumber: locked!.revisionNumber,
        action: "resubmit",
        hoursWorked: "22.00",
        hourlyRate: "200.00",
        correctionReason: "Trying to change funded ticket",
      }),
      (e: any) => e instanceof PortalWorkflowError && e.status === 423,
    );
    await assert.rejects(
      () => reviewBrokerTicketSubmission(brokerActorA, sub.id, {
        expectedRevisionNumber: locked!.revisionNumber,
        action: "save",
        hoursWorked: "19.00",
        hourlyRate: "200.00",
        reason: "Trying to change funded ticket",
      }),
      (e: any) => e instanceof PortalWorkflowError && e.status === 423,
    );

    // 11. Post-funding adjustment request succeeds WITHOUT modifying funded amounts
    const adj = await requestPostFundingAdjustment(
      { role: "carrier", actorId: String(portalUser.id), actorName: carrier.name, companyName: carrier.name, carrierId: carrier.id },
      sub.id,
      "Requesting post-funding review for additional detention hours",
    );
    assert.equal(adj.success, true);
    const finalCarrierView = await getCarrierSubmissionWorkflowDetail(carrierActor, sub.id);
    assert.equal(finalCarrierView.isLocked, true);
    assert.equal(finalCarrierView.netAmount, "4074.00", "Funded amount must never be overwritten");
    assert.ok(finalCarrierView.revisions.some(r => r.action === "correction_request_post_funding"));
  } finally {
    if (createdSubIds.length) {
      await db.delete(submissionRevisions).where(inArray(submissionRevisions.submissionId, createdSubIds));
      await db.delete(carrierSubmissionDocs).where(inArray(carrierSubmissionDocs.submissionId, createdSubIds));
      await db.delete(carrierSubmissions).where(inArray(carrierSubmissions.id, createdSubIds));
    }
    await db.delete(carrierPortalUsers).where(eq(carrierPortalUsers.id, portalUser.id));
    await pool.query(`DELETE FROM broker_portal_users WHERE id = ANY($1::int[])`, [[brokerAcctA.id, brokerAcctB.id]]);
    await db.delete(brokers).where(inArray(brokers.id, [brokerA.id, brokerB.id]));
    await db.delete(clients).where(eq(clients.id, carrier.id));
    await pool.query(`DELETE FROM notifications WHERE user_id = $1`, [staff.id]);
    await db.delete(users).where(eq(users.id, staff.id));
  }
});
