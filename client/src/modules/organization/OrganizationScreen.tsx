import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { useState } from 'react';
import type { Language } from '../../i18n/locale.ts';
import { NameForm } from './NameForm.tsx';
import { organizationMessages, organizationName } from './locale.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import type { OrganizationLabels } from './locale.ts';
import { useOrganization } from './useOrganization.ts';
import type { Branch, Department } from './useOrganization.ts';

type Action = { kind: 'createBranch' } | { kind: 'renameBranch'; branch: Branch }
  | { kind: 'createDepartment'; branch: Branch } | { kind: 'renameDepartment'; department: Department; branch: Branch };
function errorText(error: string, labels: OrganizationLabels) {
  const keys: Record<string, keyof OrganizationLabels> = {
    ORG_INVALID_INPUT: 'invalidInput', ORG_BRANCH_NOT_FOUND: 'branchNotFound', ORG_DEPARTMENT_NOT_FOUND: 'departmentNotFound',
    ORG_CONFLICT: 'conflict', ORG_OPERATION_CONFLICT: 'operationConflict', ORG_CLIENT_UPDATE_REQUIRED: 'clientUpdateRequired',
    ORG_UNAVAILABLE: 'requestFailed', ORG_UNCERTAIN: 'uncertain', ORG_REFRESH_FAILED: 'refreshFailed',
    AUTH_REQUIRED: 'sessionExpired', AUTH_FORBIDDEN: 'forbidden', AUTH_CSRF: 'csrfFailed', AUTH_RATE_LIMITED: 'rateLimited', AUTH_UNAVAILABLE: 'requestFailed',
  };
  return labels[keys[error] ?? 'requestFailed'];
}

export function OrganizationScreen({ language, canWrite, verificationPending, accessHandlers, foregroundActions }: {
  language: Language; canWrite: boolean; verificationPending: boolean; accessHandlers: AccessFailureHandlers;
  foregroundActions: { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
}) {
  const labels = organizationMessages[language];
  const organization = useOrganization(accessHandlers, foregroundActions);
  const [action, setAction] = useState<Action | null>(null);
  const { branches, departments, selectedBranch, loadingBranches, loadingDepartments, pending, error, notice, reviewRequired } = organization;
  const blocked = pending || verificationPending || loadingBranches || loadingDepartments;
  const writesBlocked = blocked || reviewRequired || !canWrite;
  const begin = (next: Action) => { organization.clearFeedback(); setAction(next); };
  const refresh = () => { setAction(null); void organization.refresh(); };
  const branchForm = action?.kind === 'createBranch' || action?.kind === 'renameBranch';
  const departmentForm = action?.kind === 'createDepartment' || action?.kind === 'renameDepartment';
  const form = action && canWrite ? (
    <NameForm key={action.kind === 'createBranch' ? 'create-branch' : action.kind === 'renameBranch' ? `branch-${action.branch.id}:${action.branch.version}` : action.kind === 'createDepartment' ? `new-department-${action.branch.id}` : `department-${action.department.id}:${action.department.version}`}
      title={action.kind === 'createBranch' ? labels.addBranch : action.kind === 'renameBranch' ? labels.renameBranch : action.kind === 'createDepartment' ? labels.addDepartment : labels.renameDepartment}
      fieldLabel={branchForm ? labels.branchName : labels.departmentName}
      fieldLabelEn={branchForm ? labels.branchNameEn : labels.departmentNameEn}
      initialName={action.kind === 'renameBranch' ? action.branch.name : action.kind === 'renameDepartment' ? action.department.name : ''}
      initialNameEn={action.kind === 'renameBranch' ? action.branch.nameEn : action.kind === 'renameDepartment' ? action.department.nameEn : ''}
      branchName={action.kind === 'createDepartment' || action.kind === 'renameDepartment' ? organizationName(action.branch, language) : undefined}
      labels={labels} disabled={writesBlocked} pending={pending} onCancel={() => setAction(null)}
      onSave={(name, nameEn) => action.kind === 'createBranch' ? organization.createBranch(name, nameEn)
        : action.kind === 'renameBranch' ? organization.renameBranch(action.branch, name, nameEn)
        : action.kind === 'createDepartment' ? organization.createDepartment(action.branch, name, nameEn)
        : organization.renameDepartment(action.department, name, nameEn)} />
  ) : null;
  return (
    <section className="w-full min-w-0" aria-labelledby="organization-heading">
      <h2 id="organization-heading" className="card-title">{labels.heading}</h2>
      <p className="card-description">{labels.description}</p>
      {!canWrite && <p className="mt-4 text-sm leading-7 text-muted">{labels.readOnly}</p>}
      {error && <RequestFailure message={errorText(error, labels)} code={error} requestId={organization.errorRequestId} language={language} />}
      {notice && <p className="feedback feedback-success" role="status">{labels[notice.kind]} {notice.name && <bdi className="break-words">{language === 'en' ? notice.nameEn ?? notice.name : notice.name}</bdi>}</p>}
      {reviewRequired && error !== 'ORG_CLIENT_UPDATE_REQUIRED'
        && <p className="mt-4 text-sm leading-7 text-muted" role="status">{labels.reviewRequired}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <button data-activity="refresh" type="button" className="control" disabled={blocked} onClick={refresh}>{labels.refresh}</button>
        {canWrite && <button data-activity="addBranch" type="button" className="primary-button" disabled={writesBlocked} onClick={() => begin({ kind: 'createBranch' })}>{labels.addBranch}</button>}
      </div>
      {branchForm && <div className="mt-6 max-w-2xl">{form}</div>}
      <div className="mt-7 grid min-w-0 gap-8 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <section className="min-w-0" aria-labelledby="organization-branches-heading">
          <h3 id="organization-branches-heading" className="text-lg font-bold">{labels.branches}</h3>
          <p className="mt-3 text-xs text-muted">{labels.page} {organization.branchPage.toLocaleString(language)}</p>
          {loadingBranches ? <p className="py-6 text-sm text-muted" role="status">{labels.loadingBranches}</p> : !branches.length ? <p className="py-6 text-sm text-muted">{labels.emptyBranches}</p> : (
            <ul className="mt-4 grid min-w-0 gap-3">{branches.map(branch => (
              <li key={branch.id} className="min-w-0 rounded-xl border border-line p-3">
                <button data-activity="select" type="button" className={`control w-full min-w-0 break-words text-start ${selectedBranch?.id === branch.id ? 'bg-brand/8' : ''}`} aria-pressed={selectedBranch?.id === branch.id} disabled={blocked} onClick={() => {
                  if (action?.kind === 'createDepartment' || action?.kind === 'renameDepartment'
                    || (action?.kind === 'renameBranch' && action.branch.id !== branch.id)) setAction(null);
                  organization.selectBranch(branch);
                }}><bdi>{organizationName(branch, language)}</bdi></button>
                {branch.nameEn?.trim()
                  ? <p className="mt-2 break-words text-xs text-muted"><bdi>{language === 'en' ? branch.name : branch.nameEn}</bdi></p>
                  : <p className="mt-2 text-xs leading-6 text-muted">{labels.translationMissing}</p>}
                {canWrite && <button data-activity="renameBranch" type="button" className="control mt-3 w-full text-sm" disabled={writesBlocked} onClick={() => begin({ kind: 'renameBranch', branch })}>{labels.renameBranch}</button>}
              </li>
            ))}</ul>
          )}
          <nav className="mt-4 flex flex-wrap justify-between gap-3" aria-label={labels.branches}>
            <button data-activity="previous" type="button" className="control" disabled={blocked || !organization.hasPreviousBranch} onClick={() => { setAction(null); organization.previousBranch(); }}>{labels.previous}</button>
            <button data-activity="next" type="button" className="control" disabled={blocked || !organization.hasNextBranch} onClick={() => { setAction(null); organization.nextBranch(); }}>{labels.next}</button>
          </nav>
        </section>
        <section className="min-w-0" aria-labelledby="organization-departments-heading">
          <h3 id="organization-departments-heading" className="text-lg font-bold">{labels.departments}</h3>
          {!selectedBranch ? <p className="py-6 text-sm text-muted">{labels.chooseBranch}</p> : <>
            <p className="mt-4 break-words text-sm leading-7">{labels.selectedBranch}: <strong><bdi>{organizationName(selectedBranch, language)}</bdi></strong></p>
            {!selectedBranch.nameEn?.trim() && <p className="mt-2 text-sm leading-7 text-muted">{labels.translationMissing}</p>}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              {canWrite && <div className="flex min-w-0 flex-wrap gap-3">
                <button data-activity="addDepartment" type="button" className="primary-button" disabled={writesBlocked} onClick={() => begin({ kind: 'createDepartment', branch: selectedBranch })}>{labels.addDepartment}</button>
                <button data-activity="renameBranch" type="button" className="control" disabled={writesBlocked} onClick={() => begin({ kind: 'renameBranch', branch: selectedBranch })}>{labels.renameBranch}</button>
              </div>}
              <p className="text-xs text-muted">{labels.page} {organization.departmentPage.toLocaleString(language)}</p>
            </div>
            {departmentForm && <div className="mt-5">{form}</div>}
            {loadingDepartments ? <p className="py-6 text-sm text-muted" role="status">{labels.loadingDepartments}</p> : !departments.length ? <p className="py-6 text-sm text-muted">{labels.emptyDepartments}</p> : (
              <ul className="mt-5 grid min-w-0 gap-3">{departments.map(department => (
                <li key={department.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-4">
                  <div className="min-w-0">
                    <bdi className="min-w-0 break-words text-sm font-semibold">{organizationName(department, language)}</bdi>
                    {department.nameEn?.trim()
                      ? <p className="mt-1 break-words text-xs text-muted"><bdi>{language === 'en' ? department.name : department.nameEn}</bdi></p>
                      : <p className="mt-1 text-xs leading-6 text-muted">{labels.translationMissing}</p>}
                  </div>
                  {canWrite && <button data-activity="renameDepartment" type="button" className="control text-sm" disabled={writesBlocked} onClick={() => begin({ kind: 'renameDepartment', department, branch: selectedBranch })}>{labels.renameDepartment}</button>}
                </li>
              ))}</ul>
            )}
            <nav className="mt-5 flex flex-wrap justify-between gap-3" aria-label={labels.departments}>
              <button data-activity="previous" type="button" className="control" disabled={blocked || !organization.hasPreviousDepartment} onClick={() => { setAction(null); organization.previousDepartment(); }}>{labels.previous}</button>
              <button data-activity="next" type="button" className="control" disabled={blocked || !organization.hasNextDepartment} onClick={() => { setAction(null); organization.nextDepartment(); }}>{labels.next}</button>
            </nav>
          </>}
        </section>
      </div>
    </section>
  );
}
