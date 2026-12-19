import assert from "node:assert/strict";
import test from "node:test";
import { completeClientSignOut, unregisterNativePush } from "./client-native";

function fixture(failure?: "request" | "firebase" | "preferences" | "logout") {
  const events: string[] = [];
  let authenticated = true, serverActive = true, savedToken: string | null = "fictional-device-token";
  const dependencies = {
    native: true,
    preferences: {
      get: async () => ({ value: savedToken }),
      remove: async () => { events.push("preferences"); if (failure === "preferences") throw Error("Mock preferences failure"); savedToken = null; },
    },
    messaging: { deleteToken: async () => { events.push("firebase"); if (failure === "firebase") throw Error("Mock Firebase failure"); } },
  };
  const unregisterDevice = () => unregisterNativePush(async <T>(path: string, init?: RequestInit) => {
    assert(authenticated, "Device DELETE must run before session revocation");
    assert.equal(path, "/push-token"); assert.equal(init?.method, "DELETE");
    assert.deepEqual(JSON.parse(String(init?.body)), { token: "fictional-device-token" });
    events.push("server-device-delete");
    if (failure === "request") throw Error("Mock device API failure");
    serverActive = false;
    return {} as T;
  }, dependencies);
  const run = () => completeClientSignOut({
    unregisterDevice,
    revokeSession: async () => { events.push("session-revoke"); if (failure === "logout") throw Error("Mock session failure"); authenticated = false; },
    clearLocal: async () => { events.push("local-session-clear"); },
    navigate: () => { events.push("navigate-login"); },
  });
  return { run, events, state: () => ({ authenticated, serverActive, savedToken }) };
}
test("native sign-out deactivates the device and cleans Firebase/Preferences before revoking the cookie", async () => {
  const data = fixture();
  await data.run();
  assert.deepEqual(data.events, ["server-device-delete", "firebase", "preferences", "session-revoke", "local-session-clear", "navigate-login"]);
  assert.deepEqual(data.state(), { authenticated: false, serverActive: false, savedToken: null });
});
for (const failure of ["request", "firebase", "preferences", "logout"] as const) {
  test(`native ${failure} failure remains visible and does not falsely finish sign-out`, async () => {
    const data = fixture(failure);
    await assert.rejects(data.run(), /Mock/);
    assert.equal(data.events.includes("navigate-login"), false);
    assert.equal(data.events.includes("local-session-clear"), false);
    assert.equal(data.state().authenticated, true);
    if (failure !== "request") assert.equal(data.state().serverActive, false);
  });
}

test('customer sign-out protects cleanup from expiry redirects and replaces history with the main building login', async t => {
  const { clearRevokedPortal, finishPortalSignOut, isLeavingPortal } = await import('./customer-sign-out');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const destinations: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { replace: (url: string) => destinations.push(url) } } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); });
  await assert.rejects(clearRevokedPortal(async () => { throw new Error('cleanup failed'); }));
  assert.equal(isLeavingPortal(), false);
  await completeClientSignOut({
    unregisterDevice: async () => {}, revokeSession: async () => {},
    clearLocal: () => clearRevokedPortal(async () => {
      assert.equal(isLeavingPortal(), true);
      assert.deepEqual(destinations, []);
    }), navigate: finishPortalSignOut,
  });
  assert.deepEqual(destinations, ['https://factorflux.io/']);
});
