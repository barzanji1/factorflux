import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { accessApplicationInput } from "../../../shared/access-applications";
import { preferredLoadType, rememberCarrierEntry, WELCOME_ENTRIES } from "../lib/carrier-entry";

const base = { companyName: "Fictional Co", contactName: "Fictional Person", email: "A@Example.invalid", phone: "555-010-2000",
  address: "1 Test Road", city: "Denver", state: "co", zipCode: "80202", mcNumber: "MC-123456", dotNumber: "" };

test("carrier and broker applications validate separately and normalize identity fields", () => {
  const carrier = accessApplicationInput.parse({ ...base, role: "carrier", fleetSize: "2" });
  assert.equal(carrier.email, "a@example.invalid");
  assert.equal(carrier.mcNumber, "123456");
  assert.equal(carrier.role === "carrier" && carrier.requestedLoadType, "otr_load");
  const form = readFileSync("client/src/apply/Entry.tsx", "utf8");
  assert.match(form, /requestedLoadType: dump \? "dump_truck_ticket" : "otr_load"/);
  assert.equal(accessApplicationInput.safeParse({ ...base, role: "broker", fleetSize: 2 }).success, false);
  assert.equal(accessApplicationInput.safeParse({ ...base, role: "carrier", fleetSize: 2, password: "x" }).success, false);
});

test("the welcome screen offers sign-in and apply for all three, plus staff sign-in", () => {
  assert.deepEqual(WELCOME_ENTRIES.map(entry => [entry.title, entry.signIn, entry.signInPath, entry.applyPath]), [
    ["Carriers", "Carrier Sign In", "/login?portal=1", "/apply/carrier"],
    ["Dump Carriers", "Dump Carrier Sign In", "/login?portal=1&carrier=dump", "/apply/carrier?type=dump"],
    ["Brokers", "Broker Sign In", "/login?portal=1", "/apply/broker"],
  ]);
  const source = readFileSync("client/src/apply/Entry.tsx", "utf8");
  for (const text of ["WELCOME_ENTRIES.map", "Apply for Access", "TPF staff sign in", "FactorFluxLogo"]) assert.ok(source.includes(text), text);
});

test("the dump entry only sets a default among load types the server already permits", () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, { sessionStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  } });
  try {
    rememberCarrierEntry("?portal=1&carrier=dump");
    assert.equal(preferredLoadType(["otr_load", "dump_truck_ticket"]), "dump_truck_ticket");
    assert.equal(preferredLoadType(["otr_load"]), "", "an OTR carrier never gains dump loads");
    assert.equal(preferredLoadType([]), "");
    rememberCarrierEntry("?portal=1");
    assert.equal(preferredLoadType(["otr_load", "dump_truck_ticket"]), "", "the standard entry clears the preference");
    rememberCarrierEntry("?portal=1&carrier=otr");
    assert.equal(preferredLoadType(["dump_truck_ticket"]), "");
  } finally { delete (globalThis as { sessionStorage?: unknown }).sessionStorage; }
});
