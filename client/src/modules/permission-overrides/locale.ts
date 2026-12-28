import ar from '../../../../shared/i18n/ar/permission-overrides.ts';
import en from '../../../../shared/i18n/en/permission-overrides.ts';
import type { PermissionCode } from '../../../../shared/permissions/catalog.ts';
import type { Language } from '../../i18n/locale.ts';

export type PermissionLabels = Record<keyof typeof ar, string>;
export const permissionMessages: Record<Language, PermissionLabels> = { ar, en };

export const permissionLabelKeys = {
  'users.link_employee': 'linkEmployee',
  'leave.requests.read':'readRequest',
  'leave.requests.submit':'submitRequest',
  'leave.requests.withdraw':'withdrawRequest',
  'leave.annual.approve':'approveRequest',
  'leave.annual.reject':'rejectRequest',
  'leave.annual.return':'returnRequest',
  'leave.requests.retroactive':'retroactiveRequest',
  'settlements.read':'readSettlement',
  'leave.balance.read':'balanceRead', 'leave.entitlement.update':'agreementEdit', 'leave.entitlement.configure':'consentConfigure',
  'leave.types.read': 'leaveTypesRead',
  'leave.types.create': 'leaveTypesCreate',
  'leave.types.update': 'leaveTypesUpdate',
  'leave.annual.read': 'annualRead',
  'leave.annual.prepare': 'annualPrepare',
  'leave.annual.activate': 'annualActivate',
  'leave.routing.manage': 'routingManage',
  'leave.holidays.manage': 'holidayManage',
  'leave.holidays.exception': 'holidayException',
  'employees.read': 'employeeRead',
  'employees.create': 'employeeCreate',
  'employees.update': 'employeeUpdate',
  'employees.change_status': 'employeeStatus',
  'employees.service.manage': 'employeeService', 'employees.rest.manage': 'employeeRest',
  'employees.opening.document': 'employeeOpening', 'employees.opening.correct': 'employeeCorrection',
  'organization.read': 'organizationRead',
  'users.manage': 'usersManage',
  'roles.manage': 'rolesManage',
  'permissions.manage_overrides': 'overridesManage',
  'settings.manage': 'settingsManage',
  'audit.read': 'auditRead',
} satisfies Record<PermissionCode, keyof PermissionLabels>;
