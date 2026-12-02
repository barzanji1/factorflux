/** Notification failures are handled by the bell; they do not revoke page access. */
export function isPageAccessDenial(url: string, origin: string): boolean {
  try {
    const endpoint = new URL(url, origin);
    if (endpoint.origin !== origin) return false;
    return !/^\/api\/(?:internal\/)?notifications(?:\/|$)/.test(endpoint.pathname);
  } catch {
    return false;
  }
}
