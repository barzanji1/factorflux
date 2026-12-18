import test from "node:test";
import assert from "node:assert/strict";
import { isWorkspacePath, registrationDestination } from "./portal-identity-routing";

test("workspace routing uses exact entity boundaries, never similarly named staff paths", () => {
  assert.equal(isWorkspacePath("carrier", "/portal"), true);
  assert.equal(isWorkspacePath("carrier", "/portal/profile"), true);
  assert.equal(isWorkspacePath("carrier", "/portal-submissions"), false);
  assert.equal(isWorkspacePath("carrier", "/broker/preferences"), false);
  assert.equal(isWorkspacePath("broker", "/broker"), true);
  assert.equal(isWorkspacePath("broker", "/broker/preferences"), true);
  assert.equal(isWorkspacePath("broker", "/brokers"), false);
  assert.equal(isWorkspacePath("broker", "/broker-activity"), false);
  assert.equal(isWorkspacePath("broker", "/portal/profile"), false);
});

test("registration aliases retain distinct presentation context without creating access", () => {
  assert.equal(registrationDestination("/portal/register"), "/register?role=carrier");
  assert.equal(registrationDestination("/broker/register"), "/register?role=broker");
  assert.equal(registrationDestination("/register"), null);
  assert.equal(registrationDestination("/portal/profile"), null);
});
