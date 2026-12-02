import { useEffect, useRef, useState } from 'react';
import type { SaveEmployeeDraftInput } from '../../../../shared/employees/drafts.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import type { EmployeeForeground } from './useEmployees.ts';

export function useDraftSave(access: AccessFailureHandlers, foreground: EmployeeForeground) {
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [uncertain, setUncertain] = useState(false);
  const attempt = useRef<SaveEmployeeDraftInput | null>(null), busy = useRef(false), mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); attempt.current = null; }; }, []);
  async function save(input: SaveEmployeeDraftInput) {
    if (busy.current || !foreground.begin()) return null;
    const request = attempt.current ?? input; attempt.current = request;
    busy.current = true; setPending(true); setError(null);
    const abort = new AbortController(); controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try {
      const value = await trpc.employees.draftsSave.mutate(request, { signal: abort.signal });
      if (!mounted.current) return null;
      attempt.current = null; setUncertain(false); return value;
    } catch (failure) {
      if (!mounted.current) return null;
      const code = readRequestFailure(failure, new Set(['AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'EMPLOYEES_DRAFT_CONFLICT',
        'EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_NOT_FOUND', 'EMPLOYEES_OPERATION_CONFLICT', 'EMPLOYEES_CLIENT_UPDATE_REQUIRED']), 'EMPLOYEES_UNCERTAIN', true).code;
      setError(code); setUncertain(code === 'EMPLOYEES_UNCERTAIN');
      if (code !== 'EMPLOYEES_UNCERTAIN') attempt.current = null;
      if (code === 'AUTH_FORBIDDEN') access.onActionForbidden();
      if (code === 'AUTH_REQUIRED' || code === 'AUTH_CSRF') access.onSessionInvalid();
      return null;
    } finally { window.clearTimeout(timer); busy.current = false; foreground.end(); if (mounted.current) setPending(false); }
  }
  return { save, pending, error, uncertain };
}
