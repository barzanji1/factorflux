import assert from "node:assert/strict";
import test from "node:test";
import {
  extractSnapshot,
  sanitizeSnapshotForBroker,
  isSubmissionLocked,
} from "../services/portalWorkflow";
import { diffSubmissionSnapshots } from "../../shared/portal-billing";

test("sanitizeSnapshotForBroker strips carrier paymentType while preserving invoice review fields", () => {
  const full = extractSnapshot({
    invoiceNumber: "INV-TENANT-100",
    loadNumber: "LOAD-100",
    invoiceDate: "2026-12-07",
    billingMethod: "hourly",
    hoursWorked: "10.00",
    hourlyRate: "125.00",
    grossAmount: "1250.00",
    brokerFeePercent: "5.00",
    brokerFeeFixed: "0.00",
    brokerFeeAmount: "62.50",
    fuelSurchargePercent: "0.00",
    fuelSurchargeFixed: "25.00",
    fuelSurchargeAmount: "25.00",
    netAmount: "1212.50",
    amount: "1212.50",
    driverName: "Driver One",
    paymentType: "wire",
  });

  const brokerSafe = sanitizeSnapshotForBroker(full) as Record<string, unknown>;
  assert.equal("paymentType" in brokerSafe, false, "paymentType must never be exposed to brokers");
  assert.equal(brokerSafe.invoiceNumber, "INV-TENANT-100");
  assert.equal(brokerSafe.netAmount, "1212.50");
  assert.equal(brokerSafe.driverName, "Driver One");
});

test("diffSubmissionSnapshots on broker-sanitized snapshots never leaks carrier paymentType changes", () => {
  const orig = sanitizeSnapshotForBroker(
    extractSnapshot({
      invoiceNumber: "INV-TENANT-101",
      billingMethod: "flat_rate",
      grossAmount: "1500.00",
      netAmount: "1500.00",
      amount: "1500.00",
      paymentType: "ach",
    }),
  );
  const next = sanitizeSnapshotForBroker(
    extractSnapshot({
      invoiceNumber: "INV-TENANT-101",
      billingMethod: "flat_rate",
      grossAmount: "1500.00",
      netAmount: "1500.00",
      amount: "1500.00",
      paymentType: "wire",
    }),
  );

  const diffs = diffSubmissionSnapshots(orig, next);
  assert.equal(diffs.length, 0, "paymentType-only change must not appear in broker diffs");
});

test("isSubmissionLocked treats funded status, fundingStatus=funded, and lockedAt as locked", () => {
  assert.equal(isSubmissionLocked({ status: "submitted", fundingStatus: "unfunded", lockedAt: null }), false);
  assert.equal(isSubmissionLocked({ status: "funded", fundingStatus: "unfunded", lockedAt: null }), true);
  assert.equal(isSubmissionLocked({ status: "approved", fundingStatus: "funded", lockedAt: null }), true);
  assert.equal(isSubmissionLocked({ status: "approved", fundingStatus: "unfunded", lockedAt: new Date() }), true);
});
