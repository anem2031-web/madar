import type { Employee, EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import type { Language } from '../../i18n/locale.ts';

export type EmployeeDraft = Record<keyof EmployeeFields, string>;
export const employeeFieldOrder = ['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn', 'employmentStatus',
  'mobile', 'email', 'biometricNumber', 'residencyNumber', 'passportNumber', 'nationality', 'residencyExpiresOn'] as const;
const limits = { employeeNumber: 64, fullName: 200, jobTitle: 150, mobile: 32, email: 254, biometricNumber: 64,
  residencyNumber: 64, passportNumber: 64, nationality: 100 } as const;
export function blankEmployeeDraft(): EmployeeDraft {
  return { employeeNumber: '', fullName: '', branchId: '', departmentId: '', jobTitle: '', joinedOn: '', employmentStatus: 'active',
    mobile: '', email: '', biometricNumber: '', residencyNumber: '', passportNumber: '', nationality: '', residencyExpiresOn: '' };
}
export function employeeToDraft(employee: Employee): EmployeeDraft {
  return Object.fromEntries(employeeFieldOrder.map(field => [field, employee[field] ?? ''])) as EmployeeDraft;
}
export function validEmployeeDate(value: string): boolean {
  if (!/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function invalidEmployeeField(draft: EmployeeDraft, creating: boolean): keyof EmployeeFields | undefined {
  for (const field of ['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn'] as const) if (!draft[field].trim()) return field;
  for (const field of Object.keys(limits) as (keyof typeof limits)[]) {
    const text = draft[field].trim();
    if (Array.from(text).length > limits[field] || /[\u0000-\u001f\u007f]/u.test(text)) return field;
  }
  if (!validEmployeeDate(draft.joinedOn)) return 'joinedOn';
  if (draft.residencyExpiresOn && !validEmployeeDate(draft.residencyExpiresOn)) return 'residencyExpiresOn';
  if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) return 'email';
  if (creating && draft.employmentStatus !== 'active' && draft.employmentStatus !== 'inactive') return 'employmentStatus';
  return undefined;
}
export function draftEmployeeFields(draft: EmployeeDraft): EmployeeFields {
  const optional = (field: keyof EmployeeFields) => draft[field].trim() || null;
  return { employeeNumber: draft.employeeNumber.trim(), fullName: draft.fullName.trim(), branchId: draft.branchId,
    departmentId: draft.departmentId, jobTitle: draft.jobTitle.trim(), joinedOn: draft.joinedOn,
    employmentStatus: draft.employmentStatus === 'inactive' ? 'inactive' : 'active', mobile: optional('mobile'), email: optional('email'),
    biometricNumber: optional('biometricNumber'), residencyNumber: optional('residencyNumber'), passportNumber: optional('passportNumber'),
    nationality: optional('nationality'), residencyExpiresOn: optional('residencyExpiresOn') };
}
export function draftEmployeeUpdate(draft: EmployeeDraft): EmployeeEditableFields {
  const { employmentStatus: _status, ...fields } = draftEmployeeFields(draft);
  return fields;
}
export function employeeDateLabel(value: string | null, language: Language): string {
  if (!value || !validEmployeeDate(value)) return '';
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB-u-ca-gregory', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00.000Z`));
}
