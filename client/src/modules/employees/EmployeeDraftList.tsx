import { useEffect, useId, useRef, useState } from 'react';
import type { EmployeeDraftSummary } from '../../../../shared/employees/drafts.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import { employeeErrorText } from './locale.ts';
import type { EmployeeLabels } from './locale.ts';
import type { EmployeeForeground } from './useEmployees.ts';
import { useDraftDelete } from './useDraftDelete.ts';

export type OpenEmployeeDraft = Awaited<ReturnType<typeof trpc.employees.draftsOpen.query>>;

export function EmployeeDraftDeleteConfirmation({ labels, draft, onCancel, onConfirm }: {
  labels: EmployeeLabels; draft: EmployeeDraftSummary; onCancel: () => void; onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => {
    const element = dialog.current, previous = document.activeElement;
    element?.showModal(); cancel.current?.focus();
    return () => { element?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
    className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-2xl border border-line bg-white p-5 text-ink shadow-xl backdrop:bg-slate-950/40"
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h3 id={`${id}-title`} className="text-lg font-bold">{labels.deleteDraft}</h3>
    <p id={`${id}-description`} className="mt-3 text-sm leading-7">{labels.draftDeleteConfirm}</p>
    <p className="mt-3 text-sm">{draft.employeeId ? labels.edit : labels.add} · {labels.step} {draft.step + 1}/3</p>
    <p className="field-hint break-all"><bdi>{draft.id}</bdi></p>
    <div className="mt-5 flex flex-wrap gap-3">
      <button data-activity="cancel" ref={cancel} type="button" className="control" onClick={onCancel}>{labels.cancel}</button>
      <button data-activity="confirmDelete" type="button" className="control border-red-700 text-red-700" onClick={onConfirm}>{labels.draftDeletePermanently}</button>
    </div>
  </dialog>;
}

export function EmployeeDraftRows({ rows, labels, disabled, canCreate, canUpdate, onOpen, onDelete }: {
  rows: EmployeeDraftSummary[]; labels: EmployeeLabels; disabled: boolean; canCreate: boolean; canUpdate: boolean;
  onOpen: (row: EmployeeDraftSummary) => void; onDelete: (row: EmployeeDraftSummary) => void;
}) {
  return <ul className="mt-4 grid gap-3">{rows.map(row => {
    const allowed = row.employeeId ? canUpdate : canCreate;
    return <li key={row.id} className="min-w-0 rounded-xl border border-line p-3">
      <p>{row.employeeId ? labels.edit : labels.add} · {labels.step} {row.step + 1}/3</p>
      <p className="field-hint break-all"><bdi>{row.id}</bdi> · <bdi>{row.updatedAt} UTC</bdi></p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button data-activity="resumeDraft" type="button" className="control" disabled={disabled || !allowed} onClick={() => onOpen(row)}>{labels.resumeDraft}</button>
        <button data-activity="deleteDraft" type="button" className="control text-red-700" disabled={disabled || !allowed} onClick={() => onDelete(row)}>{labels.deleteDraft}</button>
      </div>
    </li>;
  })}</ul>;
}

export function EmployeeDraftList({ labels, disabled, access, foregroundActions, canCreate, canUpdate, onMutationLockChange, onOpen }: {
  labels: EmployeeLabels; disabled: boolean; access: AccessFailureHandlers; foregroundActions: EmployeeForeground;
  canCreate: boolean; canUpdate: boolean; onMutationLockChange: (locked: boolean) => void;
  onOpen: (value: OpenEmployeeDraft) => void;
}) {
  const [rows, setRows] = useState<EmployeeDraftSummary[]>([]), [next, setNext] = useState<string>(), [cursor, setCursor] = useState<string>();
  const [history, setHistory] = useState<(string | undefined)[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [confirmation, setConfirmation] = useState<EmployeeDraftSummary | null>(null), [deleted, setDeleted] = useState(false);
  const alive = useRef(true), running = useRef(false), controller = useRef<AbortController | null>(null), accessRef = useRef(access);
  const deletion = useDraftDelete(access, foregroundActions);
  const locked = deletion.pending || deletion.uncertain;
  const blocked = disabled || busy || locked || !!confirmation;
  accessRef.current = access;
  useEffect(() => { onMutationLockChange(locked); return () => onMutationLockChange(false); }, [locked, onMutationLockChange]);

  async function run<T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    if (running.current) return;
    running.current = true; setBusy(true); setError(false);
    const abort = new AbortController(); controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try { const value = await work(abort.signal); if (alive.current) return value; }
    catch (failure) {
      if (alive.current) {
        setError(true); setRows([]);
        const code = readRequestFailure(failure, new Set(['AUTH_FORBIDDEN', 'AUTH_REQUIRED', 'AUTH_CSRF']), 'EMPLOYEES_UNAVAILABLE').code;
        if (code === 'AUTH_FORBIDDEN') accessRef.current.onActionForbidden();
        if (code === 'AUTH_REQUIRED' || code === 'AUTH_CSRF') accessRef.current.onSessionInvalid();
      }
    } finally { window.clearTimeout(timer); running.current = false; if (alive.current) setBusy(false); }
  }
  async function load(after?: string, previous: (string | undefined)[] = []) {
    const page = await run(async signal => {
      let current = after; const earlier = [...previous];
      for (;;) {
        const result = await trpc.employees.draftsList.query(current ? { cursor: current } : {}, { signal });
        if (result.drafts.length || !earlier.length) return { ...result, current, earlier };
        current = earlier.pop();
      }
    });
    if (page) {
      setRows(page.drafts); setNext(page.nextCursor); setCursor(page.current); setHistory(page.earlier);
      deletion.reviewed();
    }
  }
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; controller.current?.abort(); }; }, []);
  async function remove() {
    const row = confirmation;
    if (!row || disabled || busy || locked) return;
    setConfirmation(null); setDeleted(false);
    if (await deletion.remove(row)) { if (alive.current) { setDeleted(true); await load(cursor, history); } }
  }
  async function retry() {
    if (disabled || busy || deletion.pending) return;
    if (await deletion.retry()) { if (alive.current) { setDeleted(true); await load(cursor, history); } }
  }
  const deleteError = deletion.error === 'EMPLOYEES_DRAFT_CONFLICT' ? labels.draftDeleteConflict : deletion.error
    ? employeeErrorText(deletion.error, labels) : null;
  return <section className="mt-5 rounded-xl border border-line p-4" aria-label={labels.drafts} aria-busy={busy || deletion.pending}>
    <h3 className="font-bold">{labels.drafts}</h3><p className="field-hint">{labels.draftsPrivate}</p>
    {deleted && <p role="status" className="feedback feedback-success">{labels.draftDeleted}</p>}
    {error && <p role="alert" className="feedback feedback-error">{labels.draftsFailed}</p>}
    {deleteError && !deletion.uncertain && <p role="alert" className="feedback feedback-error">{deleteError}</p>}
    {deletion.uncertain && <div className="mt-4 rounded-xl border border-line p-4">
      <p role="alert" className="text-sm leading-7">{labels.draftDeleteUncertain}</p>
      <button data-activity="retry" type="button" className="control mt-3" disabled={disabled || busy || deletion.pending} onClick={() => void retry()}>{labels.draftDeleteRetry}</button>
    </div>}
    {deletion.error === 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' && <button data-activity="refresh" type="button" className="control mt-3" disabled={locked} onClick={() => window.location.reload()}>{labels.reloadPage}</button>}
    <button data-activity="refresh" type="button" className="control mt-3" disabled={blocked} onClick={() => { setDeleted(false); void load(cursor, history); }}>{labels.refresh}</button>
    {deletion.pending ? <p role="status">{labels.draftDeleting}</p> : busy ? <p role="status">{labels.loading}</p> : !rows.length ? <p>{labels.noDrafts}</p> :
      <EmployeeDraftRows rows={rows} labels={labels} disabled={blocked || deletion.needsReload} canCreate={canCreate} canUpdate={canUpdate}
        onDelete={row => { setDeleted(false); setConfirmation(row); }} onOpen={row => { void run(signal => trpc.employees.draftsOpen.query({ draftId: row.id }, { signal }))
          .then(value => { if (value) onOpen(value); }); }} />}
    <div className="mt-4 flex gap-3">
      <button data-activity="previous" type="button" className="control" disabled={blocked || !history.length} onClick={() => void load(history.at(-1), history.slice(0, -1))}>{labels.previous}</button>
      <button data-activity="next" type="button" className="control" disabled={blocked || !next} onClick={() => void load(next, [...history, cursor])}>{labels.next}</button>
    </div>
    {confirmation && <EmployeeDraftDeleteConfirmation labels={labels} draft={confirmation} onCancel={() => setConfirmation(null)} onConfirm={() => void remove()} />}
  </section>;
}
