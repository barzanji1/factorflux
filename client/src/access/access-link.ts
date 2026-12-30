// Bearer links are memory-only and removed before telemetry starts.
let pendingToken = "";
export function captureAccessLink() {
  if (!["/activate", "/reset-password", "/staff-invite"].includes(location.pathname)) return;
  const url = new URL(location.href);
  pendingToken = new URLSearchParams(url.hash.slice(1)).get("token") || url.searchParams.get("token") || "";
  url.searchParams.delete("token");
  history.replaceState(history.state, "", `${url.pathname}${url.search}`);
}
export function consumeAccessToken() {
  const token = pendingToken;
  pendingToken = "";
  return token;
}
