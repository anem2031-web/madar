export const leaveTypePermissions = ['leave.types.read', 'leave.types.create', 'leave.types.update'] as const;

export const balancePermissions=['leave.balance.read','leave.entitlement.update'] as const;
export const permissionCodes = [
  ...balancePermissions,'leave.entitlement.configure',...leaveTypePermissions,
  'users.link_employee', 'leave.annual.read', 'leave.annual.prepare', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage', 'leave.holidays.exception',
  'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct',
  'organization.read', 'users.manage', 'roles.manage', 'permissions.manage_overrides',
  'settings.manage', 'audit.read',
] as const;

export type PermissionCode = typeof permissionCodes[number];

export const initialRolePermissions = {
  system_admin: [
    ...balancePermissions,'leave.entitlement.configure',...leaveTypePermissions,
    'users.link_employee', 'leave.annual.read', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage',
    'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct',
    'organization.read', 'users.manage', 'roles.manage', 'permissions.manage_overrides',
    'settings.manage', 'audit.read',
  ],
  hr: [...balancePermissions,...leaveTypePermissions, 'leave.annual.read', 'leave.annual.prepare', 'leave.holidays.exception', 'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct', 'organization.read'],
} as const satisfies Record<'system_admin' | 'hr', readonly PermissionCode[]>;

export function isPermissionCode(value: string): value is PermissionCode {
  return (permissionCodes as readonly string[]).includes(value);
}
