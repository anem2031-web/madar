import type { Employee } from '../../../../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys } from '../../../../shared/employees/fields.ts';
import type { Language } from '../../i18n/locale.ts';
import type { EmployeeLabels } from './locale.ts';
import { employeeDateLabel, missingEmployeeFields } from './form-data.ts';
import { WorkerOperatingCostSummary } from './WorkerOperatingCostSummary.tsx';

export function EmployeeDetails({ employee, language, labels }: { employee: Employee; language: Language; labels: EmployeeLabels }) {
  const missing = missingEmployeeFields(employee);
  const incomplete = missing.length > 0 || !employee.branchNameEn?.trim() || !employee.departmentNameEn?.trim();
  const fields = employeeFieldKeys.map(field => {
    const definition = employeeFieldDefinitions[field];
    let value: string | number | boolean | null = employee[field];
    if (field === 'branchId') value = employee.branchName;
    else if (field === 'departmentId') value = employee.departmentName;
    else if (definition.kind === 'date') value = employeeDateLabel(typeof value === 'string' ? value : null, language);
    else if (definition.kind === 'status') value = labels[employee.employmentStatus];
    else if (definition.kind === 'boolean') value = value == null ? null : value ? labels.yes : labels.no;
    return { field, label: field === 'branchId' ? labels.branchArabicName : field === 'departmentId' ? labels.departmentArabicName : labels[field], value,
      group: definition.group,
      direction: field.endsWith('En') || field === 'email' || field === 'iban' || definition.kind === 'integer' || definition.kind === 'decimal' || definition.kind === 'money' ? 'ltr' as const : 'auto' as const };
  });
  return <>
    {incomplete && <p className="feedback mt-5" role="status">{labels.legacyIncomplete}</p>}
    <dl className="mt-5 grid min-w-0 gap-4 sm:grid-cols-2">{[...fields.filter(field => field.group !== 'workerCosts'),
      { field: 'branchNameEn', label: labels.branchEnglishName, value: employee.branchNameEn, direction: 'ltr' as const },
      { field: 'departmentNameEn', label: labels.departmentEnglishName, value: employee.departmentNameEn, direction: 'ltr' as const },
    ].map(({ field, label, value, direction }) => <div key={field} className="min-w-0 rounded-xl border border-line p-4">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-2 min-w-0 break-words text-sm font-semibold"><bdi dir={direction}>{value == null || value === '' ? labels.missing : String(value)}</bdi></dd>
    </div>)}</dl>
    <section className="mt-5 min-w-0 rounded-xl border border-line p-4" aria-labelledby="employee-costs-heading">
      <h4 id="employee-costs-heading" className="font-bold">{labels.workerCosts}</h4>
      <dl className="mt-4 grid min-w-0 gap-4 sm:grid-cols-2">{fields.filter(field => field.group === 'workerCosts').map(({ field, label, value }) =>
        <div key={field} className="min-w-0"><dt className="text-xs text-muted">{label}</dt>
          <dd className="mt-2 min-w-0 break-words text-sm font-semibold"><bdi dir="ltr">{value == null || value === '' ? labels.missing : String(value)}</bdi></dd>
        </div>)}</dl>
      <WorkerOperatingCostSummary fields={employee} labels={labels} idPrefix="employee-details" />
    </section>
  </>;
}
