import ar from '../../../../shared/i18n/ar/audit.ts';
import en from '../../../../shared/i18n/en/audit.ts';
import type { Language } from '../../i18n/locale.ts';

export type AuditLabels = Record<keyof typeof ar, string>;
export const auditMessages: Record<Language, AuditLabels> = { ar, en };
const moduleKeys: Record<string, keyof AuditLabels> = {
  activity: 'activityModule',
  leave_config: 'moduleConfig',
  time_settings: 'moduleTimeSettings',
  leave_center: 'moduleLeaveCenter',
  auth: 'moduleAuth', users: 'moduleUsers', permissions: 'modulePermissions', organization: 'moduleOrganization', numbering: 'moduleNumbering', audit: 'moduleAudit', employees: 'moduleEmployees',
};
export const actionKeys: Record<string, keyof AuditLabels> = {
  'activity.open':'opened', 'activity.blocked':'blockedPage', 'activity.click':'clicked', 'activity.search':'searched',
  'activity.filter':'filtered', 'activity.ready':'ready', 'activity.error':'clientError', 'activity.slow':'slow',
  'leave_config.read': 'config_read',
  'leave_config.search': 'config_search',
  'leave_config.preview': 'config_preview',
  'leave_config.link': 'config_link',
  'leave_config.prepare': 'config_prepare',
  'leave_config.activate': 'config_activate',
  'leave_config.cancel': 'config_cancel',
  'leave_config.routing': 'config_routing',
  'leave_config.holiday': 'config_holiday',
  'leave_config.exception': 'config_exception',
  'leave_config.replay': 'config_replay',
  'users.link_employee': 'config_link',
  'time_settings.current': 'timeSettingsCurrent', 'time_settings.history': 'timeSettingsHistory', 'time_settings.detail': 'timeSettingsDetail',
  'time_settings.preview': 'timeSettingsPreview', 'time_settings.save': 'timeSettingsSave', 'time_settings.correct': 'timeSettingsCorrect',
  'time_settings.save.replay': 'timeSettingsReplay',
  'leave_center.list': 'leaveCenterList', 'leave_center.detail': 'leaveCenterDetail', 'leave_center.create': 'leaveCenterCreate', 'leave_center.update': 'leaveCenterUpdate',
  'leave_center.create.replay': 'leaveCenterCreateReplay', 'leave_center.update.replay': 'leaveCenterUpdateReplay',
  'employees.drafts.delete': 'employeesDraftsDelete', 'employees.drafts.delete.replay': 'employeesDraftsDeleteReplay',
  'auth.login': 'login', 'auth.password_change': 'passwordChange', 'auth.logout': 'logout', 'auth.csrf': 'csrfCheck', 'auth.permission': 'permissionCheck', 'auth.bootstrap_admin': 'bootstrapAdmin', 'auth.admin_recovery': 'adminRecovery',
  'users.list': 'usersList', 'users.roles': 'usersRoles', 'users.create': 'usersCreate', 'users.assign_role': 'usersAssignRole', 'users.disable': 'usersDisable', 'users.reset_password': 'usersResetPassword',
  'permissions.overrides.list': 'overridesList', 'permissions.overrides.detail': 'overridesDetail', 'permissions.overrides.save': 'overridesSave',
  'organization.branches.list': 'branchesList', 'organization.branches.create': 'branchesCreate', 'organization.branches.rename': 'branchesRename',
  'organization.departments.list': 'departmentsList', 'organization.departments.create': 'departmentsCreate', 'organization.departments.rename': 'departmentsRename',
  'organization.branches.create.replay': 'branchesCreateReplay', 'organization.branches.rename.replay': 'branchesRenameReplay',
  'organization.departments.create.replay': 'departmentsCreateReplay', 'organization.departments.rename.replay': 'departmentsRenameReplay',
  'numbering.series.list': 'numberingList', 'numbering.series.create': 'numberingCreate', 'numbering.series.update': 'numberingUpdate',
  'audit.list': 'auditList', 'audit.detail': 'auditDetail', 'audit.delivery': 'auditDelivery',
  'employees.drafts.complete': 'employeesDraftsComplete', 'employees.drafts.list': 'employeesDraftsList', 'employees.drafts.open': 'employeesDraftsOpen', 'employees.drafts.save': 'employeesDraftsSave', 'employees.drafts.save.replay': 'employeesDraftsReplay',
  'employees.leave.preview': 'leaveDataPreview', 'employees.leave.save': 'leaveDataSave', 'employees.leave.save.replay': 'leaveDataReplay',
  'employees.list': 'employeesList', 'employees.detail': 'employeesDetail', 'employees.create': 'employeesCreate', 'employees.update': 'employeesUpdate', 'employees.change_status': 'employeesChangeStatus',
  'employees.create.replay': 'employeesCreateReplay', 'employees.update.replay': 'employeesUpdateReplay', 'employees.change_status.replay': 'employeesChangeStatusReplay',
  'employees.update.no_change': 'employeesUpdateNoChange', 'employees.change_status.no_change': 'employeesChangeStatusNoChange',
};
const reasonKeys: Record<string, keyof AuditLabels> = {
  TIME_SETTINGS_INVALID_INPUT: 'reasonValidation', TIME_SETTINGS_UNSUPPORTED_DATE: 'reasonUnsupportedDate', TIME_SETTINGS_BASIS_REQUIRED: 'reasonBasisRequired',
  TIME_SETTINGS_CONFLICT: 'reasonConflict', TIME_SETTINGS_OPERATION_CONFLICT: 'reasonOperationConflict', TIME_SETTINGS_UNAVAILABLE: 'reasonUnavailable',
  LEAVE_CENTER_INVALID_INPUT: 'reasonValidation', LEAVE_CENTER_NOT_FOUND: 'reasonNotFound', LEAVE_CENTER_CONFLICT: 'reasonConflict',
  LEAVE_CENTER_OPERATION_CONFLICT: 'reasonOperationConflict', LEAVE_CENTER_UNAVAILABLE: 'reasonUnavailable',
  invalid_credentials: 'reasonCredentials', csrf_failed: 'reasonCsrf', rate_limited: 'reasonRate', authorized_local_recovery: 'reasonRecovery',
  AUTH_INVALID_CREDENTIALS: 'reasonCredentials', AUTH_REQUIRED: 'reasonSession', AUTH_FORBIDDEN: 'reasonPermission', AUTH_CSRF: 'reasonCsrf', AUTH_RATE_LIMITED: 'reasonRate',
  AUTH_INVALID_INPUT: 'reasonValidation', AUTH_PASSWORD_POLICY: 'reasonValidation', AUTH_PASSWORD_REUSED: 'reasonValidation', AUTH_UNAVAILABLE: 'reasonUnavailable',
  USERS_REAUTH_FAILED: 'reasonCredentials', USERS_DUPLICATE_USERNAME: 'reasonDuplicate', USERS_SELF_CHANGE: 'reasonSelf', USERS_NOT_FOUND: 'reasonNotFound', USERS_ROLE_NOT_FOUND: 'reasonNotFound', USERS_CONFLICT: 'reasonConflict', USERS_ALREADY_DISABLED: 'reasonConflict', USERS_INVALID_INPUT: 'reasonValidation', USERS_UNAVAILABLE: 'reasonUnavailable',
  OVERRIDES_REAUTH_FAILED: 'reasonCredentials', OVERRIDES_SELF_CHANGE: 'reasonSelf', OVERRIDES_CONFLICT: 'reasonConflict', OVERRIDES_NOT_FOUND: 'reasonNotFound', OVERRIDES_INVALID_INPUT: 'reasonValidation', OVERRIDES_UNAVAILABLE: 'reasonUnavailable',
  ORG_INVALID_INPUT: 'reasonValidation', ORG_BRANCH_NOT_FOUND: 'reasonNotFound', ORG_DEPARTMENT_NOT_FOUND: 'reasonNotFound', ORG_CONFLICT: 'reasonConflict', ORG_UNAVAILABLE: 'reasonUnavailable',
  ORG_OPERATION_CONFLICT: 'reasonOperationConflict', ORG_CLIENT_UPDATE_REQUIRED: 'reasonClientUpdate',
  NUMBERING_INVALID_INPUT: 'reasonValidation', NUMBERING_INVALID_PREFIX: 'reasonValidation', NUMBERING_DUPLICATE_CODE: 'reasonDuplicate', NUMBERING_DUPLICATE_PREFIX: 'reasonDuplicate', NUMBERING_NOT_FOUND: 'reasonNotFound', NUMBERING_CONFLICT: 'reasonConflict', NUMBERING_LOCKED: 'reasonLocked', NUMBERING_UNAVAILABLE: 'reasonUnavailable',
  AUDIT_INVALID_INPUT: 'reasonValidation', AUDIT_NOT_FOUND: 'reasonNotFound', AUDIT_UNAVAILABLE: 'reasonUnavailable',
  EMPLOYEES_DRAFT_NOT_FOUND: 'reasonNotFound', EMPLOYEES_DRAFT_CONFLICT: 'reasonConflict', EMPLOYEES_INVALID_INPUT: 'reasonValidation', EMPLOYEES_DUPLICATE_NUMBER: 'reasonDuplicate', EMPLOYEES_DUPLICATE_BIOMETRIC: 'reasonDuplicate',
  EMPLOYEES_BRANCH_NOT_FOUND: 'reasonNotFound', EMPLOYEES_DEPARTMENT_NOT_FOUND: 'reasonNotFound', EMPLOYEES_NOT_FOUND: 'reasonNotFound',
  EMPLOYEES_LEAVE_INVALID: 'reasonConflict',
  EMPLOYEES_OPENING_SOURCES: 'reasonConflict',
  EMPLOYEES_BOOKING_DUPLICATE: 'reasonConflict',
  EMPLOYEES_STATUS_DUPLICATE: 'reasonConflict',
  EMPLOYEES_SERVICE_OVERLAP: 'reasonConflict',
  EMPLOYEES_REST_OVERLAP: 'reasonConflict',
  EMPLOYEES_REST_BASE: 'reasonConflict',
  EMPLOYEES_LEAVE_BEFORE_JOIN: 'reasonConflict',
  EMPLOYEES_LEAVE_CLOCK: 'reasonConflict',
  EMPLOYEES_LEAVE_REVIEW: 'reasonConflict',
  EMPLOYEES_LEAVE_PROTECTED: 'reasonConflict',
  EMPLOYEES_LEAVE_REFERENCE: 'reasonConflict',
  EMPLOYEES_CONFLICT: 'reasonConflict', EMPLOYEES_OPERATION_CONFLICT: 'reasonOperationConflict', EMPLOYEES_UNAVAILABLE: 'reasonUnavailable',
  EMPLOYEES_CLIENT_UPDATE_REQUIRED: 'reasonClientUpdate', EMPLOYEES_REFERENCE_INCOMPLETE: 'reasonValidation',
};
export const moduleLabel = (value: string, labels: AuditLabels) => labels[moduleKeys[value] ?? 'unknownModule'];
export const actionLabel = (value: string, labels: AuditLabels) => labels[actionKeys[value] ?? 'unknownAction'];
export const reasonLabel = (value: string | null, labels: AuditLabels) => value ? labels[reasonKeys[value] ?? 'unknownReason'] : labels.notRecorded;
export const roleLabel = (value: string | null, labels: AuditLabels) => value === 'system_admin' ? labels.adminRole : value === 'hr' ? labels.hrRole : value ? labels.unknownRole : labels.notRecorded;
