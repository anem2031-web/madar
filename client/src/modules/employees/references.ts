import { useCallback, useEffect, useRef, useState } from 'react';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure, requestReference } from '../../lib/request-failure.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { Branch, Department } from '../../../../shared/organization/contracts.ts';

export type EmployeeBranch = Branch;
export type EmployeeDepartment = Department;
const known = new Set(['AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'AUTH_RATE_LIMITED', 'ORG_UNAVAILABLE', 'ORG_BRANCH_NOT_FOUND']);

/** The existing organization API owns its permissions and pagination. */
async function collectPages<T>(read: (cursor: string | undefined, signal: AbortSignal) => Promise<{ rows: T[]; nextCursor?: string }>, signal: AbortSignal) {
  const rows: T[] = [], seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor, signal); rows.push(...page.rows);
    cursor = page.nextCursor;
    if (cursor) {
      if (seen.has(cursor)) throw new Error('ORG_UNAVAILABLE');
      seen.add(cursor);
    }
  } while (cursor);
  return rows;
}

function useReferenceRows<T>(enabled: boolean, reader: (signal: AbortSignal) => Promise<T[]>, accessHandlers: AccessFailureHandlers) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string>();
  const [revision, setRevision] = useState(0);
  const access = useRef(accessHandlers); access.current = accessHandlers;
  useEffect(() => {
    setRows([]); setError(null); setErrorRequestId(undefined);
    if (!enabled) { setLoading(false); return; }
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    setLoading(true);
    void reader(controller.signal).then(value => { if (current) setRows(value); }, failure => {
      if (!current) return;
      const code = readRequestFailure(failure, known, 'ORG_UNAVAILABLE').code;
      setError(code); setErrorRequestId(requestReference(failure));
      if (code === 'AUTH_REQUIRED' || code === 'AUTH_CSRF') access.current.onSessionInvalid();
      else if (code === 'AUTH_FORBIDDEN') access.current.onActionForbidden();
    }).finally(() => { window.clearTimeout(timer); if (current) setLoading(false); });
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [enabled, reader, revision]);
  return { rows, loading, error, errorRequestId, reload: () => setRevision(value => value + 1) };
}
export function useEmployeeBranches(enabled: boolean, accessHandlers: AccessFailureHandlers) {
  const reader = useCallback((signal: AbortSignal) => collectPages<EmployeeBranch>(async (cursor, activeSignal) => {
    const page = await trpc.organization.listBranches.query(cursor ? { cursor } : {}, { signal: activeSignal });
    return { rows: page.branches, nextCursor: page.nextCursor };
  }, signal), []);
  return useReferenceRows(enabled, reader, accessHandlers);
}
export function useEmployeeDepartments(branchId: string, enabled: boolean, accessHandlers: AccessFailureHandlers) {
  const reader = useCallback((signal: AbortSignal) => collectPages<EmployeeDepartment>(async (cursor, activeSignal) => {
    const page = await trpc.organization.listDepartments.query({ branchId, ...(cursor ? { cursor } : {}) }, { signal: activeSignal });
    return { rows: page.departments, nextCursor: page.nextCursor };
  }, signal), [branchId]);
  return useReferenceRows(enabled && !!branchId, reader, accessHandlers);
}
