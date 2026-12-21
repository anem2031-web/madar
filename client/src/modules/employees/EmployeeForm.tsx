import type { InitialData } from '../../../../shared/employees/leave-data.ts';
import { initialData,InitialLeave,messages,weekday } from './InitialLeave.tsx';
import type { EmployeeDraftReference } from '../../../../shared/employees/drafts.ts';
import type { OpenEmployeeDraft } from './EmployeeDraftList.tsx';
import type { EmployeeForeground } from './useEmployees.ts';
import { useDraftSave } from './useDraftSave.ts';
import { employeeErrorText } from './locale.ts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Employee, EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import { employeeFieldDefinitions, employeeFieldKeys, employeeFieldSchemaVersion } from '../../../../shared/employees/fields.ts';
import type { EmployeeFieldGroup, EmployeeFieldKey } from '../../../../shared/employees/fields.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { EmployeeLabels } from './locale.ts';
import { blankEmployeeDraft, draftEmployeeFields, draftEmployeeUpdate, employeeLocalized, employeeToDraft, invalidEmployeeField, missingEmployeeFields } from './form-data.ts';
import type { EmployeeDraft } from './form-data.ts';
import { useEmployeeDepartments } from './references.ts';
import type { EmployeeBranch } from './references.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import type { Language } from '../../i18n/locale.ts';
import { WorkerOperatingCostSummary } from './WorkerOperatingCostSummary.tsx';

const steps: EmployeeFieldGroup[][] = [['basic', 'contact'], ['employment'], ['documents', 'payment', 'workerCosts', 'other']];
const stepTitles = ['stepPersonal', 'stepWork', 'stepDocuments'] as const;

export function EmployeeForm({ employee, branches, referencesAllowed, referencesLoading, referencesFailed, labels, language, disabled, pending,
  permissions = [], accessHandlers, foregroundActions, savedDraft, onCreate, onUpdate, onCancel, onReloadReferences }: {
  savedDraft?: OpenEmployeeDraft; foregroundActions: EmployeeForeground; employee?: Employee; branches: EmployeeBranch[]; referencesAllowed: boolean; referencesLoading: boolean; referencesFailed: boolean;
  labels: EmployeeLabels; language: Language; disabled: boolean; pending: boolean; accessHandlers: AccessFailureHandlers;
  permissions?:readonly string[]; onCreate: (fields: EmployeeFields, initial:InitialData, draft?: EmployeeDraftReference) => Promise<boolean>; onUpdate: (fields: EmployeeEditableFields, draft?: EmployeeDraftReference) => Promise<boolean>; onCancel: () => void;
  onReloadReferences?: () => void;
}) {
  const [initialError,setInitialError] = useState(false);
  const [draft, setDraft] = useState<EmployeeDraft>(() => savedDraft ? savedDraft.draft.fields : employee ? employeeToDraft(employee) : blankEmployeeDraft());
  const [step, setStep] = useState(savedDraft?.draft.step ?? 0);
  const [draftId] = useState(() => savedDraft?.draft.id ?? crypto.randomUUID());
  const [draftVersion, setDraftVersion] = useState(savedDraft?.draft.version ?? 0);
  const [savedNotice, setSavedNotice] = useState(false);
  const savedSnapshot = useRef(JSON.stringify([draft, step]));
  const save = useDraftSave(accessHandlers, foregroundActions);
  const frozen = disabled || save.pending || save.uncertain;
  const dirty = JSON.stringify([draft, step]) !== savedSnapshot.current;
  useEffect(() => { const prevent = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', prevent); return () => window.removeEventListener('beforeunload', prevent); }, [dirty]);
  async function saveDraft() {
    const result = await save.save({ schemaVersion: employeeFieldSchemaVersion, operationId: crypto.randomUUID(), draftId, expectedVersion: draftVersion,
      employeeId: employee?.id ?? null, baseEmployeeVersion: savedDraft?.draft.baseEmployeeVersion ?? employee?.version ?? null, step, fields: draft });
    if (result) { setDraftVersion(result.version); savedSnapshot.current = JSON.stringify([draft, step]); setSavedNotice(true); }
  }
  const [invalid, setInvalid] = useState<EmployeeFieldKey>();
  const heading = useRef<HTMLHeadingElement>(null);
  const departments = useEmployeeDepartments(draft.branchId, referencesAllowed, accessHandlers);
  const choices = departments.rows.filter(department => department.branchId === draft.branchId);
  const branch = branches.find(value => value.id === draft.branchId), department = choices.find(value => value.id === draft.departmentId);
  const incompleteReference = !!(branch && !branch.nameEn?.trim() || department && !department.nameEn?.trim());
  const legacyIncomplete = !!employee && (missingEmployeeFields(employee).length > 0 || !employee.branchNameEn?.trim() || !employee.departmentNameEn?.trim());
  const formBlocked = frozen || !!savedDraft?.conflict || !referencesAllowed || referencesLoading || referencesFailed || departments.loading || !!departments.error || incompleteReference;
  useEffect(() => { heading.current?.focus(); }, []);
  function change(field: EmployeeFieldKey, value: string) {
    setDraft(previous => ({ ...previous, [field]: value, ...(field==='joinedOn'?{statusFrom:undefined}:{}), ...(field === 'branchId' ? { departmentId: '' } : {}) }));
    setInvalid(undefined); setSavedNotice(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (frozen) return;
    const currentFields = employeeFieldKeys.filter(field => steps[step].includes(employeeFieldDefinitions[field].group));
    const field = invalidEmployeeField(draft, !employee, step === 2 ? employeeFieldKeys : currentFields)
      ?? (step > 0 && !branch ? 'branchId' : step > 0 && !department ? 'departmentId' : undefined);
    if (field) {
      setInvalid(field); setStep(steps.findIndex(groups => groups.includes(employeeFieldDefinitions[field].group)));
      window.setTimeout(() => document.getElementById('employee-' + field)?.focus(), 0); return;
    }
    const initial = initialData(draft);
    if(step>0&&!employee&&!initial){setInitialError(true);setStep(1);return;}
    if (step === 1 && (incompleteReference || !referencesAllowed || referencesLoading || referencesFailed || departments.loading || departments.error)) return;
    setInvalid(undefined);
    if (step < 2) { setStep(step + 1); setSavedNotice(false); heading.current?.focus(); return; }
    if (formBlocked) return;
    const ref = draftVersion ? { draftId, draftVersion } : undefined;
    const saved = employee ? await onUpdate({...draftEmployeeUpdate(draft),annualLeaveOpeningBalance:employee.annualLeaveOpeningBalance}, ref) : await onCreate(draftEmployeeFields(draft), initial!, ref);
    if (saved) onCancel();
  }

  const mark = (required: boolean) => <span className="text-xs font-normal text-muted">({required ? labels.required : labels.optional})</span>;
  function fieldControl(field: EmployeeFieldKey) {
    const definition = employeeFieldDefinitions[field];
    const describedBy = invalid === field ? 'employee-form-error' : field === 'annualLeaveOpeningBalance' ? 'employee-balance-hint'
      : field === 'managerEmployeeNumber' ? 'employee-manager-hint' : field === 'allowRedirection' ? 'employee-redirection-hint'
      : field === 'endOfServiceAnnualCost' ? 'employee-end-of-service-cost-hint' : definition.group === 'workerCosts' ? 'employee-worker-costs-hint' : undefined;
    const common = { readOnly:field==='annualLeaveOpeningBalance' && (!!employee || draft.openingMode==='new' || !permissions.includes('employees.opening.document')), id: `employee-${field}`, name: field, value: draft[field], required: definition.required,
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
        inputMode={definition.kind === 'integer' ? 'numeric' : definition.kind === 'decimal' || definition.kind === 'money' ? 'decimal' : undefined}
        maxLength={definition.kind === 'decimal' || definition.kind === 'money' ? 32 : definition.kind === 'integer' ? 10 : undefined}
        dir={field.endsWith('En') || field === 'email' || field === 'iban' || definition.kind === 'decimal' || definition.kind === 'money' || definition.kind === 'integer' ? 'ltr'
          : field === 'fullName' || field === 'jobTitle' || field === 'addressAr' ? 'rtl' : 'auto'} autoComplete="off" />;
    }
    return <label key={field} className="field min-w-0" htmlFor={`employee-${field}`}><span>{labels[field]} {mark(definition.required)}</span>{control}
      {invalid === field && <span className="text-xs text-red-700">{labels.invalidField}</span>}
      {field === 'annualLeaveOpeningBalance' && <span id="employee-balance-hint" className="field-hint">{labels.balanceHint}</span>}
      {field === 'managerEmployeeNumber' && <span id="employee-manager-hint" className="field-hint">{labels.managerHint}</span>}
      {field === 'probationDays' && <span className="field-hint">{labels.probationHint}</span>}
      {field === 'allowRedirection' && <span id="employee-redirection-hint" className="field-hint">{labels.redirectionHint}</span>}
      {field === 'endOfServiceAnnualCost' && <span id="employee-end-of-service-cost-hint" className="field-hint">{labels.workerCostsYearHint}</span>}
    </label>;
  }
  return <form onSubmit={submit} noValidate aria-label={employee ? labels.edit : labels.add} aria-busy={pending || save.pending}
    className="auth-form mt-6 min-w-0 rounded-2xl border border-line bg-slate-50 p-4 sm:p-6">
    <h3 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">{employee ? labels.edit : labels.add}</h3>
    <ol aria-label={labels.step} className="grid gap-2 sm:grid-cols-3">{stepTitles.map((title, index) =>
      <li key={title} aria-current={index === step ? 'step' : undefined} className={index === step ? 'font-bold text-primary' : 'text-muted'}>
        {index + 1}. {labels[title]}
      </li>)}</ol><h4 className="font-bold">{labels.step} {step + 1}/3 — {labels[stepTitles[step]]}</h4>
    {savedDraft?.conflict && <p role="alert" className="feedback feedback-error">{labels.draftConflict}</p>}
    {savedNotice && <p role="status" className="feedback feedback-success">{labels.draftSaved}</p>}
    {save.error && <p role="alert" className="feedback feedback-error">{employeeErrorText(save.error, labels)}</p>}
    {save.uncertain && <p role="status" className="field-hint">{labels.draftRetryHint}</p>}
    <p className="field-hint">{labels.requiredHint}</p><p className="field-hint">{labels.numbersHint}</p>
    {legacyIncomplete && <p className="feedback" role="status">{labels.legacyIncomplete}</p>}
    {!referencesAllowed && <p className="feedback feedback-error" role="alert">{labels.referencesDenied}</p>}
    {incompleteReference && <p className="feedback feedback-error" role="alert">{labels.referencesIncomplete}</p>}
    {(referencesLoading || departments.loading) && <p role="status" className="field-hint">{labels.loadingReferences}</p>}
    {departments.error && <RequestFailure code={departments.error} requestId={departments.errorRequestId} language={language}
      message={departments.error === 'AUTH_FORBIDDEN' ? labels.referencesDenied : labels.referencesFailed} />}
    {(departments.error || incompleteReference) && referencesAllowed && <button data-activity="retry" type="button" className="control self-start" disabled={disabled || departments.loading || referencesLoading}
      onClick={() => { onReloadReferences?.(); departments.reload(); }}>{labels.retryReferences}</button>}
    {invalid && <p className="feedback feedback-error" role="alert" id="employee-form-error">{labels.invalidField} {labels[invalid]}</p>}
    {steps[step].map(group => <fieldset key={group} disabled={frozen} className="min-w-0 rounded-xl border border-line p-4">
      <legend className="px-2 font-bold">{labels[group]}</legend>
      {group === 'workerCosts' && <p id="employee-worker-costs-hint" className="field-hint mb-4">{labels.workerCostsHint}</p>}
      <div className="grid min-w-0 gap-5 sm:grid-cols-2">
        {employeeFieldKeys.filter(field => employeeFieldDefinitions[field].group === group && (!employee || field !== 'employmentStatus')).map(fieldControl)}
      </div>
      {group === 'employment' && (!employee ? <InitialLeave d={draft} language={language} permissions={permissions} invalid={initialError}
        change={values=>{setDraft(previous=>({...previous,...values}));setInitialError(false);setSavedNotice(false);}}/> :
        <p className="field-hint">{employee.leave && <>
          {messages[language].status} · {labels[employee.employmentStatus]} · {employee.leave.statusFrom??messages[language].unknown}<br/>
          {messages[language].weekly} · {employee.leave.currentRest?.days.map(day=>weekday(day,language)).join(' / ')??messages[language].unknown}<br/>
          {employee.leave.verified?messages[language].verified:messages[language].unknown}<br/>
        </>}{messages[language].legacy} {savedDraft && draft.annualLeaveOpeningBalance!==(employee.annualLeaveOpeningBalance??'') && <span>{messages[language].priorDraft} {draft.annualLeaveOpeningBalance}</span>}</p>)}
      {group === 'workerCosts' && <WorkerOperatingCostSummary fields={draft} labels={labels} idPrefix="employee-form" />}
    </fieldset>)}
    <div className="flex flex-wrap gap-3">
      {step > 0 && <button data-activity="previous" type="button" className="control" disabled={frozen} onClick={() => { setStep(step - 1); setSavedNotice(false); setInvalid(undefined); heading.current?.focus(); }}>{labels.previous}</button>}
      <button data-activity={step===2?"save":"next"} type="submit" className="primary-button" disabled={step === 2 ? formBlocked : frozen}>{pending ? labels.working : step === 2 ? labels.finalSave : labels.next}</button>
      <button data-activity="saveDraft" type="button" className="control" disabled={disabled || save.pending} onClick={() => void saveDraft()}>{save.pending ? labels.working : save.uncertain ? labels.draftRetry : labels.saveDraft}</button>
      <button data-activity="cancel" type="button" className="control" disabled={pending || save.pending} onClick={() => { if (!dirty || window.confirm(labels.confirmCancel)) onCancel(); }}>{labels.cancel}</button>
    </div>
  </form>;
}
