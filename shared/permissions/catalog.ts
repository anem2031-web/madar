export const permissionCodes = [
  'users.link_employee', 'leave.annual.read', 'leave.annual.prepare', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage', 'leave.holidays.exception',
  'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct',
  'organization.read', 'users.manage', 'roles.manage', 'permissions.manage_overrides',
  'settings.manage', 'audit.read',
] as const;

export type PermissionCode = typeof permissionCodes[number];

export const initialRolePermissions = {
  system_admin: [
    'users.link_employee', 'leave.annual.read', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage',
    'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct',
    'organization.read', 'users.manage', 'roles.manage', 'permissions.manage_overrides',
    'settings.manage', 'audit.read',
  ],
  hr: ['leave.annual.read', 'leave.annual.prepare', 'leave.holidays.exception', 'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct', 'organization.read'],
} as const satisfies Record<'system_admin' | 'hr', readonly PermissionCode[]>;

export function isPermissionCode(value: string): value is PermissionCode {
  return (permissionCodes as readonly string[]).includes(value);
}
