import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS } from "@shared/schema";
import { resolveStaffPermissions } from "./staff-permissions";

test("administrator snapshots require no redundant permission query", async () => {
  const result = await resolveStaffPermissions({ id: "fixture", role: "admin" }, async () => { throw Error("must not query"); });
  assert.deepEqual(result, [...ALL_PERMISSIONS]);
});
test("default-only staff retain exactly their role defaults", async () => {
  for (const role of ["employee", "manager"]) {
    assert.deepEqual(await resolveStaffPermissions({ id: "fixture", role }, async () => []), ROLE_DEFAULT_PERMISSIONS[role]);
  }
});
test("explicit overrides replace rather than merge role defaults", async () => {
  assert.deepEqual(await resolveStaffPermissions({ id: "fixture", role: "manager" }, async () => ["invoices"]), ["invoices"]);
});
test("explicit deny-all remains empty and unknown roles retain existing fallback semantics", async () => {
  assert.deepEqual(await resolveStaffPermissions({ id: "fixture", role: "employee" }, async () => ["__none__"]), []);
  assert.deepEqual(await resolveStaffPermissions({ id: "fixture", role: "legacy" }, async () => []), ROLE_DEFAULT_PERMISSIONS.employee);
});
test("permission storage errors fail closed", async () => {
  await assert.rejects(resolveStaffPermissions({ id: "fixture", role: "employee" }, async () => { throw Error("unavailable"); }), /unavailable/);
});
