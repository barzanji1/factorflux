export type PortalRole = "carrier" | "broker";

export function isWorkspacePath(role: PortalRole, path: string) {
  const root = role === "carrier" ? "/portal" : "/broker";
  return path === root || path.startsWith(`${root}/`);
}

// These are presentation hints only. Server sessions choose the workspace.
export function registrationDestination(path: string) {
  if (path === "/portal/register") return "/register?role=carrier";
  if (path === "/broker/register") return "/register?role=broker";
  return null;
}
