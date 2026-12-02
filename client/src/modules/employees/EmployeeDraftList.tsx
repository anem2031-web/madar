import { useEffect, useRef, useState } from 'react';
import type { EmployeeDraftSummary } from '../../../../shared/employees/drafts.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import type { EmployeeLabels } from './locale.ts';

export type OpenEmployeeDraft = Awaited<ReturnType<typeof trpc.employees.draftsOpen.query>>;
export function EmployeeDraftList({ labels, disabled, access, onOpen }: { labels: EmployeeLabels; disabled: boolean;
  access: AccessFailureHandlers; onOpen: (value: OpenEmployeeDraft) => void }) {
  const [rows, setRows] = useState<EmployeeDraftSummary[]>([]), [next, setNext] = useState<string>(), [cursor, setCursor] = useState<string>();
  const [history, setHistory] = useState<(string | undefined)[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const alive = useRef(true), running = useRef(false), controller = useRef<AbortController | null>(null), accessRef = useRef(access);
  accessRef.current = access;
  async function run<T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    if (running.current) return; running.current = true; setBusy(true); setError(false);
    const abort = new AbortController(); controller.current = abort; const timer = window.setTimeout(() => abort.abort(), 15_000);
    try { const value = await work(abort.signal); if (alive.current) return value; }
    catch (failure) { if (alive.current) {
      setError(true); setRows([]);
      const code = readRequestFailure(failure, new Set(['AUTH_FORBIDDEN', 'AUTH_REQUIRED', 'AUTH_CSRF']), 'EMPLOYEES_UNAVAILABLE').code;
      if (code === 'AUTH_FORBIDDEN') accessRef.current.onActionForbidden();
      if (code === 'AUTH_REQUIRED' || code === 'AUTH_CSRF') accessRef.current.onSessionInvalid();
    } } finally { window.clearTimeout(timer); running.current = false; if (alive.current) setBusy(false); }
  }
  async function load(after?: string, previous: (string | undefined)[] = []) {
    const result = await run(signal => trpc.employees.draftsList.query(after ? { cursor: after } : {}, { signal }));
    if (result) { setRows(result.drafts); setNext(result.nextCursor); setCursor(after); setHistory(previous); }
  }
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; controller.current?.abort(); }; }, []);
  return <section className="mt-5 rounded-xl border border-line p-4" aria-label={labels.drafts}>
    <h3 className="font-bold">{labels.drafts}</h3><p className="field-hint">{labels.draftsPrivate}</p>
    {error && <p role="alert" className="feedback feedback-error">{labels.draftsFailed}</p>}
    <button type="button" className="control" disabled={disabled || busy} onClick={() => void load()}>{labels.refresh}</button>
    {busy ? <p role="status">{labels.loading}</p> : !rows.length ? <p>{labels.noDrafts}</p> : <ul className="grid gap-3 mt-4">{rows.map(row =>
      <li key={row.id} className="min-w-0 rounded-xl border border-line p-3">
        <p>{row.employeeId ? labels.edit : labels.add} · {labels.step} {row.step + 1}/3</p>
        <p className="field-hint break-all"><bdi>{row.id}</bdi> · <bdi>{row.updatedAt} UTC</bdi></p>
        <button type="button" className="control" disabled={disabled || busy} onClick={() => void run(signal =>
          trpc.employees.draftsOpen.query({ draftId: row.id }, { signal })).then(value => { if (value) onOpen(value); })}>{labels.resumeDraft}</button>
      </li>)}</ul>}
    <div className="mt-4 flex gap-3"><button className="control" disabled={disabled || busy || !history.length}
      onClick={() => void load(history.at(-1), history.slice(0, -1))}>{labels.previous}</button>
      <button className="control" disabled={disabled || busy || !next} onClick={() => void load(next, [...history, cursor])}>{labels.next}</button></div>
  </section>;
}
