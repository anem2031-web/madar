import type { EmployeeDraftReference } from '../../../../shared/employees/drafts.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEmployeeStatusInput, CreateEmployeeInput, Employee, EmployeeEditableFields, EmployeeFields,
  EmployeeListInput, EmployeeMutationResult, EmployeeStatus, EmployeeSummary, UpdateEmployeeInput } from '../../../../shared/employees/contracts.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure, requestReference } from '../../lib/request-failure.ts';
import { useRequestFailure } from '../../lib/useRequestFailure.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { employeeFieldSchemaVersion } from '../../../../shared/employees/fields.ts';

export type EmployeeForeground = { begin: () => boolean; end: (options?: { skipQueuedRefresh?: boolean }) => void };
type Filters = Omit<EmployeeListInput, 'cursor'>;
type Page = { rows: EmployeeSummary[]; cursor?: string; nextCursor?: string; history: (string | undefined)[] };
type Attempt = { kind: 'create'; input: CreateEmployeeInput } | { kind: 'update'; input: UpdateEmployeeInput }
  | { kind: 'status'; input: ChangeEmployeeStatusInput };
type Notice = 'created' | 'updated' | 'statusChanged' | 'unchanged';
const emptyPage = (): Page => ({ rows: [], history: [] });
const known = new Set(['EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_DUPLICATE_NUMBER', 'EMPLOYEES_DUPLICATE_BIOMETRIC',
  'EMPLOYEES_BRANCH_NOT_FOUND', 'EMPLOYEES_DEPARTMENT_NOT_FOUND', 'EMPLOYEES_NOT_FOUND', 'EMPLOYEES_CONFLICT', 'EMPLOYEES_OPERATION_CONFLICT',
  'EMPLOYEES_DRAFT_CONFLICT', 'EMPLOYEES_DRAFT_NOT_FOUND', 'EMPLOYEES_UNAVAILABLE', 'EMPLOYEES_CLIENT_UPDATE_REQUIRED', 'EMPLOYEES_REFERENCE_INCOMPLETE',
  'AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'AUTH_RATE_LIMITED', 'AUTH_UNAVAILABLE']);
function failureCode(error: unknown, write = false) { return readRequestFailure(error, known, write ? 'EMPLOYEES_UNCERTAIN' : 'EMPLOYEES_UNAVAILABLE', write).code; }

export function useEmployees(accessHandlers: AccessFailureHandlers, foregroundActions: EmployeeForeground) {
  const [page, setPage] = useState<Page>(emptyPage);
  const [selected, setSelected] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(true), [loadingDetails, setLoadingDetails] = useState(false), [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null), [reviewRequired, setReviewRequired] = useState(false);
  const [accessInvalid, setAccessInvalid] = useState(false);
  const [clientUpdateRequired, setClientUpdateRequired] = useState(false);
  const [retryKind, setRetryKind] = useState<Attempt['kind'] | null>(null);
  const { error, errorRequestId, setError, relabelError } = useRequestFailure();
  const mounted = useRef(true), busy = useRef(false), pageDenied = useRef(false);
  const listGeneration = useRef(0), detailGeneration = useRef(0);
  const selectedId = useRef<string | null>(null), filters = useRef<Filters>({}), pageRef = useRef<Page>(page);
  const attemptRef = useRef<Attempt | null>(null), controllers = useRef(new Set<AbortController>());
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
    selectedId.current = null; attemptRef.current = null; filters.current = {};
    setPage(emptyPage()); setSelected(null); setNotice(null); setRetryKind(null); setLoading(false); setLoadingDetails(false);
  }, []);
  const accessFailure = useCallback((code: string, source: 'page' | 'operation', original?: unknown) => {
    if (!['AUTH_REQUIRED', 'AUTH_CSRF', 'AUTH_FORBIDDEN'].includes(code)) return;
    setAccessInvalid(true);
    clearProtected();
    if (code === 'AUTH_FORBIDDEN') {
      if (source === 'page') { pageDenied.current = true; access.current.onReadForbidden(requestReference(original)); }
      else access.current.onActionForbidden();
    } else access.current.onSessionInvalid();
  }, [clearProtected]);
  const loadList = useCallback(async (nextFilters: Filters, cursor?: string, history: (string | undefined)[] = []) => {
    const generation = ++listGeneration.current;
    setLoading(true); setPage({ rows: [], cursor, history });
    try {
      const result = await timed(signal => trpc.employees.list.query({ ...nextFilters, ...(cursor ? { cursor } : {}) }, { signal }));
      if (!mounted.current || generation !== listGeneration.current) return false;
      setPage({ rows: result.employees, cursor, history, nextCursor: result.nextCursor }); setAccessInvalid(false);
      return true;
    } catch (failure) {
      if (mounted.current && generation === listGeneration.current) {
        const code = failureCode(failure); setError(code, failure); accessFailure(code, 'page', failure);
      }
      return false;
    } finally { if (mounted.current && generation === listGeneration.current) setLoading(false); }
  }, [accessFailure, setError, timed]);
  const loadDetail = useCallback(async (id: string) => {
    const generation = ++detailGeneration.current;
    selectedId.current = id; setSelected(null); setLoadingDetails(true);
    try {
      const result = await timed(signal => trpc.employees.detail.query({ employeeId: id }, { signal }));
      if (!mounted.current || generation !== detailGeneration.current || selectedId.current !== id) return false;
      setSelected(result.employee); return true;
    } catch (failure) {
      if (mounted.current && generation === detailGeneration.current) {
        const code = failureCode(failure); setError(code, failure);
        if (code === 'EMPLOYEES_NOT_FOUND') { selectedId.current = null; setSelected(null); }
        accessFailure(code, 'page', failure);
      }
      return false;
    } finally { if (mounted.current && generation === detailGeneration.current) setLoadingDetails(false); }
  }, [accessFailure, setError, timed]);
  useEffect(() => {
    mounted.current = true; void loadList({});
    return () => {
      mounted.current = false; ++listGeneration.current; ++detailGeneration.current;
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear(); attemptRef.current = null;
      if (busy.current && !pageDenied.current) access.current.onSessionInvalid();
    };
  }, [loadList]);

  async function execute(attempt: Attempt, repeating = false) {
    if (busy.current || reviewRequired || clientUpdateRequired || (attemptRef.current && !repeating)) return false;
    if (!foreground.current.begin()) { setError('AUTH_REQUIRED'); return false; }
    busy.current = true; setPending(true); setError(null); setNotice(null);
    ++listGeneration.current; ++detailGeneration.current; setLoading(false); setLoadingDetails(false);
    try {
      const result: EmployeeMutationResult = await timed(signal => attempt.kind === 'create'
        ? trpc.employees.create.mutate(attempt.input, { signal }) : attempt.kind === 'update'
          ? trpc.employees.update.mutate(attempt.input, { signal }) : trpc.employees.changeStatus.mutate(attempt.input, { signal }));
      if (!mounted.current) return false;
      attemptRef.current = null; setRetryKind(null);
      setNotice(!result.changed ? 'unchanged' : attempt.kind === 'create' ? 'created' : attempt.kind === 'update' ? 'updated' : 'statusChanged');
      selectedId.current = result.employeeId;
      const results = await Promise.all([loadList(filters.current, pageRef.current.cursor, pageRef.current.history), loadDetail(result.employeeId)]);
      if (mounted.current && !results.every(Boolean)) {
        // Session/access failures already clear protected state and keep their own meaning.
        if (!pageDenied.current && selectedId.current) relabelError('EMPLOYEES_REFRESH_FAILED');
        setReviewRequired(true);
      }
      return true;
    } catch (failure) {
      if (!mounted.current) return false;
      const code = failureCode(failure, true); setError(code, failure);
      if (code === 'EMPLOYEES_UNCERTAIN') { attemptRef.current = attempt; setRetryKind(attempt.kind); setReviewRequired(true); }
      else {
        attemptRef.current = null; setRetryKind(null);
        if (code === 'EMPLOYEES_CLIENT_UPDATE_REQUIRED') setClientUpdateRequired(true);
        if (code === 'EMPLOYEES_NOT_FOUND') { selectedId.current = null; setSelected(null); }
        if (['EMPLOYEES_CONFLICT', 'EMPLOYEES_OPERATION_CONFLICT', 'EMPLOYEES_NOT_FOUND', 'CONFLICT'].includes(code)) setReviewRequired(true);
      }
      accessFailure(code, 'operation', failure); return false;
    } finally { busy.current = false; foreground.current.end(); if (mounted.current) setPending(false); }
  }
  return {
    employees: page.rows, selected, loading, loadingDetails, pending, notice, error, errorRequestId, reviewRequired, retryKind, accessInvalid, clientUpdateRequired,
    page: page.history.length + 1, hasNext: !!page.nextCursor, hasPrevious: page.history.length > 0,
    clearFeedback: () => { if (!busy.current && !reviewRequired && !clientUpdateRequired && !attemptRef.current) { setError(null); setNotice(null); } },
    select: (id: string) => { if (!busy.current) { setError(null); setNotice(null); void loadDetail(id); } },
    close: () => { if (!busy.current) { ++detailGeneration.current; selectedId.current = null; setSelected(null); setLoadingDetails(false); } },
    applyFilters: (value: Filters) => {
      if (busy.current) return;
      filters.current = value; ++detailGeneration.current; selectedId.current = null; setSelected(null); setLoadingDetails(false); setError(null); setNotice(null);
      void loadList(value);
    },
    next: () => { if (!busy.current && page.nextCursor) { setError(null); void loadList(filters.current, page.nextCursor, [...page.history, page.cursor]); } },
    previous: () => { if (!busy.current && page.history.length) { setError(null); void loadList(filters.current, page.history.at(-1), page.history.slice(0, -1)); } },
    refresh: async () => {
      if (busy.current) return;
      if (!clientUpdateRequired) setError(null);
      const id = selectedId.current;
      const refreshed = await Promise.all([loadList(filters.current, page.cursor, page.history), id ? loadDetail(id) : Promise.resolve(true)]);
      if (mounted.current && refreshed.every(Boolean)) { setReviewRequired(false); setError(clientUpdateRequired ? 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' : null); }
    },
    create: (employee: EmployeeFields, draft?: EmployeeDraftReference) => execute({ kind: 'create', input: { schemaVersion: employeeFieldSchemaVersion, operationId: crypto.randomUUID(), employee, ...(draft ? { draft } : {}) } }),
    update: (employee: Employee, fields: EmployeeEditableFields, draft?: EmployeeDraftReference) => execute({ kind: 'update', input: {
      schemaVersion: employeeFieldSchemaVersion, operationId: crypto.randomUUID(), employeeId: employee.id, expectedVersion: employee.version, employee: fields, ...(draft ? { draft } : {}) } }),
    changeStatus: (employee: Employee, employmentStatus: EmployeeStatus) => execute({ kind: 'status', input: {
      schemaVersion: employeeFieldSchemaVersion, operationId: crypto.randomUUID(), employeeId: employee.id, expectedVersion: employee.version, employmentStatus } }),
    retry: () => attemptRef.current ? execute(attemptRef.current, true) : Promise.resolve(false),
    discardAttempt: () => { if (!busy.current && !reviewRequired) { attemptRef.current = null; setRetryKind(null); setError(null); } },
  };
}
