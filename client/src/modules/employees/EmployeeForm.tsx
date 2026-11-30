import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Employee, EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { EmployeeLabels } from './locale.ts';
import { blankEmployeeDraft, draftEmployeeFields, draftEmployeeUpdate, employeeToDraft, invalidEmployeeField } from './form-data.ts';
import type { EmployeeDraft } from './form-data.ts';
import { useEmployeeDepartments } from './references.ts';
import type { EmployeeBranch } from './references.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import type { Language } from '../../i18n/locale.ts';

const textFields = ['employeeNumber', 'fullName', 'jobTitle', 'mobile', 'email', 'biometricNumber', 'residencyNumber', 'passportNumber', 'nationality'] as const;
const requiredText = new Set<string>(['employeeNumber', 'fullName', 'jobTitle']);

export function EmployeeForm({ employee, branches, referencesAllowed, referencesLoading, referencesFailed, labels, language, disabled, pending,
  accessHandlers, onCreate, onUpdate, onCancel }: {
  employee?: Employee; branches: EmployeeBranch[]; referencesAllowed: boolean; referencesLoading: boolean; referencesFailed: boolean;
  labels: EmployeeLabels; language: Language; disabled: boolean; pending: boolean; accessHandlers: AccessFailureHandlers;
  onCreate: (fields: EmployeeFields) => Promise<boolean>; onUpdate: (fields: EmployeeEditableFields) => Promise<boolean>; onCancel: () => void;
}) {
  const [draft, setDraft] = useState<EmployeeDraft>(() => employee ? employeeToDraft(employee) : blankEmployeeDraft());
  const [invalid, setInvalid] = useState<keyof EmployeeFields>();
  const heading = useRef<HTMLHeadingElement>(null);
  const departments = useEmployeeDepartments(draft.branchId, referencesAllowed, accessHandlers);
  const choices = departments.rows.filter(department => department.branchId === draft.branchId);
  const formBlocked = disabled || !referencesAllowed || referencesLoading || referencesFailed || departments.loading || !!departments.error;
  useEffect(() => { heading.current?.focus(); }, []);
  function change(field: keyof EmployeeFields, value: string) {
    setDraft(previous => ({ ...previous, [field]: value, ...(field === 'branchId' ? { departmentId: '' } : {}) }));
    setInvalid(undefined);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (formBlocked) return;
    const field = invalidEmployeeField(draft, !employee)
      ?? (!branches.some(branch => branch.id === draft.branchId) ? 'branchId'
        : !choices.some(department => department.id === draft.departmentId) ? 'departmentId' : undefined);
    if (field) { setInvalid(field); return; }
    setInvalid(undefined);
    const saved = employee ? await onUpdate(draftEmployeeUpdate(draft)) : await onCreate(draftEmployeeFields(draft));
    if (saved) onCancel();
  }
  const fieldClass = 'field min-w-0';
  const mark = (required: boolean) => <span className="text-xs font-normal text-muted">({required ? labels.required : labels.optional})</span>;
  const textField = (field: typeof textFields[number]) => <label key={field} className={fieldClass} htmlFor={`employee-${field}`}>
    <span>{labels[field]} {mark(requiredText.has(field))}</span>
    <input id={`employee-${field}`} name={field} dir={field === 'email' ? 'ltr' : 'auto'} type={field === 'email' ? 'email' : field === 'mobile' ? 'tel' : 'text'}
      autoComplete="off" value={draft[field]} required={requiredText.has(field)} onChange={event => change(field, event.target.value)}
      aria-invalid={invalid === field || undefined} aria-describedby={invalid === field ? 'employee-form-error' : undefined} />
  </label>;
  const dateField = (field: 'joinedOn' | 'residencyExpiresOn') => <label key={field} className={fieldClass} htmlFor={`employee-${field}`}>
    <span>{labels[field]} {mark(field === 'joinedOn')}</span>
    <input id={`employee-${field}`} name={field} type="date" lang={language === 'ar' ? 'ar-u-ca-gregory' : 'en-u-ca-gregory'} dir="ltr" min="1000-01-01" max="9999-12-31" required={field === 'joinedOn'}
      value={draft[field]} onChange={event => change(field, event.target.value)} aria-invalid={invalid === field || undefined}
      aria-describedby={invalid === field ? 'employee-form-error' : undefined} />
  </label>;
  return <form onSubmit={submit} noValidate aria-label={employee ? labels.edit : labels.add} aria-busy={pending}
    className="auth-form mt-6 min-w-0 rounded-2xl border border-line bg-slate-50 p-4 sm:p-6">
    <h3 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">{employee ? labels.edit : labels.add}</h3>
    <p className="field-hint">{labels.requiredHint}</p>
    <p className="field-hint">{labels.numbersHint}</p>
    {!referencesAllowed && <p className="feedback feedback-error" role="alert">{labels.referencesDenied}</p>}
    {(referencesLoading || departments.loading) && <p role="status" className="field-hint">{labels.loadingReferences}</p>}
    {departments.error && <RequestFailure code={departments.error} requestId={departments.errorRequestId} language={language}
      message={departments.error === 'AUTH_FORBIDDEN' ? labels.referencesDenied : labels.referencesFailed} />}
    {departments.error && <button type="button" className="control self-start" disabled={disabled || departments.loading} onClick={departments.reload}>{labels.retryReferences}</button>}
    {invalid && <p className="feedback feedback-error" role="alert" id="employee-form-error">{labels.invalidField} {labels[invalid]}</p>}
    <fieldset disabled={disabled} className="grid min-w-0 gap-5 sm:grid-cols-2">
      {textFields.slice(0, 2).map(textField)}
      <label className={fieldClass} htmlFor="employee-branchId"><span>{labels.branchId} {mark(true)}</span>
        <select id="employee-branchId" name="branchId" value={draft.branchId} required disabled={!referencesAllowed || referencesLoading || referencesFailed}
          onChange={event => change('branchId', event.target.value)} aria-invalid={invalid === 'branchId' || undefined}>
          <option value="">{labels.chooseBranch}</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </label>
      <label className={fieldClass} htmlFor="employee-departmentId"><span>{labels.departmentId} {mark(true)}</span>
        <select id="employee-departmentId" name="departmentId" value={draft.departmentId} required
          disabled={!draft.branchId || !referencesAllowed || departments.loading || !!departments.error}
          onChange={event => change('departmentId', event.target.value)} aria-invalid={invalid === 'departmentId' || undefined}>
          <option value="">{draft.branchId ? labels.chooseDepartment : labels.chooseBranchFirst}</option>
          {choices.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
        </select>
        {draft.branchId && referencesAllowed && !departments.loading && !departments.error && !choices.length && <span className="field-hint">{labels.noDepartments}</span>}
      </label>
      {textField('jobTitle')}
      {dateField('joinedOn')}
      {!employee && <label className={fieldClass} htmlFor="employee-employmentStatus"><span>{labels.employmentStatus} {mark(true)}</span>
        <select id="employee-employmentStatus" name="employmentStatus" value={draft.employmentStatus} required onChange={event => change('employmentStatus', event.target.value)}>
          <option value="active">{labels.active}</option><option value="inactive">{labels.inactive}</option>
        </select>
      </label>}
      {textFields.filter(field => !requiredText.has(field)).map(textField)}
      {dateField('residencyExpiresOn')}
    </fieldset>
    <div className="flex flex-wrap gap-3">
      <button type="submit" className="primary-button" disabled={formBlocked}>{pending ? labels.working : labels.save}</button>
      <button type="button" className="control" disabled={pending} onClick={onCancel}>{labels.cancel}</button>
    </div>
  </form>;
}
