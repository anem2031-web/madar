import { EmployeeDraftList } from './EmployeeDraftList.tsx';
import type { OpenEmployeeDraft } from './EmployeeDraftList.tsx';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Employee, EmployeeStatus } from '../../../../shared/employees/contracts.ts';
import type { Language } from '../../i18n/locale.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import { employeeErrorText, employeeMessages } from './locale.ts';
import { useEmployees } from './useEmployees.ts';
import type { EmployeeForeground } from './useEmployees.ts';
import { EmployeeForm } from './EmployeeForm.tsx';
import { EmployeeDetails } from './EmployeeDetails.tsx';
import { employeeDateLabel, employeeLocalized } from './form-data.ts';
import { useEmployeeBranches, useEmployeeDepartments } from './references.ts';

type Editor = { kind: 'create'; savedDraft?: OpenEmployeeDraft } | { kind: 'update'; employee: Employee; savedDraft?: OpenEmployeeDraft } | { kind: 'status'; employee: Employee };
type FilterDraft = { q: string; branchId: string; departmentId: string; employmentStatus: '' | EmployeeStatus };
const blankFilters = (): FilterDraft => ({ q: '', branchId: '', departmentId: '', employmentStatus: '' });

export function EmployeesScreen({ language, permissions, verificationPending, accessHandlers, foregroundActions }: {
  language: Language; permissions: readonly string[]; verificationPending: boolean; accessHandlers: AccessFailureHandlers; foregroundActions: EmployeeForeground;
}) {
  const labels = employeeMessages[language];
  const employees = useEmployees(accessHandlers, foregroundActions);
  const [editor, setEditor] = useState<Editor | null>(null), [filters, setFilters] = useState<FilterDraft>(blankFilters);
  useEffect(() => { if (employees.accessInvalid) { setEditor(null); setFilters(blankFilters()); } }, [employees.accessInvalid]);
  const [showDrafts, setShowDrafts] = useState(false), [draftDeleteLocked, setDraftDeleteLocked] = useState(false);
  const referencesAllowed = permissions.includes('organization.read');
  const branches = useEmployeeBranches(referencesAllowed, accessHandlers);
  const departments = useEmployeeDepartments(filters.branchId, referencesAllowed, accessHandlers);
  const canCreate = permissions.includes('employees.create'), canUpdate = permissions.includes('employees.update'), canStatus = permissions.includes('employees.change_status');
  const pageBlocked = employees.pending || verificationPending || employees.loading || employees.loadingDetails;
  const blocked = pageBlocked || draftDeleteLocked;
  const writeReviewRequired = employees.reviewRequired || !!employees.retryKind || employees.clientUpdateRequired;
  const writesBlocked = blocked || writeReviewRequired;
  const canRetry = employees.retryKind === 'create' ? canCreate : employees.retryKind === 'update' ? canUpdate : canStatus;
  const begin = (action: Editor) => { employees.clearFeedback(); setEditor(action); };
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (blocked) return;
    if (!employees.retryKind) setEditor(null);
    const q = filters.q.trim();
    employees.applyFilters({ ...(q ? { q } : {}), ...(filters.branchId ? { branchId: filters.branchId } : {}),
      ...(filters.branchId && filters.departmentId ? { departmentId: filters.departmentId } : {}),
      ...(filters.employmentStatus ? { employmentStatus: filters.employmentStatus } : {}) });
  }
  const editorAllowed = editor?.kind === 'create' ? canCreate : editor?.kind === 'update' ? canUpdate : canStatus;
  return <section className="w-full min-w-0" aria-labelledby="employees-heading">
    <h2 id="employees-heading" className="card-title">{labels.heading}</h2><p className="card-description">{labels.description}</p>
    {employees.error && <RequestFailure code={employees.error} requestId={employees.errorRequestId} language={language} message={employeeErrorText(employees.error, labels)} />}
    {employees.notice && <p className="feedback feedback-success" role="status">{labels[employees.notice]}</p>}
    {employees.reviewRequired && !employees.clientUpdateRequired && <p className="mt-4 text-sm leading-7 text-muted" role="status">{labels.reviewRequired}</p>}
    {employees.clientUpdateRequired && <div className="mt-4 min-w-0 rounded-xl border border-line p-4">
      <p role="status" className="text-sm leading-7">{labels.clientUpdateRequired}</p>
      <button type="button" className="control mt-3" disabled={employees.pending} onClick={() => window.location.reload()}>{labels.reloadPage}</button>
    </div>}
    {employees.retryKind && <div className="mt-5 min-w-0 rounded-xl border border-line p-4">
      <p className="text-sm leading-7">{labels.retryHeld}</p><p className="field-hint mt-2">{labels.retryHint}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="control" disabled={blocked || employees.reviewRequired || !canRetry} onClick={() => { void employees.retry().then(saved => { if (saved) setEditor(null); }); }}>{labels.retrySame}</button>
        <button type="button" className="control" disabled={blocked || employees.reviewRequired} onClick={() => { employees.discardAttempt(); setEditor(null); }}>{labels.discardAttempt}</button>
      </div>
    </div>}
    <div className="mt-5 flex flex-wrap gap-3">
      <button type="button" className="control" disabled={blocked || !!editor} onClick={() => { if (!employees.retryKind) setEditor(null); void employees.refresh(); }}>{labels.refresh}</button>
      {canCreate && <button type="button" className="primary-button" disabled={writesBlocked || !!editor} onClick={() => begin({ kind: 'create' })}>{labels.add}</button>}
      {(canCreate || canUpdate) && <button type="button" className="control" disabled={blocked || !!editor} onClick={() => setShowDrafts(value => !value)}>{labels.drafts}</button>}
    </div>
    {showDrafts && !editor && !employees.accessInvalid && <EmployeeDraftList labels={labels} disabled={pageBlocked || writeReviewRequired} access={accessHandlers}
      foregroundActions={foregroundActions} canCreate={canCreate} canUpdate={canUpdate} onMutationLockChange={setDraftDeleteLocked} onOpen={value => {
      if (value.draft.employeeId && value.employee && canUpdate) begin({ kind: 'update', employee: { ...value.employee, version: value.draft.baseEmployeeVersion! }, savedDraft: value });
      else if (!value.draft.employeeId && canCreate) begin({ kind: 'create', savedDraft: value });
    }} />}
    {branches.error && <RequestFailure code={branches.error} requestId={branches.errorRequestId} language={language}
      message={branches.error === 'AUTH_FORBIDDEN' ? labels.referencesDenied : labels.referencesFailed} />}
    {branches.error && <button type="button" className="control mt-3" disabled={blocked || branches.loading} onClick={branches.reload}>{labels.retryReferences}</button>}
    {editor && !employees.accessInvalid && editor.kind !== 'status' && editorAllowed && <EmployeeForm key={editor.savedDraft?.draft.id ?? (editor.kind === 'create' ? 'create' : `${editor.employee.id}:${editor.employee.version}`)}
      savedDraft={editor.savedDraft} foregroundActions={foregroundActions} employee={editor.kind === 'update' ? editor.employee : undefined} branches={branches.rows} referencesAllowed={referencesAllowed}
      referencesLoading={branches.loading} referencesFailed={!!branches.error} language={language} labels={labels} disabled={writesBlocked}
      pending={employees.pending} accessHandlers={accessHandlers} onCancel={() => setEditor(null)} onCreate={employees.create} onReloadReferences={branches.reload}
      onUpdate={(fields, draft) => editor.kind === 'update' ? employees.update(editor.employee, fields, draft) : Promise.resolve(false)} />}
    <div inert={!!editor && editor.kind !== 'status' || undefined}><form aria-label={labels.filters} className="mt-7 grid min-w-0 gap-4 rounded-2xl border border-line p-4 sm:grid-cols-2 lg:grid-cols-4" onSubmit={apply}>
      <label className="field min-w-0" htmlFor="employee-search"><span>{labels.search}</span><input id="employee-search" name="q" type="search" value={filters.q} maxLength={200}
        onChange={event => setFilters(previous => ({ ...previous, q: event.target.value }))} disabled={blocked} placeholder={labels.searchHint} /></label>
      <label className="field min-w-0" htmlFor="employee-filter-branch"><span>{labels.branchId}</span>
        <select id="employee-filter-branch" value={filters.branchId} disabled={blocked || !referencesAllowed || branches.loading || !!branches.error}
          onChange={event => setFilters(previous => ({ ...previous, branchId: event.target.value, departmentId: '' }))}>
          <option value="">{labels.all}</option>{branches.rows.map(branch => <option key={branch.id} value={branch.id}>{employeeLocalized(branch.name, branch.nameEn, language)}</option>)}
        </select></label>
      <label className="field min-w-0" htmlFor="employee-filter-department"><span>{labels.departmentId}</span>
        <select id="employee-filter-department" value={filters.departmentId} disabled={blocked || !referencesAllowed || !filters.branchId || departments.loading || !!departments.error}
          onChange={event => setFilters(previous => ({ ...previous, departmentId: event.target.value }))}>
          <option value="">{labels.all}</option>{departments.rows.filter(department => department.branchId === filters.branchId)
            .map(department => <option key={department.id} value={department.id}>{employeeLocalized(department.name, department.nameEn, language)}</option>)}
        </select></label>
      <label className="field min-w-0" htmlFor="employee-filter-status"><span>{labels.employmentStatus}</span>
        <select id="employee-filter-status" value={filters.employmentStatus} disabled={blocked} onChange={event => setFilters(previous => ({ ...previous,
          employmentStatus: event.target.value === 'active' || event.target.value === 'inactive' ? event.target.value : '' }))}>
          <option value="">{labels.all}</option><option value="active">{labels.active}</option><option value="inactive">{labels.inactive}</option>
        </select></label>
      <div className="flex flex-wrap gap-3 sm:col-span-2 lg:col-span-4"><button className="primary-button" type="submit" disabled={blocked}>{labels.applyFilters}</button>
        <button className="control" type="button" disabled={blocked} onClick={() => { setFilters(blankFilters()); if (!employees.retryKind) setEditor(null); employees.applyFilters({}); }}>{labels.clearFilters}</button></div>
      {!referencesAllowed && <p className="field-hint sm:col-span-2 lg:col-span-4">{labels.referencesDenied}</p>}
      {departments.error && <p className="field-hint sm:col-span-2 lg:col-span-4" role="alert">{labels.referencesFailed}</p>}
    </form>
    <p className="mt-5 text-xs text-muted">{labels.page} {employees.page.toLocaleString(language)}</p>
    {employees.loading ? <p className="py-6 text-sm text-muted" role="status">{labels.loading}</p> : !employees.employees.length
      ? <p className="py-6 text-sm text-muted">{labels.empty}</p> : <div className="mt-4 min-w-0 overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[48rem] text-start text-sm"><caption className="sr-only">{labels.list}</caption>
          <thead className="border-b border-line bg-slate-50"><tr>{(['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn', 'employmentStatus'] as const)
            .map(field => <th scope="col" key={field} className="p-4 text-start font-semibold">{field === 'fullName' ? labels.employeeName : field === 'jobTitle' ? labels.jobTitleDisplay : labels[field]}</th>)}<th scope="col" className="p-4 text-start font-semibold">{labels.profile}</th></tr></thead>
          <tbody>{employees.employees.map(employee => <tr key={employee.id} className="border-b border-line last:border-b-0">
            <td className="p-4"><bdi>{employee.employeeNumber}</bdi></td><td className="p-4"><bdi>{employeeLocalized(employee.fullName, employee.fullNameEn, language)}</bdi></td>
            <td className="p-4"><bdi>{employeeLocalized(employee.branchName, employee.branchNameEn, language)}</bdi></td><td className="p-4"><bdi>{employeeLocalized(employee.departmentName, employee.departmentNameEn, language)}</bdi></td>
            <td className="p-4"><bdi>{employeeLocalized(employee.jobTitle, employee.jobTitleEn, language)}</bdi></td><td className="p-4">{employeeDateLabel(employee.joinedOn, language)}</td>
            <td className="p-4">{labels[employee.employmentStatus]}</td><td className="p-4"><button type="button" className="control whitespace-nowrap" disabled={blocked}
              onClick={() => { if (!employees.retryKind) setEditor(null); employees.select(employee.id); }}>{labels.details}</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
    <nav className="mt-5 flex flex-wrap justify-between gap-3" aria-label={labels.list}>
      <button type="button" className="control" disabled={blocked || !employees.hasPrevious} onClick={() => { if (!employees.retryKind) setEditor(null); employees.previous(); }}>{labels.previous}</button>
      <button type="button" className="control" disabled={blocked || !employees.hasNext} onClick={() => { if (!employees.retryKind) setEditor(null); employees.next(); }}>{labels.next}</button>
    </nav>
    {employees.loadingDetails && <p role="status" className="py-6 text-sm text-muted">{labels.loadingDetails}</p>}
    {employees.selected && <section className="mt-8 min-w-0 rounded-2xl border border-line p-4 sm:p-6" aria-labelledby="employee-detail-heading">
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 id="employee-detail-heading" className="text-lg font-bold">{labels.profile}: <bdi>{employeeLocalized(employees.selected.fullName, employees.selected.fullNameEn, language)}</bdi></h3>
        <button type="button" className="control" disabled={blocked} onClick={() => { if (!employees.retryKind) setEditor(null); employees.close(); }}>{labels.close}</button></div>
      <EmployeeDetails employee={employees.selected} language={language} labels={labels} />
      <div className="mt-5 flex flex-wrap gap-3">
        {canUpdate && <button type="button" className="control" disabled={writesBlocked} onClick={() => begin({ kind: 'update', employee: employees.selected! })}>{labels.edit}</button>}
        {canStatus && <button type="button" className="control" disabled={writesBlocked} onClick={() => begin({ kind: 'status', employee: employees.selected! })}>{labels.changeStatus}</button>}
      </div>
      {editor?.kind === 'status' && canStatus && <EmployeeStatusForm key={`${editor.employee.id}:${editor.employee.version}`} initialStatus={editor.employee.employmentStatus}
        labels={labels} disabled={writesBlocked} pending={employees.pending} onCancel={() => setEditor(null)} onSave={value => employees.changeStatus(editor.employee, value)} />}
    </section>}</div>
  </section>;
}

function EmployeeStatusForm({ initialStatus, labels, disabled, pending, onSave, onCancel }: { initialStatus: EmployeeStatus;
  labels: typeof employeeMessages.ar; disabled: boolean; pending: boolean; onSave: (value: EmployeeStatus) => Promise<boolean>; onCancel: () => void }) {
  const [value, setValue] = useState<EmployeeStatus>(initialStatus);
  return <form className="auth-form mt-5 max-w-xl rounded-xl border border-line p-4" aria-label={labels.changeStatus} onSubmit={event => {
    event.preventDefault(); if (!disabled) void onSave(value).then(saved => { if (saved) onCancel(); });
  }}><p className="field-hint">{labels.statusDescription}</p><label className="field" htmlFor="employee-new-status"><span>{labels.newStatus}</span>
      <select id="employee-new-status" value={value} disabled={disabled} onChange={event => setValue(event.target.value === 'inactive' ? 'inactive' : 'active')}>
        <option value="active">{labels.active}</option><option value="inactive">{labels.inactive}</option>
      </select></label><div className="flex flex-wrap gap-3"><button className="primary-button" type="submit" disabled={disabled}>{pending ? labels.working : labels.applyStatus}</button>
      <button className="control" type="button" disabled={pending} onClick={onCancel}>{labels.cancel}</button></div></form>;
}
