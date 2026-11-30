import type { Employee } from '../../../../shared/employees/contracts.ts';
import type { Language } from '../../i18n/locale.ts';
import type { EmployeeLabels } from './locale.ts';
import { employeeDateLabel } from './form-data.ts';

export function EmployeeDetails({ employee, language, labels }: { employee: Employee; language: Language; labels: EmployeeLabels }) {
  const fields = [
    ['employeeNumber', employee.employeeNumber], ['fullName', employee.fullName], ['branchId', employee.branchName],
    ['departmentId', employee.departmentName], ['jobTitle', employee.jobTitle], ['joinedOn', employeeDateLabel(employee.joinedOn, language)],
    ['employmentStatus', labels[employee.employmentStatus]], ['mobile', employee.mobile], ['email', employee.email],
    ['biometricNumber', employee.biometricNumber], ['residencyNumber', employee.residencyNumber], ['passportNumber', employee.passportNumber],
    ['nationality', employee.nationality], ['residencyExpiresOn', employeeDateLabel(employee.residencyExpiresOn, language)],
  ] as const;
  return <dl className="mt-5 grid min-w-0 gap-4 sm:grid-cols-2">{fields.map(([field, value]) => <div key={field} className="min-w-0 rounded-xl border border-line p-4">
    <dt className="text-xs text-muted">{labels[field]}</dt>
    <dd className="mt-2 min-w-0 break-words text-sm font-semibold"><bdi dir={field === 'email' ? 'ltr' : 'auto'}>{value || labels.missing}</bdi></dd>
  </div>)}</dl>;
}
