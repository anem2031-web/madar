import type { ChangeEmployeeStatusInput, CreateEmployeeInput, EmployeeEditableFields, EmployeeFields, EmployeeListInput, EmployeeStatus, UpdateEmployeeInput } from '../../../shared/employees/contracts.ts';
import { EmployeesFault } from './errors.ts';

const invalid = (): never => { throw new EmployeesFault('EMPLOYEES_INVALID_INPUT'); };
const requiredFields = ['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn'] as const;
const optionalFields = ['mobile', 'email', 'biometricNumber', 'residencyNumber', 'passportNumber', 'nationality', 'residencyExpiresOn'] as const;
export const employeeFieldNames = [...requiredFields, 'employmentStatus', ...optionalFields] as const;

function record(input: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const value = input as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) return invalid();
  return value;
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return invalid();
  return value.toLowerCase();
}
function text(value: unknown, maximum: number, nullable = false): string | null {
  if (nullable && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string') return invalid();
  const result = value.trim();
  if (nullable && !result) return null;
  if (!result || Array.from(result).length > maximum || /[\u0000-\u001f\u007f]/u.test(result)) return invalid();
  return result;
}
function date(value: unknown, nullable = false): string | null {
  if (typeof value === 'string') value = value.trim();
  if (nullable && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return invalid();
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return invalid();
  return value;
}
function status(value: unknown): EmployeeStatus {
  return value === 'active' || value === 'inactive' ? value : invalid();
}
function version(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 4_294_967_295) return invalid();
  return value;
}
function fields(input: unknown, creating: boolean): EmployeeEditableFields | EmployeeFields {
  const value = record(input, creating ? [...requiredFields, 'employmentStatus'] : requiredFields, optionalFields);
  const email = text(value.email, 254, true);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) return invalid();
  const result: EmployeeEditableFields = {
    employeeNumber: text(value.employeeNumber, 64)!, fullName: text(value.fullName, 200)!,
    branchId: identifier(value.branchId), departmentId: identifier(value.departmentId),
    jobTitle: text(value.jobTitle, 150)!, joinedOn: date(value.joinedOn)!,
    mobile: text(value.mobile, 32, true), email, biometricNumber: text(value.biometricNumber, 64, true),
    residencyNumber: text(value.residencyNumber, 64, true), passportNumber: text(value.passportNumber, 64, true),
    nationality: text(value.nationality, 100, true), residencyExpiresOn: date(value.residencyExpiresOn, true),
  };
  return creating ? { ...result, employmentStatus: status(value.employmentStatus) } : result;
}
export function listInput(input: unknown): EmployeeListInput {
  if (input === undefined) return {};
  const value = record(input, [], ['q', 'branchId', 'departmentId', 'employmentStatus', 'cursor']);
  const result: EmployeeListInput = {};
  if (value.q !== undefined) {
    if (typeof value.q !== 'string') return invalid();
    const query = text(value.q, 200, true); if (query) result.q = query;
  }
  if (value.branchId !== undefined) result.branchId = identifier(value.branchId);
  if (value.departmentId !== undefined) {
    if (!result.branchId) return invalid();
    result.departmentId = identifier(value.departmentId);
  }
  if (value.employmentStatus !== undefined) result.employmentStatus = status(value.employmentStatus);
  if (value.cursor !== undefined) {
    const cursor = text(value.cursor, 64)!;
    if (cursor !== value.cursor) return invalid();
    result.cursor = cursor;
  }
  return result;
}
export function detailInput(input: unknown): { employeeId: string } {
  return { employeeId: identifier(record(input, ['employeeId']).employeeId) };
}
export function createInput(input: unknown): CreateEmployeeInput {
  const value = record(input, ['operationId', 'employee']);
  return { operationId: identifier(value.operationId), employee: fields(value.employee, true) as EmployeeFields };
}
export function updateInput(input: unknown): UpdateEmployeeInput {
  const value = record(input, ['operationId', 'employeeId', 'expectedVersion', 'employee']);
  return { operationId: identifier(value.operationId), employeeId: identifier(value.employeeId), expectedVersion: version(value.expectedVersion),
    employee: fields(value.employee, false) as EmployeeEditableFields };
}
export function changeStatusInput(input: unknown): ChangeEmployeeStatusInput {
  const value = record(input, ['operationId', 'employeeId', 'expectedVersion', 'employmentStatus']);
  return { operationId: identifier(value.operationId), employeeId: identifier(value.employeeId),
    expectedVersion: version(value.expectedVersion), employmentStatus: status(value.employmentStatus) };
}
