import { parseInitial } from './leave-validation.ts';
import { draftReference } from './drafts-validation.ts';
import type { ChangeEmployeeStatusInput, CreateEmployeeInput, EmployeeEditableFields, EmployeeFields, EmployeeListInput, EmployeeStatus, UpdateEmployeeInput } from '../../../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys, employeeFieldSchemaVersion } from '../../../shared/employees/fields.ts';
import { normalizeWorkerCostAmount } from '../../../shared/employees/operating-costs.ts';
import { EmployeesFault } from './errors.ts';

const invalid = (): never => { throw new EmployeesFault('EMPLOYEES_INVALID_INPUT'); };
export const employeeFieldNames = employeeFieldKeys;
const requiredFields = employeeFieldKeys.filter(key => employeeFieldDefinitions[key].required);
const optionalFields = employeeFieldKeys.filter(key => !employeeFieldDefinitions[key].required);

export function record(input: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const value = input as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) return invalid();
  return value;
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return invalid();
  return value.toLowerCase();
}
export function text(value: unknown, maximum: number, nullable = false): string | null {
  if (nullable && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string') return invalid();
  const result = value.trim();
  if (nullable && !result) return null;
  if (!result || Array.from(result).length > maximum || /[\u0000-\u001f\u007f]/u.test(result)) return invalid();
  return result;
}
export function date(value: unknown, nullable = false): string | null {
  if (typeof value === 'string') value = value.trim();
  if (nullable && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return invalid();
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) return invalid();
  return value;
}
export function status(value: unknown): EmployeeStatus {
  return value === 'active' || value === 'inactive' ? value : invalid();
}
export function version(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 4_294_967_295) return invalid();
  return value;
}
export function schema(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  if ((input as Record<string, unknown>).schemaVersion !== employeeFieldSchemaVersion) {
    throw new EmployeesFault('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
  }
}
/** DECIMAL(8,2) stays a decimal string, never a binary floating point value. */
export function decimalDays(value: unknown): string {
  if (typeof value !== 'string') return invalid();
  const source = value.trim();
  if (source.length > 32 || !/^-?\d+(?:\.\d{1,2})?$/.test(source)) return invalid();
  const negative = source.startsWith('-'), unsigned = negative ? source.slice(1) : source;
  const [whole, fraction = ''] = unsigned.split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  if (integer.length > 6) return invalid();
  const cents = fraction.padEnd(2, '0');
  return `${negative && (integer !== '0' || cents !== '00') ? '-' : ''}${integer}.${cents}`;
}
function fields(input: unknown, creating: boolean): EmployeeEditableFields | EmployeeFields {
  const value = record(input, requiredFields.filter(key => creating || key !== 'employmentStatus'), optionalFields);
  const result: Record<string, string | number | boolean | null> = {};
  for (const key of employeeFieldKeys) {
    if (!creating && (key === 'employmentStatus' || (key === 'annualLeaveOpeningBalance' && !Object.hasOwn(value,key)))) continue;
    const definition = employeeFieldDefinitions[key], raw = value[key];
    if (!definition.required && (raw === null || raw === undefined || raw === '')) { result[key] = null; continue; }
    switch (definition.kind) {
      case 'reference': result[key] = identifier(raw); break;
      case 'status': result[key] = status(raw); break;
      case 'date': result[key] = date(raw, !definition.required); break;
      case 'decimal': result[key] = decimalDays(raw); break;
      case 'money':
        try { result[key] = normalizeWorkerCostAmount(raw); }
        catch { return invalid(); }
        break;
      case 'integer':
        if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0 || raw > 4_294_967_295) return invalid();
        result[key] = raw; break;
      case 'boolean':
        if (typeof raw !== 'boolean') return invalid();
        result[key] = raw; break;
      case 'text': case 'email': {
        const parsed = text(raw, definition.max, !definition.required);
        if (definition.kind === 'email' && parsed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(parsed)) return invalid();
        result[key] = parsed; break;
      }
    }
  }
  return result as EmployeeFields | EmployeeEditableFields;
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
  schema(input);
  const value = record(input, ['schemaVersion', 'operationId', 'employee', 'initial'], ['draft']);
  return { schemaVersion: employeeFieldSchemaVersion, operationId: identifier(value.operationId), ...(value.draft !== undefined ? { draft: draftReference(value.draft) } : {}), employee: fields(value.employee, true) as EmployeeFields, initial: parseInitial(value.initial) };
}
export function updateInput(input: unknown): UpdateEmployeeInput {
  schema(input);
  const value = record(input, ['schemaVersion', 'operationId', 'employeeId', 'expectedVersion', 'employee'], ['draft']);
  return { schemaVersion: employeeFieldSchemaVersion, operationId: identifier(value.operationId), ...(value.draft !== undefined ? { draft: draftReference(value.draft) } : {}), employeeId: identifier(value.employeeId), expectedVersion: version(value.expectedVersion),
    employee: fields(value.employee, false) as EmployeeEditableFields };
}
export function changeStatusInput(input: unknown): ChangeEmployeeStatusInput {
  schema(input);
  const value = record(input, ['schemaVersion', 'operationId', 'employeeId', 'expectedVersion', 'employmentStatus']);
  return { schemaVersion: employeeFieldSchemaVersion, operationId: identifier(value.operationId), employeeId: identifier(value.employeeId),
    expectedVersion: version(value.expectedVersion), employmentStatus: status(value.employmentStatus) };
}
