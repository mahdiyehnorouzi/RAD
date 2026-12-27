import {
  ADMIN_ROLE_PERMISSIONS,
  type AdminPermission,
  type AdminRole,
} from "@rad/types";

export type { AdminPermission, AdminRole };
export const adminPermissions = ADMIN_ROLE_PERMISSIONS;

export function canAdmin(
  role: string | undefined,
  permission: AdminPermission,
) {
  if (!role || !Object.prototype.hasOwnProperty.call(adminPermissions, role))
    return false;
  return adminPermissions[role as AdminRole].includes(permission);
}
