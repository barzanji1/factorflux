import { pool } from "../db";
import { resolveStaffPermissions } from "./staff-permissions";
import type { AccessRole } from "./externalAccess";

/** Admins review both kinds; managers only the company types they manage. */
export async function reviewerRoles(user: { id: string; role: string }): Promise<AccessRole[]> {
  if (user.role === "admin") return ["carrier", "broker"];
  if (user.role !== "manager") return [];
  const permissions = await resolveStaffPermissions(user, async id => {
    const rows = (await pool.query("SELECT permission,granted FROM user_permissions WHERE user_id=$1", [id])).rows;
    const granted = rows.filter(row => row.granted).map(row => row.permission);
    return rows.length && !granted.length ? ["__none__"] : granted;
  });
  return (["carrier", "broker"] as const).filter(role => permissions.includes(`${role}s`));
}
