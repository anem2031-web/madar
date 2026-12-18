import type { Employee, EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys } from '../../../../shared/employees/fields.ts';
import type { EmployeeFieldKey } from '../../../../shared/employees/fields.ts';
import type { Language } from '../../i18n/locale.ts';
import { normalizeWorkerCostAmount } from '../../../../shared/employees/operating-costs.ts';

export type EmployeeDraft = import('../../../../shared/employees/drafts.ts').EmployeeDraftFields;
export const employeeFieldOrder = employeeFieldKeys;
export function blankEmployeeDraft(): EmployeeDraft {
  return { ...Object.fromEntries(employeeFieldKeys.map(field => [field, ''])), employmentStatus: 'active' } as EmployeeDraft;
}
export function employeeToDraft(employee: Employee): EmployeeDraft {
  return Object.fromEntries(employeeFieldKeys.map(field => [field, employee[field] == null ? '' : String(employee[field])])) as EmployeeDraft;
}
export function validEmployeeDate(value: string): boolean {
  if (!/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function employeeDecimal(value: string): string | undefined {
  const text = value.trim();
  if (text.length > 32 || !/^-?\d+(?:\.\d{1,2})?$/.test(text)) return undefined;
  const negative = text.startsWith('-'), [integer, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const whole = integer.replace(/^0+(?=\d)/, '');
  if (whole.length > 6) return undefined;
  const normalized = `${whole}.${fraction.padEnd(2, '0')}`;
  return negative && normalized !== '0.00' ? `-${normalized}` : normalized;
}
export function employeeProbationDays(value: string): number | undefined {
  const text = value.trim();
  if (!/^\d{1,10}$/.test(text)) return undefined;
  const days = Number(text);
  return Number.isSafeInteger(days) && days <= 4_294_967_295 ? days : undefined;
}
export function employeeMoney(value: string): string | undefined {
  try { return normalizeWorkerCostAmount(value) ?? undefined; } catch { return undefined; }
}
export function invalidEmployeeField(draft: EmployeeDraft, creating: boolean, fields: readonly EmployeeFieldKey[] = employeeFieldKeys): EmployeeFieldKey | undefined {
  for (const field of fields) {
    if (!creating && field === 'employmentStatus') continue;
    const definition = employeeFieldDefinitions[field], value = draft[field].trim();
    if (!value) { if (definition.required) return field; continue; }
    if (/[\u0000-\u001f\u007f]/u.test(value)) return field;
    if ('max' in definition && Array.from(value).length > definition.max) return field;
    if (definition.kind === 'date' && !validEmployeeDate(value)) return field;
    if (definition.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)) return field;
    if (definition.kind === 'decimal' && employeeDecimal(value) === undefined) return field;
    if (definition.kind === 'money' && employeeMoney(value) === undefined) return field;
    if (definition.kind === 'integer' && employeeProbationDays(value) === undefined) return field;
    if (definition.kind === 'boolean' && value !== 'true' && value !== 'false') return field;
    if (definition.kind === 'status' && value !== 'active' && value !== 'inactive') return field;
  }
  return undefined;
}
export function draftEmployeeFields(draft: EmployeeDraft): EmployeeFields {
  return Object.fromEntries(employeeFieldKeys.map(field => {
    const definition = employeeFieldDefinitions[field], text = draft[field].trim();
    if (!definition.required && !text) return [field, null];
    if (definition.kind === 'boolean') return [field, text === 'true'];
    if (definition.kind === 'integer') return [field, employeeProbationDays(text)];
    if (definition.kind === 'decimal') return [field, employeeDecimal(text)];
    if (definition.kind === 'money') return [field, employeeMoney(text)];
    return [field, text];
  })) as EmployeeFields;
}
export function draftEmployeeUpdate(draft: EmployeeDraft): EmployeeEditableFields {
  const { employmentStatus: _status, ...fields } = draftEmployeeFields(draft);
  return fields;
}
export function missingEmployeeFields(employee: Employee): EmployeeFieldKey[] {
  return employeeFieldKeys.filter(field => employeeFieldDefinitions[field].required
    && (employee[field] == null || typeof employee[field] === 'string' && !employee[field].trim()));
}
export function employeeLocalized(ar: string | null | undefined, en: string | null | undefined, language: Language): string {
  return (language === 'en' ? en?.trim() || ar : ar?.trim() || en) || '';
}
export function employeeDateLabel(value: string | null, language: Language): string {
  if (!value || !validEmployeeDate(value)) return '';
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB-u-ca-gregory', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00.000Z`));
}
