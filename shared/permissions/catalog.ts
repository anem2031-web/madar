import {permits} from '../annual-leave/operations.ts';
export const leaveTypePermissions = ['leave.types.read', 'leave.types.create', 'leave.types.update'] as const;

export const balancePermissions=['leave.balance.read','leave.entitlement.update'] as const;
import {rights} from '../annual-leave/workflow.ts';
export const configurationPermissions=[
  'users.link_employee', 'leave.annual.read', 'leave.annual.prepare', 'leave.annual.activate', 'leave.routing.manage', 'leave.holidays.manage', 'leave.holidays.exception',
] as const;
import {fileRights} from '../annual-leave/files.ts';
export const permissionCodes = [
  'personnel.birthdays',
  'personnel.bulk.read',
  'personnel.bulk.create',
  'personnel.join.read',
  'personnel.join.create',
  'personnel.join.decide',
  'personnel.exit.read',
  'personnel.exit.create',
  'personnel.exit.decide',
  'personnel.confirm.read',
  'personnel.confirm.create',
  'personnel.confirm.decide',
  'personnel.suspend.read',
  'personnel.suspend.create',
  'personnel.suspend.decide',
  'personnel.successor.read',
  'personnel.successor.create',
  'personnel.successor.decide',
  'personnel.insurance.read',
  'personnel.insurance.create',
  'personnel.insurance.decide',
  'personnel.residence.read',
  'personnel.residence.create',
  'personnel.residence.decide',
  'personnel.form.read',
  'personnel.form.create',
  'personnel.form.decide',
  'personnel.request.read',
  'personnel.request.create',
  'personnel.request.decide',
  'personnel.discipline.read',
  'personnel.discipline.create',
  'personnel.discipline.decide',
  'personnel.vacancy.read',
  'personnel.vacancy.create',
  'personnel.vacancy.decide',
  'workspace.read','workspace.publish',
  'payroll.read','payroll.prepare','payroll.configure',
  'payroll.submit','payroll.review','payroll.return','payroll.approve','payroll.withdraw','payroll.prove','payroll.reverse','payroll.reconcile','payroll.slips.read','payroll.slips.print','payroll.slips.download',
  ...Object.values(permits),...Object.values(fileRights),
  // Submission and resubmission share one permission in the override form.
  ...new Set(Object.values(rights)),
  ...balancePermissions,'leave.entitlement.configure',...leaveTypePermissions,
  ...configurationPermissions,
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
  hr: [rights.list,rights.submit,rights.withdraw,rights.settlement,...balancePermissions,...leaveTypePermissions, 'leave.annual.read', 'leave.annual.prepare', 'leave.holidays.exception', 'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'employees.service.manage', 'employees.rest.manage', 'employees.opening.document', 'employees.opening.correct', 'organization.read'],
} as const satisfies Record<'system_admin' | 'hr', readonly PermissionCode[]>;

export function isPermissionCode(value: string): value is PermissionCode {
  return (permissionCodes as readonly string[]).includes(value);
}
