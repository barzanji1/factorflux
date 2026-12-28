const epochKey = 'ff-identity-epoch';
const identityKeys = ['ff-client-session', 'ff-client-portal', 'ff-access-role', 'isAuthenticated', 'user'];

/** No credentials or customer identifiers are sent to sibling tabs. */
export async function resetBrowserIdentity() {
  for (const key of identityKeys) localStorage.removeItem(key);
  localStorage.setItem(epochKey, crypto.randomUUID());
  if ((window as any).Capacitor?.isNativePlatform?.()) {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.remove({key:'ff-client-session'});
  }
}

// Old installations can still have a legacy, non-session-bound device token.
// Deactivate it while the previous carrier session can authorize the request.
export async function prepareNativeSwitch() {
  if (!(window as any).Capacitor?.isNativePlatform?.()) return;
  const { Preferences } = await import('@capacitor/preferences');
  if (!(await Preferences.get({key:'ff-client-push-token'})).value) return;
  const previous = await fetch('/api/auth/session', {credentials:'include',cache:'no-store'});
  // An expired installation must still be able to reauthenticate to clean up.
  if (previous.status === 401) return;
  if (!previous.ok) throw new Error('Unable to check the previous device registration.');
  if ((await previous.json()).role !== 'carrier') return;
  const { unregisterNativePush } = await import('./client-native');
  await unregisterNativePush(async <T>(path:string, init?:RequestInit) => {
    const response = await fetch(`/api/client${path}`, {
      ...init, credentials:'include', headers:{'Content-Type':'application/json'},
    });
    if (!response.ok) throw new Error('Device sign-out failed. Sign out of the previous account before switching.');
    return response.json() as Promise<T>;
  });
}

export function installIdentityBoundary() {
  const protectedPage = () => !/^\/(?:login|activate|register|reset-password|forgot-password|privacy|sms-consent|sms-terms|support)\/?$/.test(location.pathname);
  function conceal() { document.documentElement.style.visibility = 'hidden'; }
  window.addEventListener('storage', event => {
    if (!protectedPage()) return;
    if (event.key === 'ff-portal-lock' && /^\/(portal|broker)(\/|$)/.test(location.pathname)) {
      conceal();
      // Stop active polling immediately. A sibling's lock signal never
      // authenticates or asserts server-side revocation.
      location.replace('/login?portal=1');
      return;
    }
    if (event.key !== epochKey) return;
    conceal();
    location.replace('/login');
  });
  // Freeze a blank document, not customer data. Rebuild all query clients and
  // verify cookies from scratch instead of accepting the in-memory session.
  window.addEventListener('pagehide', event => {
    if (event.persisted && protectedPage()) conceal();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && protectedPage()) {
      conceal();
      location.reload();
    }
  });
}
