import assert from "node:assert/strict";
import test from "node:test";
import {
  formatAccessRole,
  formatBillingMethod,
  formatDocumentType,
  formatLoadType,
  formatPaymentMethod,
} from "./portal-labels";

test("formats exposed carrier and broker enums into human-readable labels", () => {
  assert.equal(formatLoadType("otr_load"), "OTR Load");
  assert.equal(formatLoadType("dump_truck_ticket"), "Dump Truck Ticket");
  assert.equal(formatLoadType("hotshot"), "Hotshot");
  assert.equal(formatLoadType("custom_freight_type"), "Custom Freight Type");
  assert.equal(formatLoadType(null), "—");

  assert.equal(formatDocumentType("rate_confirmation"), "Rate Confirmation");
  assert.equal(formatDocumentType("bol"), "Bill of Lading (BOL)");
  assert.equal(formatDocumentType("bill_of_lading"), "Bill of Lading (BOL)");
  assert.equal(formatDocumentType("proof_of_delivery"), "Proof of Delivery (POD)");
  assert.equal(formatDocumentType("lumper_receipt"), "Lumper Receipt");

  assert.equal(formatPaymentMethod("ACH"), "ACH");
  assert.equal(formatPaymentMethod("wire"), "Wire Transfer");

  assert.equal(formatBillingMethod("flat_rate"), "Flat Rate");
  assert.equal(formatBillingMethod("per_ton"), "Per Ton");
  assert.equal(formatBillingMethod("hourly"), "Hourly");

  assert.equal(formatAccessRole("carrier"), "Carrier Representative");
  assert.equal(formatAccessRole("broker"), "Broker Representative");
});
