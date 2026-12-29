// The one public address for account links (invitation, password reset, email
// verification, staff sign-in). It comes only from PUBLIC_APP_URL, never from a
// request host or workspace variables: accounts can be created from Preview.
const WORKSPACE_HOST = /(^|\.)(localhost|replit\.dev|repl\.co)$|^\[|^\d+(\.\d+){3}$/i;

/** The link for `path`, or null when the address is missing or unusable: then send no link. */
export function publicAppUrl(path: string, configured = process.env.PUBLIC_APP_URL): string | null {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("Application links must use an absolute local path.");
  }
  try {
    const base = new URL(configured?.trim() ?? "");
    if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/"
      || base.search || base.hash || WORKSPACE_HOST.test(base.hostname)) throw new Error("unusable");
    return new URL(path, base.origin).href;
  } catch {
    console.warn("[publicAppUrl] PUBLIC_APP_URL is missing or invalid; no account link was created.");
    return null;
  }
}
