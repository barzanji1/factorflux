import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { accessApplicationInput } from "../../../shared/access-applications";

const base = { companyName: "Fictional Co", contactName: "Fictional Person", email: "A@Example.invalid", phone: "555-010-2000",
  address: "1 Test Road", city: "Denver", state: "co", zipCode: "80202", mcNumber: "MC-123456", dotNumber: "" };

test("carrier and broker applications validate separately and normalize identity fields", () => {
  const carrier = accessApplicationInput.parse({ ...base, role: "carrier", fleetSize: "2" });
  assert.equal(carrier.email, "a@example.invalid");
  assert.equal(carrier.mcNumber, "123456");
  assert.equal(accessApplicationInput.safeParse({ ...base, role: "broker", fleetSize: 2 }).success, false);
  assert.equal(accessApplicationInput.safeParse({ ...base, role: "carrier", fleetSize: 2, password: "x" }).success, false);
});

test("the welcome screen offers sign-in and apply for both, plus staff sign-in", () => {
  const source = readFileSync("client/src/apply/Entry.tsx", "utf8");
  for (const text of ["Carrier\" : \"Broker\"} Sign In", "Apply for Access", "TPF staff sign in", "FactorFluxLogo"]) assert.ok(source.includes(text), text);
});
