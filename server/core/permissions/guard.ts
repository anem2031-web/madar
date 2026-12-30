import type { SessionUser } from '../../modules/auth/store.ts';
import { isPermissionCode, permissionCodes } from '../../../shared/permissions/catalog.ts';
import { isOwner } from './owner.ts';

export function effectivePermissions(user: SessionUser) {
  if (isOwner(user.id) && user.accountStatus === 'active' && !user.mustChangePassword) return [...permissionCodes].sort();
  const result = new Set(user.rolePermissions.filter(isPermissionCode));
  for (const override of user.overrides) {
    if (!isPermissionCode(override.permissionCode)) continue;
    if (override.effect === 'grant') result.add(override.permissionCode);
    else result.delete(override.permissionCode);
  }
  return [...result].sort();
}

export function hasPermission(user: SessionUser, permission: string) {
  return isPermissionCode(permission) && effectivePermissions(user).includes(permission);
}
