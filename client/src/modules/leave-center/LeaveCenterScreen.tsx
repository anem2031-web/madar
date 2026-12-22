import { navigate } from '../../app/navigation.ts';
import { configLabels } from '../leave-configuration/locale.ts';
import { useState } from 'react';
import type { LeaveTypeDefinition } from '../../../../shared/leave-center/contracts.ts';
import type { Language } from '../../i18n/locale.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import { LeavePolicyForm } from './LeavePolicyForm.tsx';
import { LeavePolicySummary } from './LeavePolicySummary.tsx';
import { leaveCenterMessages, leaveTypeName } from './locale.ts';
import type { LeaveCenterLabels } from './locale.ts';
import { useLeaveCenter } from './useLeaveCenter.ts';
import type { LeaveAttemptScope } from './pending-attempt.ts';

function errorText(error: string, labels: LeaveCenterLabels) {
  const keys: Record<string, keyof LeaveCenterLabels> = {
    LEAVE_CENTER_INVALID_INPUT: 'invalidInput', LEAVE_CENTER_NOT_FOUND: 'notFound', LEAVE_CENTER_CONFLICT: 'conflict',
    LEAVE_CENTER_OPERATION_CONFLICT: 'operationConflict', LEAVE_CENTER_UNAVAILABLE: 'requestFailed',
    LEAVE_CENTER_UNCERTAIN: 'uncertain', LEAVE_CENTER_REFRESH_FAILED: 'refreshFailed',
    AUTH_REQUIRED: 'sessionExpired', AUTH_FORBIDDEN: 'forbidden', AUTH_CSRF: 'csrfFailed', AUTH_RATE_LIMITED: 'rateLimited', AUTH_UNAVAILABLE: 'requestFailed',
  };
  return labels[keys[error] ?? 'requestFailed'];
}
export function LeavePolicyDetails({ definition, language }: { definition: LeaveTypeDefinition; language: Language }) {
  const labels = leaveCenterMessages[language];
  return <section className="min-w-0 rounded-2xl border border-line p-4 sm:p-6" aria-labelledby="leave-selected-heading">
    <h3 id="leave-selected-heading" className="break-words text-lg font-bold"><bdi>{leaveTypeName(definition, language)}</bdi></h3>
    <p className="mt-2 break-words text-sm text-muted"><bdi>{language === 'en' ? definition.name : definition.nameEn}</bdi></p>
    <p className="mt-3 text-sm font-semibold text-brand">{labels.draft}</p>
    <LeavePolicySummary policy={definition.policy} language={language} />
  </section>;
}
export function LeaveCenterScreen({ language, verificationPending, accessHandlers, foregroundActions, attemptScope, permissions = [] }: {
  language: Language; verificationPending: boolean; accessHandlers: AccessFailureHandlers;
  attemptScope: LeaveAttemptScope | null;
  permissions?: readonly string[];
  foregroundActions: { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
}) {
  const labels = leaveCenterMessages[language], center = useLeaveCenter(accessHandlers, foregroundActions, attemptScope);
  const [editor, setEditor] = useState<'create' | LeaveTypeDefinition | null>(null);
  const blocked = verificationPending || center.pending || center.loading || center.loadingDetails;
  const writesBlocked = blocked || center.reviewRequired || !!center.retryKind;
  return <section className="w-full min-w-0" aria-labelledby="leave-center-heading">
    <h2 id="leave-center-heading" className="card-title">{labels.heading}</h2>
    <p className="card-description">{permissions.includes('leave.types.create') ? labels.description : labels.browseDescription}</p>
    <p className="mt-5 rounded-xl border border-line bg-brand/5 p-4 text-sm leading-7" role="note">{labels.preparationNotice}</p>
    {center.error && <RequestFailure message={errorText(center.error, labels)} code={center.error} requestId={center.errorRequestId} language={language} />}
    {center.notice && <p className="feedback feedback-success" role="status">{labels[center.notice]}</p>}
    {center.reviewRequired && <p className="mt-4 text-sm leading-7 text-muted" role="status">{labels.reviewRequired}</p>}
    {center.retryKind && <div className="mt-4 grid justify-items-start gap-3"><p className="text-sm leading-7 text-muted">{labels.retryNotice}</p><button data-activity="retry" type="button" className="control" disabled={blocked} onClick={async () => { if (await center.retry()) setEditor(null); }}>{labels.retry}</button></div>}
    <div className="mt-5 flex flex-wrap gap-3">
      <button data-activity="refresh" type="button" className="control" disabled={blocked || !!center.retryKind} onClick={() => { setEditor(null); void center.refresh(); }}>{labels.refresh}</button>
      {permissions.includes('leave.annual.read') && <button data-activity="annualPolicy" type="button" className="control" disabled={blocked || !!center.retryKind}
        onClick={() => navigate('/leave-center/annual')}>{configLabels[language].annual}</button>}
      {permissions.includes('leave.routing.manage') && <button data-activity="leaveRouting" type="button" className="control" disabled={blocked || !!center.retryKind}
        onClick={() => navigate('/settings/leave')}>{configLabels[language].routing}</button>}
      {permissions.includes('leave.types.create') && <button data-activity="add" type="button" className="primary-button" disabled={writesBlocked} onClick={() => { center.clearFeedback(); setEditor('create'); }}>{labels.add}</button>}
    </div>
    <div className="mt-7 grid min-w-0 gap-8 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <section className="min-w-0" aria-labelledby="leave-list-heading">
        <h3 id="leave-list-heading" className="text-lg font-bold">{labels.list}</h3>
        <p className="mt-3 text-xs text-muted">{labels.page} {center.page.toLocaleString(language)}</p>
        {center.loading ? <p className="py-6 text-sm text-muted" role="status">{labels.loading}</p> : !center.leaveTypes.length ? <p className="py-6 text-sm text-muted">{labels.empty}</p> :
          <ul className="mt-4 grid min-w-0 gap-3">{center.leaveTypes.map(value => <li className="min-w-0" key={value.id}><button data-activity="details" type="button" className={`control grid w-full min-w-0 gap-2 p-3 text-start ${center.selected?.id === value.id ? 'bg-brand/8' : ''}`} aria-pressed={center.selected?.id === value.id} disabled={blocked || !!center.retryKind} onClick={() => { setEditor(null); center.select(value.id); }}>
            <bdi className="break-words text-sm font-semibold">{leaveTypeName(value, language)}</bdi><span className="text-xs text-muted">{labels.draft}</span>
          </button></li>)}</ul>}
        <nav className="mt-4 flex flex-wrap justify-between gap-3" aria-label={labels.list}>
          <button data-activity="previous" type="button" className="control" disabled={blocked || !!center.retryKind || !center.hasPrevious} onClick={() => { setEditor(null); center.previous(); }}>{labels.previous}</button>
          <button data-activity="next" type="button" className="control" disabled={blocked || !!center.retryKind || !center.hasNext} onClick={() => { setEditor(null); center.next(); }}>{labels.next}</button>
        </nav>
      </section>
      <div className="min-w-0">
        {editor ? <LeavePolicyForm key={editor === 'create' ? 'create' : `${editor.id}:${editor.version}`} definition={editor === 'create' ? undefined : editor} labels={labels}
          workerPreview={{ language, accessHandlers, allowed: permissions.includes('employees.read') }}
          disabled={writesBlocked} pending={center.pending} onCancel={() => setEditor(null)} onSave={async fields => {
            const saved = editor === 'create' ? await center.create(fields) : await center.update(editor, fields);
            if (saved) setEditor(null); return saved;
          }} /> : center.loadingDetails ? <p role="status" className="py-6 text-sm text-muted">{labels.loadingDetails}</p> : center.selected ? <>
            <LeavePolicyDetails definition={center.selected} language={language} />
            {permissions.includes('leave.types.update') && <button data-activity="edit" type="button" className="primary-button mt-4" disabled={writesBlocked} onClick={() => { center.clearFeedback(); setEditor(center.selected); }}>{labels.edit}</button>}
          </> : <p className="py-6 text-sm text-muted">{labels.select}</p>}
      </div>
    </div>
  </section>;
}
