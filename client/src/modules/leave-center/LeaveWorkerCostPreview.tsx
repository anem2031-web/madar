import { useEffect, useRef, useState } from 'react';
import type { Employee, EmployeeSummary } from '../../../../shared/employees/contracts.ts';
import type { WorkerOperatingCostInputs } from '../../../../shared/employees/operating-costs.ts';
import type { LeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import { calculateLeaveWorkerDailyCost } from '../../../../shared/leave-center/worker-costs.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import { RequestFailure } from '../../components/feedback/RequestFailure.tsx';
import type { Language } from '../../i18n/locale.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { employeeLocalized } from '../employees/form-data.ts';
import type { LeaveCenterLabels } from './locale.ts';

const failures = new Set(['AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'AUTH_UNAVAILABLE', 'AUTH_RATE_LIMITED',
  'EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_NOT_FOUND', 'EMPLOYEES_UNAVAILABLE']);

export function LeaveWorkerCostAmounts({ policy, employee, labels }: {
  policy: LeavePolicy; employee: WorkerOperatingCostInputs; labels: LeaveCenterLabels;
}) {
  function value(occurrence: 'initial' | 'repeat') {
    if (occurrence === 'repeat' && policy.repeatDeductionPercentage === null) return labels.costsNotConfigured;
    try {
      const result = calculateLeaveWorkerDailyCost(policy, employee, occurrence);
      return result.status === 'excluded' ? labels.costsExcluded : result.status === 'incomplete' ? labels.costsMissing : <bdi dir="ltr">{result.dailyCost}</bdi>;
    } catch { return labels.costsInvalid; }
  }
  return <dl className="mt-4 grid min-w-0 gap-4 text-sm" aria-live="polite">
    <div><dt className="font-semibold">{labels.costsPreviewInitial}</dt><dd className="mt-2 break-words">{value('initial')}</dd></div>
    <div><dt className="font-semibold">{labels.costsPreviewRepeat}</dt><dd className="mt-2 break-words">{value('repeat')}</dd></div>
  </dl>;
}

export function LeaveWorkerCostPreview({ allowed, ...props }: {
  allowed: boolean; policy: LeavePolicy; labels: LeaveCenterLabels; language: Language; accessHandlers: AccessFailureHandlers;
}) {
  return allowed ? <AllowedWorkerCostPreview {...props} /> : <p className="field-hint">{props.labels.costsPreviewDenied}</p>;
}

function AllowedWorkerCostPreview({ policy, labels, language, accessHandlers }: {
  policy: LeavePolicy; labels: LeaveCenterLabels; language: Language; accessHandlers: AccessFailureHandlers;
}) {
  const [query, setQuery] = useState(''), [rows, setRows] = useState<EmployeeSummary[]>([]);
  const [employee, setEmployee] = useState<Employee | null>(null), [employeeId, setEmployeeId] = useState('');
  const [loading, setLoading] = useState(false), [searched, setSearched] = useState(false), [denied, setDenied] = useState(false);
  const [error, setError] = useState<{ code: string; requestId?: string } | null>(null);
  const mounted = useRef(true), busy = useRef(false), generation = useRef(0), controller = useRef<AbortController | null>(null);
  const handlers = useRef(accessHandlers); handlers.current = accessHandlers;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++generation.current; controller.current?.abort(); }; }, []);

  async function load(work: (signal: AbortSignal) => Promise<void>) {
    if (busy.current || denied) return;
    busy.current = true; setLoading(true); setError(null);
    const current = ++generation.current, abort = new AbortController(); controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try { await work(abort.signal); }
    catch (failure) {
      if (!mounted.current || current !== generation.current) return;
      const reason = readRequestFailure(failure, failures, 'EMPLOYEES_UNAVAILABLE');
      setEmployee(null); setEmployeeId(''); setError(reason);
      if (reason.code === 'AUTH_FORBIDDEN' || reason.code === 'AUTH_REQUIRED' || reason.code === 'AUTH_CSRF') {
        setRows([]); setDenied(true);
        if (reason.code === 'AUTH_FORBIDDEN') handlers.current.onActionForbidden(); else handlers.current.onSessionInvalid();
      }
    } finally {
      window.clearTimeout(timer);
      if (mounted.current && current === generation.current) { busy.current = false; controller.current = null; setLoading(false); }
    }
  }
  async function search() {
    if (busy.current || denied) return;
    setEmployee(null); setEmployeeId(''); setRows([]); setSearched(false);
    await load(async signal => {
      const result = await trpc.employees.list.query({ q: query.trim() || undefined }, { signal });
      if (!mounted.current || signal.aborted) return;
      setRows(result.employees); setSearched(true);
    });
  }
  async function select(id: string) {
    if (busy.current || denied) return;
    setEmployee(null); setEmployeeId(id); setError(null);
    if (!id) return;
    await load(async signal => {
      const result = await trpc.employees.detail.query({ employeeId: id }, { signal });
      if (mounted.current && !signal.aborted) setEmployee(result.employee);
    });
  }
  return <section className="min-w-0 rounded-xl border border-line bg-paper p-4" aria-labelledby="leave-cost-preview-heading" aria-busy={loading}>
    <h4 id="leave-cost-preview-heading" className="font-bold">{labels.costsPreview}</h4>
    <p className="field-hint mt-2">{labels.costsPreviewHint}</p>
    <div className="mt-4 grid min-w-0 gap-3">
      <label className="field" htmlFor="leave-cost-employee-search"><span>{labels.costsEmployeeSearch}</span>
        <input id="leave-cost-employee-search" value={query} maxLength={100} autoComplete="off" dir="auto" disabled={loading || denied}
          onChange={event => { setQuery(event.target.value); setRows([]); setEmployee(null); setEmployeeId(''); setSearched(false); setError(null); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }} />
      </label>
      <button data-activity="search" type="button" className="control justify-self-start" disabled={loading || denied} onClick={() => void search()}>{labels.costsSearch}</button>
      {searched && <><p className="field-hint">{rows.length ? labels.costsResultsHint : labels.costsNoEmployees}</p>
        {!!rows.length && <label className="field" htmlFor="leave-cost-employee"><span>{labels.costsEmployee}</span>
          <select id="leave-cost-employee" value={employeeId} disabled={loading || denied} onChange={event => void select(event.target.value)}>
            <option value="">{labels.costsChooseEmployee}</option>
            {rows.map(row => <option key={row.id} value={row.id}>{row.employeeNumber} — {employeeLocalized(row.fullName, row.fullNameEn, language)}</option>)}
          </select>
        </label>}
      </>}
      {loading && <p className="field-hint" role="status">{labels.costsLoading}</p>}
      {error && <RequestFailure message={labels.costsLoadFailed} code={error.code} requestId={error.requestId} language={language} />}
      {employee && <LeaveWorkerCostAmounts policy={policy} employee={employee} labels={labels} />}
    </div>
  </section>;
}
