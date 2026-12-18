import ar from '../../../../shared/i18n/ar/employees.ts';
import en from '../../../../shared/i18n/en/employees.ts';
import type { Language } from '../../i18n/locale.ts';

export type EmployeeLabels = Record<keyof typeof ar, string>;
export const employeeMessages: Record<Language, EmployeeLabels> = { ar, en };
export function employeeErrorText(code: string, labels: EmployeeLabels): string {
  const keys: Record<string, keyof EmployeeLabels> = {
    EMPLOYEES_LEAVE_INVALID: 'EMPLOYEES_LEAVE_INVALID',
    EMPLOYEES_OPENING_SOURCES: 'EMPLOYEES_OPENING_SOURCES',
    EMPLOYEES_BOOKING_DUPLICATE: 'EMPLOYEES_BOOKING_DUPLICATE',
    EMPLOYEES_STATUS_DUPLICATE: 'EMPLOYEES_STATUS_DUPLICATE',
    EMPLOYEES_SERVICE_OVERLAP: 'EMPLOYEES_SERVICE_OVERLAP',
    EMPLOYEES_REST_OVERLAP: 'EMPLOYEES_REST_OVERLAP',
    EMPLOYEES_REST_BASE: 'EMPLOYEES_REST_BASE',
    EMPLOYEES_LEAVE_BEFORE_JOIN: 'EMPLOYEES_LEAVE_BEFORE_JOIN',
    EMPLOYEES_LEAVE_CLOCK: 'EMPLOYEES_LEAVE_CLOCK',
    EMPLOYEES_LEAVE_REVIEW: 'EMPLOYEES_LEAVE_REVIEW',
    EMPLOYEES_LEAVE_PROTECTED: 'EMPLOYEES_LEAVE_PROTECTED',
    EMPLOYEES_LEAVE_REFERENCE: 'EMPLOYEES_LEAVE_REFERENCE',
    EMPLOYEES_DRAFT_CONFLICT: 'draftConflict', EMPLOYEES_DRAFT_NOT_FOUND: 'draftNotFound', EMPLOYEES_INVALID_INPUT: 'invalidInput', EMPLOYEES_DUPLICATE_NUMBER: 'duplicateNumber', EMPLOYEES_DUPLICATE_BIOMETRIC: 'duplicateBiometric',
    EMPLOYEES_BRANCH_NOT_FOUND: 'branchNotFound', EMPLOYEES_DEPARTMENT_NOT_FOUND: 'departmentNotFound', EMPLOYEES_NOT_FOUND: 'notFound',
    EMPLOYEES_CONFLICT: 'conflict', EMPLOYEES_OPERATION_CONFLICT: 'operationConflict', EMPLOYEES_UNAVAILABLE: 'requestFailed',
    EMPLOYEES_UNCERTAIN: 'uncertain', EMPLOYEES_REFRESH_FAILED: 'refreshFailed', AUTH_REQUIRED: 'sessionExpired',
    EMPLOYEES_CLIENT_UPDATE_REQUIRED: 'clientUpdateRequired', EMPLOYEES_REFERENCE_INCOMPLETE: 'referencesIncomplete',
    AUTH_FORBIDDEN: 'forbidden', AUTH_CSRF: 'csrfFailed', AUTH_RATE_LIMITED: 'rateLimited', AUTH_UNAVAILABLE: 'requestFailed',
  };
  return labels[keys[code] ?? 'requestFailed'];
}
