// This document is about to leave. Session-expiry listeners must not replace
// the explicit sign-out destination as the authenticated cache is dismantled.
let leaving = false;
export function isLeavingPortal() { return leaving; }
export async function clearRevokedPortal(clearLocal: () => Promise<void>) {
  leaving = true;
  try {
    await clearLocal();
  } catch (error) {
    leaving = false;
    throw error;
  }
}
export function finishPortalSignOut() {
  window.location.replace('https://factorflux.io/');
}
