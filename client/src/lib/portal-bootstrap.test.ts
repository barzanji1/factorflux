import test from "node:test";
import assert from "node:assert/strict";
import { bootstrap, takeEntry, verifiedDeviceBinding } from "./portal-bootstrap";

test("bootstrap is single-use and rejects account changes both during and after the read", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let epoch = "first";
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => epoch } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  let switchDuring = false;
  t.mock.method(globalThis, "fetch", async () => {
    if (switchDuring) epoch = "third";
    return Response.json({
      profile: { id: 1, carrierId: 2 },
      dashboard: {},
      submissions: {},
      registrationKey: "synthetic",
    });
  });
  assert.equal(await bootstrap("carrier"), true);
  assert.equal(takeEntry("carrier")?.profile.id, 1);
  assert.equal(takeEntry("carrier"), undefined);
  assert.equal(verifiedDeviceBinding()?.principal, "carrier:1");
  assert.equal(await bootstrap("carrier"), true);
  epoch = "second";
  assert.equal(takeEntry("carrier"), undefined);
  assert.equal(verifiedDeviceBinding(), undefined);
  switchDuring = true;
  assert.equal(await bootstrap("carrier"), false);
  assert.equal(takeEntry("carrier"), undefined);
  assert.equal(await bootstrap("broker"), false);
});
