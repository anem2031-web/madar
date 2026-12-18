export const authErrorCodes = ['AUTH_INVALID_CREDENTIALS', 'AUTH_RATE_LIMITED', 'AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF',
  'AUTH_INVALID_INPUT', 'AUTH_PASSWORD_POLICY', 'AUTH_PASSWORD_REUSED', 'AUTH_UNAVAILABLE'] as const;
export const usersErrorCodes = ['USERS_INVALID_INPUT', 'USERS_DUPLICATE_USERNAME', 'USERS_NOT_FOUND', 'USERS_ROLE_NOT_FOUND',
  'USERS_CONFLICT', 'USERS_ALREADY_DISABLED', 'USERS_SELF_CHANGE', 'USERS_REAUTH_FAILED', 'USERS_UNAVAILABLE'] as const;
export const overridesErrorCodes = ['OVERRIDES_INVALID_INPUT', 'OVERRIDES_NOT_FOUND', 'OVERRIDES_CONFLICT', 'OVERRIDES_SELF_CHANGE',
  'OVERRIDES_REAUTH_FAILED', 'OVERRIDES_UNAVAILABLE'] as const;
export const organizationErrorCodes = ['ORG_INVALID_INPUT', 'ORG_BRANCH_NOT_FOUND', 'ORG_DEPARTMENT_NOT_FOUND', 'ORG_CONFLICT', 'ORG_UNAVAILABLE',
  'ORG_CLIENT_UPDATE_REQUIRED', 'ORG_OPERATION_CONFLICT'] as const;
export const numberingErrorCodes = ['NUMBERING_INVALID_INPUT', 'NUMBERING_INVALID_PREFIX', 'NUMBERING_DUPLICATE_CODE', 'NUMBERING_DUPLICATE_PREFIX',
  'NUMBERING_NOT_FOUND', 'NUMBERING_CONFLICT', 'NUMBERING_LOCKED', 'NUMBERING_UNAVAILABLE'] as const;
export const auditErrorCodes = ['AUDIT_INVALID_INPUT', 'AUDIT_NOT_FOUND', 'AUDIT_UNAVAILABLE'] as const;
export const timeSettingsErrorCodes = ['TIME_SETTINGS_INVALID_INPUT', 'TIME_SETTINGS_UNSUPPORTED_DATE', 'TIME_SETTINGS_BASIS_REQUIRED',
  'TIME_SETTINGS_CONFLICT', 'TIME_SETTINGS_OPERATION_CONFLICT', 'TIME_SETTINGS_UNAVAILABLE'] as const;
export const leaveCenterErrorCodes = ['LEAVE_CENTER_INVALID_INPUT', 'LEAVE_CENTER_NOT_FOUND', 'LEAVE_CENTER_CONFLICT',
  'LEAVE_CENTER_OPERATION_CONFLICT', 'LEAVE_CENTER_UNAVAILABLE'] as const;
export const employeesErrorCodes = ['EMPLOYEES_LEAVE_INVALID', 'EMPLOYEES_OPENING_SOURCES', 'EMPLOYEES_BOOKING_DUPLICATE', 'EMPLOYEES_STATUS_DUPLICATE', 'EMPLOYEES_SERVICE_OVERLAP', 'EMPLOYEES_REST_OVERLAP', 'EMPLOYEES_REST_BASE', 'EMPLOYEES_LEAVE_BEFORE_JOIN', 'EMPLOYEES_LEAVE_CLOCK', 'EMPLOYEES_LEAVE_REVIEW', 'EMPLOYEES_LEAVE_PROTECTED', 'EMPLOYEES_LEAVE_REFERENCE', 'EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_DUPLICATE_NUMBER', 'EMPLOYEES_DUPLICATE_BIOMETRIC',
  'EMPLOYEES_BRANCH_NOT_FOUND', 'EMPLOYEES_DEPARTMENT_NOT_FOUND', 'EMPLOYEES_NOT_FOUND', 'EMPLOYEES_CONFLICT',
  'EMPLOYEES_DRAFT_NOT_FOUND', 'EMPLOYEES_DRAFT_CONFLICT', 'EMPLOYEES_OPERATION_CONFLICT', 'EMPLOYEES_CLIENT_UPDATE_REQUIRED', 'EMPLOYEES_REFERENCE_INCOMPLETE', 'EMPLOYEES_UNAVAILABLE'] as const;
export const genericErrorCodes = ['PARSE_ERROR', 'BAD_REQUEST', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE', 'NOT_FOUND', 'METHOD_NOT_SUPPORTED',
  'DB_BUSY', 'DB_WAIT_TIMEOUT', 'DB_CLOSED',
  'TIMEOUT', 'CONFLICT', 'TOO_MANY_REQUESTS', 'UNAUTHORIZED', 'FORBIDDEN', 'INTERNAL_SERVER_ERROR', 'SERVICE_UNAVAILABLE',
  'NOT_IMPLEMENTED', 'BAD_GATEWAY', 'GATEWAY_TIMEOUT', 'PAYMENT_REQUIRED', 'PRECONDITION_FAILED', 'UNPROCESSABLE_CONTENT',
  'PRECONDITION_REQUIRED', 'CLIENT_CLOSED_REQUEST'] as const;
export const publicErrorCodes = [...authErrorCodes, ...usersErrorCodes, ...overridesErrorCodes, ...organizationErrorCodes,
  ...numberingErrorCodes, ...auditErrorCodes, ...leaveCenterErrorCodes, ...timeSettingsErrorCodes, ...employeesErrorCodes, ...genericErrorCodes] as const;
export type PublicErrorCode = typeof publicErrorCodes[number];
export type GenericErrorCode = typeof genericErrorCodes[number];
export type PublicErrorMessageKey = 'invalidRequest' | 'requestTooLarge' | 'unsupportedMediaType' | 'notFound' | 'methodNotAllowed'
  | 'rateLimited' | 'sessionExpired' | 'forbidden' | 'conflict' | 'databaseBusy' | 'databaseWaitTimeout' | 'serviceUnavailable' | 'requestFailed';
export type PublicErrorBody = { code: PublicErrorCode; messageKey: PublicErrorMessageKey; requestId: string };
const knownCodes = new Set<string>(publicErrorCodes);
export function isPublicErrorCode(value: unknown): value is PublicErrorCode { return typeof value === 'string' && knownCodes.has(value); }
export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
export function messageKeyFor(code: PublicErrorCode): PublicErrorMessageKey {
  if (code === 'DB_BUSY') return 'databaseBusy';
  if (code === 'DB_WAIT_TIMEOUT') return 'databaseWaitTimeout';
  if (code === 'DB_CLOSED') return 'serviceUnavailable';
  if (code === 'PAYLOAD_TOO_LARGE') return 'requestTooLarge';
  if (code === 'UNSUPPORTED_MEDIA_TYPE') return 'unsupportedMediaType';
  if (code === 'METHOD_NOT_SUPPORTED') return 'methodNotAllowed';
  if (code === 'AUTH_RATE_LIMITED' || code === 'TOO_MANY_REQUESTS') return 'rateLimited';
  if (code === 'AUTH_REQUIRED' || code === 'UNAUTHORIZED') return 'sessionExpired';
  if (code === 'AUTH_FORBIDDEN' || code === 'AUTH_CSRF' || code === 'FORBIDDEN' || code === 'USERS_SELF_CHANGE' || code === 'OVERRIDES_SELF_CHANGE') return 'forbidden';
  if (code === 'NOT_FOUND' || code.endsWith('_NOT_FOUND')) return 'notFound';
  if (code === 'CONFLICT' || code.endsWith('_CONFLICT') || code.includes('_DUPLICATE_') || code === 'NUMBERING_LOCKED' || code === 'USERS_ALREADY_DISABLED') return 'conflict';
  if (code === 'SERVICE_UNAVAILABLE' || code.endsWith('_UNAVAILABLE') || code === 'BAD_GATEWAY' || code === 'GATEWAY_TIMEOUT') return 'serviceUnavailable';
  if (code === 'TIME_SETTINGS_UNSUPPORTED_DATE' || code === 'TIME_SETTINGS_BASIS_REQUIRED') return 'invalidRequest';
  if (code === 'PARSE_ERROR' || code === 'BAD_REQUEST' || code.endsWith('_INVALID_INPUT') || code === 'NUMBERING_INVALID_PREFIX' || code === 'ORG_CLIENT_UPDATE_REQUIRED'
    || code === 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' || code === 'EMPLOYEES_REFERENCE_INCOMPLETE'
    || code === 'PRECONDITION_FAILED' || code === 'UNPROCESSABLE_CONTENT' || code === 'PRECONDITION_REQUIRED') return 'invalidRequest';
  return 'requestFailed';
}
