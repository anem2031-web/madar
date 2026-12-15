import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  TimeCurrent, TimeDetail, TimeFields, TimeHistory, TimeSaveInput,
} from '../../../../../shared/time-settings/contracts.ts';
import { timeSettingsErrorCodes } from '../../../../../shared/errors/contracts.ts';
import { trpc } from '../../../lib/trpc.ts';
import { readRequestFailure, requestReference } from '../../../lib/request-failure.ts';
import { useRequestFailure } from '../../../lib/useRequestFailure.ts';
import type { AccessFailureHandlers } from '../../auth/access-failures.ts';
import { clock, prepareSave } from './editor.ts';
import type { Review } from './editor.ts';

// AuthScreen owns this memory for one signed-in settings manager. Never persist the reference in browser storage.
export type TimeAttemptScope = { attempt: TimeSaveInput | null };
export type TimeActions = {
  accessHandlers: AccessFailureHandlers;
  foregroundActions: { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
  attemptScope: TimeAttemptScope | null;
};
type Action = 'refresh' | 'history' | 'detail' | 'preview' | 'save';
type Snapshot = { value: TimeCurrent; received: number };
const known = new Set<string>([...timeSettingsErrorCodes, 'AUTH_REQUIRED', 'AUTH_CSRF', 'AUTH_FORBIDDEN', 'AUTH_RATE_LIMITED']);

// Compare with the server clock, never the device's local date or time zone.
export function refreshDelay(snapshot: Snapshot, review: Review | null, elapsed: number) {
  const { value } = snapshot;
  const next = value.window?.end ?? (value.next ? value.next.effectiveDate + 'T' + clock(value.next.startMinute) + '+03:00' : null);
  const server = Date.parse(value.serverNow);
  const transition = review?.preview.days.find(day => day.date === review.preview.gregorian);
  const boundaries = [next, transition?.before?.start, transition?.before?.end, transition?.after?.start, transition?.after?.end]
    .map(stamp => stamp ? Date.parse(stamp) : NaN).filter(at => at > server);
  return boundaries.length ? Math.min(...boundaries) - server - elapsed : null;
}

export function useTimeSettings({ accessHandlers, foregroundActions, attemptScope }: TimeActions) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [history, setHistory] = useState<TimeHistory | null>(null);
  const [cursors, setCursors] = useState<number[]>([]);
  const [detail, setDetail] = useState<TimeDetail | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState<Action | null>('refresh');
  const [notice, setNotice] = useState<'saved' | 'unchanged' | null>(null);
  const [retry, setRetry] = useState<TimeSaveInput | null>(attemptScope?.attempt ?? null);
  const [reset, setReset] = useState(0);
  const { error, errorRequestId, setError } = useRequestFailure();
  const active = useRef<AbortController | null>(null);
  const access = useRef(accessHandlers), foreground = useRef(foregroundActions);
  access.current = accessHandlers;
  foreground.current = foregroundActions;

  const load = useCallback(async (signal: AbortSignal) => {
    const { initialHistory, ...value } = await trpc.timeSettings.current.query(undefined, { signal });
    const received = performance.now();
    if (signal.aborted) return;
    setSnapshot({ value, received }); setHistory(initialHistory); setCursors([]); setDetail(null);
  }, []);

  const run = useCallback(async (action: Action, task: (signal: AbortSignal) => Promise<void>, input?: TimeSaveInput) => {
    if (!attemptScope || active.current) return;
    const writing = !!input;
    if (writing && !foreground.current.begin()) return;
    const controller = new AbortController();
    active.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    setPending(action); setError(null); setNotice(null);
    if (action === 'refresh' || action === 'preview') setReview(null);
    if (input) attemptScope.attempt = input;
    try {
      await task(controller.signal);
      controller.signal.throwIfAborted();
    } catch (failure) {
      if (active.current !== controller) return;
      const uncertain = writing && !!attemptScope.attempt;
      const { code } = readRequestFailure(failure, known, uncertain ? 'TIME_SETTINGS_UNCERTAIN' : 'TIME_SETTINGS_UNAVAILABLE', uncertain);
      setError(code, failure);
      if (writing) {
        if (code !== 'TIME_SETTINGS_UNCERTAIN') attemptScope.attempt = null;
        setRetry(attemptScope.attempt); setReview(null);
      }
      const denied = ['AUTH_REQUIRED', 'AUTH_CSRF', 'AUTH_FORBIDDEN'].includes(code);
      if (denied || action === 'refresh' || (writing && !uncertain)) {
        setSnapshot(null); setHistory(null); setDetail(null); setReview(null);
      }
      if (denied) {
        attemptScope.attempt = null; setRetry(null); setNotice(null);
        if (code !== 'AUTH_FORBIDDEN') access.current.onSessionInvalid();
        else if (writing) access.current.onActionForbidden();
        else access.current.onReadForbidden(requestReference(failure));
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) { active.current = null; setPending(null); }
      if (writing) foreground.current.end();
    }
  }, [attemptScope, setError]);

  const refresh = useCallback(() => run('refresh', load), [run, load]);
  useEffect(() => {
    void refresh();
    return () => { active.current?.abort(); active.current = null; };
  }, [refresh]);
  useEffect(() => {
    if (!snapshot || pending) return;
    const delay = refreshDelay(snapshot, review, performance.now() - snapshot.received);
    if (delay === null) return;
    const timer = window.setTimeout(refresh, Math.min(2_147_000_000, Math.max(delay, 0) + 100));
    return () => window.clearTimeout(timer);
  }, [snapshot, pending, review, refresh]);

  const save = (input: TimeSaveInput) => run('save', async signal => {
    const result = await trpc.timeSettings.save.mutate(input, { signal });
    if (signal.aborted || !attemptScope) return;
    attemptScope.attempt = null; setRetry(null); setReview(null);
    setNotice(result.changed ? 'saved' : 'unchanged');
    await load(signal);
    if (!signal.aborted) setReset(value => value + 1);
  }, input);

  return {
    current: snapshot?.value, history, detail, review, pending, notice, retry, error, errorRequestId, refresh, reset,
    edit: () => { setReview(null); setError(null); setNotice(null); },
    preview: (fields: TimeFields) => run('preview', async signal => {
      const preview = await trpc.timeSettings.preview.mutate(fields, { signal });
      if (preview.expectedRevision !== snapshot?.value.revision) throw new Error('TIME_SETTINGS_CONFLICT');
      if (!signal.aborted) setReview({ fields, preview });
    }),
    confirm: (confirmed: boolean) => {
      if (!review || !snapshot || retry) return;
      const delay = refreshDelay(snapshot, review, performance.now() - snapshot.received);
      if (delay !== null && delay <= 0) { void refresh(); return; }
      const input = prepareSave(review, confirmed);
      if (input) void save(input);
    },
    repeat: () => { if (retry) void save(retry); },
    hasNewer: cursors.length > 0,
    page: (older: boolean) => {
      if (!history || (older && !history.nextCursor)) return;
      const stack = older ? [...cursors, history.nextCursor!] : cursors.slice(0, -1);
      void run('history', async signal => {
        const result = await trpc.timeSettings.history.query({ beforeRevision: stack.at(-1), atRevision: history.atRevision }, { signal });
        if (!signal.aborted) { setHistory(result); setCursors(stack); setDetail(null); }
      });
    },
    inspect: (revision: number) => {
      if (detail?.version.revision === revision) { setDetail(null); return; }
      void run('detail', async signal => {
        const result = await trpc.timeSettings.detail.query({ revision }, { signal });
        if (!signal.aborted) setDetail(result);
      });
    },
  };
}
