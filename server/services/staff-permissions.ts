import { ALL_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS } from "@shared/schema";

/** Shared login/refresh semantics: explicit rows replace role defaults. */
export async function resolveStaffPermissions(
  user: { id: string; role?: string },
  load: (id: string) => Promise<string[]>,
): Promise<string[]> {
  if (user.role === "admin") return [...ALL_PERMISSIONS];
  const explicit = await load(user.id);
  if (!explicit.length && user.role) {
    return [...(ROLE_DEFAULT_PERMISSIONS[user.role] ?? ROLE_DEFAULT_PERMISSIONS.employee)];
  }
  return explicit.filter(permission => permission !== "__none__");
}
