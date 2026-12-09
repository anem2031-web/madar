import { useCallback, useEffect, useRef, useState } from 'react';
import type { LeaveTypeDefinition, LeaveTypeFields, LeaveTypeWriteResult } from '../../../../shared/leave-center/contracts.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure, requestReference } from '../../lib/request-failure.ts';
import { useRequestFailure } from '../../lib/useRequestFailure.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { LeaveAttemptScope, LeaveCenterAttempt } from './pending-attempt.ts';

type Foreground = { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
type Page = { rows: LeaveTypeDefinition[]; cursor?: string; nextCursor?: string; history: (string | undefined)[] };
type Attempt = LeaveCenterAttempt;
type Notice = 'created' | 'updated' | 'unchanged';
const emptyPage = (): Page => ({ rows: [], history: [] });
const known = new Set(['LEAVE_CENTER_INVALID_INPUT', 'LEAVE_CENTER_NOT_FOUND', 'LEAVE_CENTER_CONFLICT',
  'LEAVE_CENTER_OPERATION_CONFLICT', 'LEAVE_CENTER_UNAVAILABLE', 'AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'AUTH_RATE_LIMITED', 'AUTH_UNAVAILABLE']);
function reason(error: unknown, write = false) { return readRequestFailure(error, known, write ? 'LEAVE_CENTER_UNCERTAIN' : 'LEAVE_CENTER_UNAVAILABLE', write).code; }

export function useLeaveCenter(accessHandlers: AccessFailureHandlers, foregroundActions: Foreground, attemptScope: LeaveAttemptScope | null) {
  const [page, setPage] = useState<Page>(emptyPage);
  const [selected, setSelected] = useState<LeaveTypeDefinition | null>(null);
  const [loading, setLoading] = useState(true), [loadingDetails, setLoadingDetails] = useState(false), [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null), [reviewRequired, setReviewRequired] = useState(() => !!attemptScope?.read());
  const [retryKind, setRetryKind] = useState<Attempt['kind'] | null>(() => attemptScope?.read()?.kind ?? null);
  const { error, errorRequestId, setError, relabelError } = useRequestFailure();
  const mounted = useRef(true), busy = useRef(false), pageDenied = useRef(false);
  const listGeneration = useRef(0), detailGeneration = useRef(0), selectedId = useRef<string | null>(null);
  const pageRef = useRef(page), attemptRef = useRef<Attempt | null>(attemptScope?.read() ?? null), controllers = useRef(new Set<AbortController>());
  const access = useRef(accessHandlers), foreground = useRef(foregroundActions);
  access.current = accessHandlers; foreground.current = foregroundActions; pageRef.current = page;

  const timed = useCallback(async <T,>(work: (signal: AbortSignal) => Promise<T>) => {
    const controller = new AbortController(); controllers.current.add(controller);
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try { return await work(controller.signal); }
    finally { window.clearTimeout(timer); controllers.current.delete(controller); }
  }, []);
  const clearProtected = useCallback(() => {
    ++listGeneration.current; ++detailGeneration.current;
    for (const controller of controllers.current) controller.abort();
    selectedId.current = null; attemptRef.current = null; attemptScope?.clear();
    setPage(emptyPage()); setSelected(null); setNotice(null); setRetryKind(null); setLoading(false); setLoadingDetails(false);
  }, [attemptScope]);
  const accessFailure = useCallback((code: string, source: 'page' | 'operation', original?: unknown) => {
    if (!['AUTH_REQUIRED', 'AUTH_CSRF', 'AUTH_FORBIDDEN'].includes(code)) return;
    clearProtected();
    if (code === 'AUTH_FORBIDDEN') {
      if (source === 'page') { pageDenied.current = true; access.current.onReadForbidden(requestReference(original)); }
      else access.current.onActionForbidden();
    } else access.current.onSessionInvalid();
  }, [clearProtected]);
  const loadList = useCallback(async (cursor?: string, history: (string | undefined)[] = []) => {
    const generation = ++listGeneration.current;
    setLoading(true); setPage({ rows: [], cursor, history });
    try {
      const result = await timed(signal => trpc.leaveCenter.list.query({ ...(cursor ? { cursor } : {}) }, { signal }));
      if (!mounted.current || generation !== listGeneration.current) return false;
      setPage({ rows: result.leaveTypes, cursor, history, nextCursor: result.nextCursor });
      return true;
    } catch (failure) {
      if (mounted.current && generation === listGeneration.current) { const code = reason(failure); setError(code, failure); accessFailure(code, 'page', failure); }
      return false;
    } finally { if (mounted.current && generation === listGeneration.current) setLoading(false); }
  }, [accessFailure, setError, timed]);
  const loadDetail = useCallback(async (id: string) => {
    const generation = ++detailGeneration.current;
    selectedId.current = id; setSelected(null); setLoadingDetails(true);
    try {
      const result = await timed(signal => trpc.leaveCenter.detail.query({ leaveTypeId: id }, { signal }));
      if (!mounted.current || generation !== detailGeneration.current || selectedId.current !== id) return false;
      setSelected(result.leaveType); return true;
    } catch (failure) {
      if (mounted.current && generation === detailGeneration.current) {
        const code = reason(failure); setError(code, failure);
        if (code === 'LEAVE_CENTER_NOT_FOUND') { selectedId.current = null; setSelected(null); }
        accessFailure(code, 'page', failure);
      }
      return false;
    } finally { if (mounted.current && generation === detailGeneration.current) setLoadingDetails(false); }
  }, [accessFailure, setError, timed]);
  useEffect(() => {
    mounted.current = true; void loadList();
    return () => {
      mounted.current = false; ++listGeneration.current; ++detailGeneration.current;
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear();
      if (busy.current && !pageDenied.current) access.current.onSessionInvalid();
    };
  }, [loadList]);

  async function execute(attempt: Attempt, repeating = false) {
    if (busy.current || (reviewRequired && !repeating) || (attemptRef.current && !repeating)) return false;
    if (!attemptScope?.isCurrent()) { setError('AUTH_REQUIRED'); access.current.onSessionInvalid(); return false; }
    if (!foreground.current.begin()) { setError('AUTH_REQUIRED'); return false; }
    attemptRef.current = attempt; attemptScope.store(attempt);
    busy.current = true; setPending(true); setError(null); setNotice(null);
    ++listGeneration.current; ++detailGeneration.current; setLoading(false); setLoadingDetails(false);
    try {
      const result: LeaveTypeWriteResult = await timed(signal => attempt.kind === 'create'
        ? trpc.leaveCenter.create.mutate(attempt.input, { signal }) : trpc.leaveCenter.update.mutate(attempt.input, { signal }));
      if (!mounted.current) return false;
      attemptRef.current = null; attemptScope.clear(); setRetryKind(null); setReviewRequired(false);
      setNotice(!result.changed ? 'unchanged' : attempt.kind === 'create' ? 'created' : 'updated');
      selectedId.current = result.leaveType.id; setSelected(result.leaveType);
      const current = pageRef.current;
      const refreshed = await loadList(attempt.kind === 'create' ? undefined : current.cursor, attempt.kind === 'create' ? [] : current.history);
      if (mounted.current && !refreshed) {
        if (!pageDenied.current && selectedId.current) relabelError('LEAVE_CENTER_REFRESH_FAILED');
        setReviewRequired(true);
      }
      return true;
    } catch (failure) {
      if (!mounted.current) return false;
      const code = reason(failure, true); setError(code, failure);
      if (code === 'LEAVE_CENTER_UNCERTAIN') { attemptRef.current = attempt; setRetryKind(attempt.kind); setReviewRequired(true); }
      else {
        attemptRef.current = null; attemptScope.clear(); setRetryKind(null);
        if (code === 'LEAVE_CENTER_NOT_FOUND') { selectedId.current = null; setSelected(null); }
        if (['LEAVE_CENTER_CONFLICT', 'LEAVE_CENTER_OPERATION_CONFLICT', 'LEAVE_CENTER_NOT_FOUND', 'CONFLICT'].includes(code)) setReviewRequired(true);
      }
      accessFailure(code, 'operation', failure); return false;
    } finally { busy.current = false; foreground.current.end(); if (mounted.current) setPending(false); }
  }
  return {
    leaveTypes: page.rows, selected, loading, loadingDetails, pending, notice, error, errorRequestId, reviewRequired, retryKind,
    page: page.history.length + 1, hasPrevious: page.history.length > 0, hasNext: !!page.nextCursor,
    clearFeedback: () => { if (!busy.current && !reviewRequired && !attemptRef.current) { setError(null); setNotice(null); } },
    select: (id: string) => { if (!busy.current && !attemptRef.current) { setError(null); setNotice(null); void loadDetail(id); } },
    refresh: async () => {
      if (busy.current) return;
      setError(null);
      const id = selectedId.current;
      const result = await Promise.all([loadList(pageRef.current.cursor, pageRef.current.history), id ? loadDetail(id) : Promise.resolve(true)]);
      if (mounted.current && result.every(Boolean) && !attemptRef.current) setReviewRequired(false);
    },
    next: () => { const value = pageRef.current; if (!busy.current && !attemptRef.current && value.nextCursor) { setError(null); void loadList(value.nextCursor, [...value.history, value.cursor]); } },
    previous: () => { const value = pageRef.current; if (!busy.current && !attemptRef.current && value.history.length) { setError(null); void loadList(value.history.at(-1), value.history.slice(0, -1)); } },
    create: (fields: LeaveTypeFields) => execute({ kind: 'create', input: { ...fields, operationId: crypto.randomUUID() } }),
    update: (definition: LeaveTypeDefinition, fields: LeaveTypeFields) => execute({ kind: 'update', input: { ...fields, operationId: crypto.randomUUID(), leaveTypeId: definition.id, expectedVersion: definition.version } }),
    retry: () => attemptRef.current ? execute(attemptRef.current, true) : Promise.resolve(false),
  };
}
