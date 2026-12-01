import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Employee, EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys } from '../../../../shared/employees/fields.ts';
import type { EmployeeFieldGroup, EmployeeFieldKey } from '../../../../shared/employees/fields.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { EmployeeLabels } from './locale.ts';
import { blankEmployeeDraft, draftEmployeeFields, draftEmployeeUpdate, employeeLocalized, employeeToDraft, invalidEmployeeField, missingEmployeeFields } from './form-data.ts';
import type { EmployeeDraft } from './form-data.ts';
import { useEmployeeDepartments } from './references.ts';
import type { EmployeeBranch } from './references.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import type { Language } from '../../i18n/locale.ts';

const groups: EmployeeFieldGroup[] = ['basic', 'employment', 'contact', 'documents', 'payment', 'other'];

export function EmployeeForm({ employee, branches, referencesAllowed, referencesLoading, referencesFailed, labels, language, disabled, pending,
  accessHandlers, onCreate, onUpdate, onCancel, onReloadReferences }: {
  employee?: Employee; branches: EmployeeBranch[]; referencesAllowed: boolean; referencesLoading: boolean; referencesFailed: boolean;
  labels: EmployeeLabels; language: Language; disabled: boolean; pending: boolean; accessHandlers: AccessFailureHandlers;
  onCreate: (fields: EmployeeFields) => Promise<boolean>; onUpdate: (fields: EmployeeEditableFields) => Promise<boolean>; onCancel: () => void;
  onReloadReferences?: () => void;
}) {
  const [draft, setDraft] = useState<EmployeeDraft>(() => employee ? employeeToDraft(employee) : blankEmployeeDraft());
  const [invalid, setInvalid] = useState<EmployeeFieldKey>();
  const heading = useRef<HTMLHeadingElement>(null);
  const departments = useEmployeeDepartments(draft.branchId, referencesAllowed, accessHandlers);
  const choices = departments.rows.filter(department => department.branchId === draft.branchId);
  const branch = branches.find(value => value.id === draft.branchId), department = choices.find(value => value.id === draft.departmentId);
  const incompleteReference = !!(branch && !branch.nameEn?.trim() || department && !department.nameEn?.trim());
  const legacyIncomplete = !!employee && (missingEmployeeFields(employee).length > 0 || !employee.branchNameEn?.trim() || !employee.departmentNameEn?.trim());
  const formBlocked = disabled || !referencesAllowed || referencesLoading || referencesFailed || departments.loading || !!departments.error || incompleteReference;
  useEffect(() => { heading.current?.focus(); }, []);
  function change(field: EmployeeFieldKey, value: string) {
    setDraft(previous => ({ ...previous, [field]: value, ...(field === 'branchId' ? { departmentId: '' } : {}) }));
    setInvalid(undefined);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (formBlocked) return;
    const field = invalidEmployeeField(draft, !employee) ?? (!branch ? 'branchId' : !department ? 'departmentId' : undefined);
    if (field) { setInvalid(field); return; }
    setInvalid(undefined);
    const saved = employee ? await onUpdate(draftEmployeeUpdate(draft)) : await onCreate(draftEmployeeFields(draft));
    if (saved) onCancel();
  }
  const mark = (required: boolean) => <span className="text-xs font-normal text-muted">({required ? labels.required : labels.optional})</span>;
  function fieldControl(field: EmployeeFieldKey) {
    const definition = employeeFieldDefinitions[field];
    const describedBy = invalid === field ? 'employee-form-error' : field === 'annualLeaveOpeningBalance' ? 'employee-balance-hint'
      : field === 'managerEmployeeNumber' ? 'employee-manager-hint' : field === 'allowRedirection' ? 'employee-redirection-hint' : undefined;
    const common = { id: `employee-${field}`, name: field, value: draft[field], required: definition.required,
      'aria-invalid': invalid === field || undefined, 'aria-describedby': describedBy,
      onChange: (event: { target: { value: string } }) => change(field, event.target.value) };
    let control;
    if (field === 'branchId' || field === 'departmentId') {
      const isBranch = field === 'branchId', options = isBranch ? branches : choices;
      control = <>
        <select {...common} disabled={isBranch ? !referencesAllowed || referencesLoading || referencesFailed
          : !draft.branchId || !referencesAllowed || departments.loading || !!departments.error}>
          <option value="">{isBranch ? labels.chooseBranch : draft.branchId ? labels.chooseDepartment : labels.chooseBranchFirst}</option>
          {options.map(value => <option key={value.id} value={value.id}>{employeeLocalized(value.name, value.nameEn, language)}{!value.nameEn?.trim() ? ` — ${labels.incompleteReference}` : ''}</option>)}
        </select>
        <span className="field-hint">{language === 'en' ? isBranch ? labels.branchArabicName : labels.departmentArabicName : isBranch ? labels.branchEnglishName : labels.departmentEnglishName}: <bdi dir={language === 'en' ? 'rtl' : 'ltr'}>{(language === 'en' ? (isBranch ? branch : department)?.name : (isBranch ? branch : department)?.nameEn) || labels.missing}</bdi></span>
        {!isBranch && draft.branchId && referencesAllowed && !departments.loading && !departments.error && !choices.length
          && <span className="field-hint">{labels.noDepartments}</span>}
      </>;
    } else if (definition.kind === 'status') {
      control = <select {...common}><option value="active">{labels.active}</option><option value="inactive">{labels.inactive}</option></select>;
    } else if (definition.kind === 'boolean') {
      control = <select {...common}><option value="">{labels.notSpecified}</option><option value="true">{labels.yes}</option><option value="false">{labels.no}</option></select>;
    } else if (definition.kind === 'date') {
      control = <input {...common} type="date" lang={language === 'ar' ? 'ar-u-ca-gregory' : 'en-u-ca-gregory'} dir="ltr" min="1000-01-01" max="9999-12-31" />;
    } else {
      control = <input {...common} type={definition.kind === 'email' ? 'email' : field === 'mobile' ? 'tel' : 'text'}
        inputMode={definition.kind === 'integer' ? 'numeric' : definition.kind === 'decimal' ? 'decimal' : undefined}
        maxLength={definition.kind === 'decimal' ? 32 : definition.kind === 'integer' ? 10 : undefined}
        dir={field.endsWith('En') || field === 'email' || field === 'iban' || definition.kind === 'decimal' || definition.kind === 'integer' ? 'ltr'
          : field === 'fullName' || field === 'jobTitle' || field === 'addressAr' ? 'rtl' : 'auto'} autoComplete="off" />;
    }
    return <label key={field} className="field min-w-0" htmlFor={`employee-${field}`}><span>{labels[field]} {mark(definition.required)}</span>{control}
      {field === 'annualLeaveOpeningBalance' && <span id="employee-balance-hint" className="field-hint">{labels.balanceHint}</span>}
      {field === 'managerEmployeeNumber' && <span id="employee-manager-hint" className="field-hint">{labels.managerHint}</span>}
      {field === 'probationDays' && <span className="field-hint">{labels.probationHint}</span>}
      {field === 'allowRedirection' && <span id="employee-redirection-hint" className="field-hint">{labels.redirectionHint}</span>}
    </label>;
  }
  return <form onSubmit={submit} noValidate aria-label={employee ? labels.edit : labels.add} aria-busy={pending}
    className="auth-form mt-6 min-w-0 rounded-2xl border border-line bg-slate-50 p-4 sm:p-6">
    <h3 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">{employee ? labels.edit : labels.add}</h3>
    <p className="field-hint">{labels.requiredHint}</p><p className="field-hint">{labels.numbersHint}</p>
    {legacyIncomplete && <p className="feedback" role="status">{labels.legacyIncomplete}</p>}
    {!referencesAllowed && <p className="feedback feedback-error" role="alert">{labels.referencesDenied}</p>}
    {incompleteReference && <p className="feedback feedback-error" role="alert">{labels.referencesIncomplete}</p>}
    {(referencesLoading || departments.loading) && <p role="status" className="field-hint">{labels.loadingReferences}</p>}
    {departments.error && <RequestFailure code={departments.error} requestId={departments.errorRequestId} language={language}
      message={departments.error === 'AUTH_FORBIDDEN' ? labels.referencesDenied : labels.referencesFailed} />}
    {(departments.error || incompleteReference) && referencesAllowed && <button type="button" className="control self-start" disabled={disabled || departments.loading || referencesLoading}
      onClick={() => { onReloadReferences?.(); departments.reload(); }}>{labels.retryReferences}</button>}
    {invalid && <p className="feedback feedback-error" role="alert" id="employee-form-error">{labels.invalidField} {labels[invalid]}</p>}
    {groups.map(group => <fieldset key={group} disabled={disabled} className="min-w-0 rounded-xl border border-line p-4">
      <legend className="px-2 font-bold">{labels[group]}</legend><div className="grid min-w-0 gap-5 sm:grid-cols-2">
        {employeeFieldKeys.filter(field => employeeFieldDefinitions[field].group === group && (!employee || field !== 'employmentStatus')).map(fieldControl)}
      </div>
    </fieldset>)}
    <div className="flex flex-wrap gap-3"><button type="submit" className="primary-button" disabled={formBlocked}>{pending ? labels.working : labels.save}</button>
      <button type="button" className="control" disabled={pending} onClick={onCancel}>{labels.cancel}</button></div>
  </form>;
}
