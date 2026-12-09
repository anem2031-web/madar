import { useEffect, useRef, useState } from 'react';
import type { DeleteEmployeeDraftInput, EmployeeDraftSummary } from '../../../../shared/employees/drafts.ts';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { EmployeeForeground } from './useEmployees.ts';
import { employeeFieldSchemaVersion } from '../../../../shared/employees/fields.ts';

const known = new Set(['AUTH_REQUIRED', 'AUTH_FORBIDDEN', 'AUTH_CSRF', 'AUTH_RATE_LIMITED', 'AUTH_UNAVAILABLE',
  'EMPLOYEES_DRAFT_CONFLICT', 'EMPLOYEES_DRAFT_NOT_FOUND', 'EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_OPERATION_CONFLICT',
  'EMPLOYEES_CLIENT_UPDATE_REQUIRED', 'EMPLOYEES_UNAVAILABLE']);

export function useDraftDelete(accessHandlers: AccessFailureHandlers, foregroundActions: EmployeeForeground) {
  const [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null), [needsReload, setNeedsReload] = useState(false);
  const mounted = useRef(true), busy = useRef(false), attempt = useRef<DeleteEmployeeDraftInput | null>(null);
  const controller = useRef<AbortController | null>(null), access = useRef(accessHandlers), foreground = useRef(foregroundActions);
  access.current = accessHandlers; foreground.current = foregroundActions;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); attempt.current = null; };
  }, []);

  async function execute(request: DeleteEmployeeDraftInput) {
    if (busy.current || !foreground.current.begin()) return false;
    const end = foreground.current.end;
    attempt.current = request; busy.current = true; setPending(true); setError(null);
    const abort = new AbortController(); controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try {
      await trpc.employees.draftsDelete.mutate(request, { signal: abort.signal });
      if (!mounted.current) return false;
      attempt.current = null; setUncertain(false); setNeedsReload(false);
      return true;
    } catch (failure) {
      if (!mounted.current) return false;
      const code = readRequestFailure(failure, known, 'EMPLOYEES_UNCERTAIN', true).code;
      setError(code); setUncertain(code === 'EMPLOYEES_UNCERTAIN');
      if (code !== 'EMPLOYEES_UNCERTAIN') attempt.current = null;
      setNeedsReload(['EMPLOYEES_DRAFT_CONFLICT', 'EMPLOYEES_DRAFT_NOT_FOUND', 'EMPLOYEES_OPERATION_CONFLICT',
        'EMPLOYEES_INVALID_INPUT', 'EMPLOYEES_CLIENT_UPDATE_REQUIRED'].includes(code));
      if (code === 'AUTH_FORBIDDEN') access.current.onActionForbidden();
      if (code === 'AUTH_REQUIRED' || code === 'AUTH_CSRF') access.current.onSessionInvalid();
      return false;
    } finally {
      window.clearTimeout(timer); controller.current = null; busy.current = false; end();
      if (mounted.current) setPending(false);
    }
  }
  return {
    pending, uncertain, error, needsReload,
    remove: (draft: EmployeeDraftSummary) => {
      if (attempt.current || busy.current || needsReload) return Promise.resolve(false);
      return execute({ schemaVersion: employeeFieldSchemaVersion, operationId: crypto.randomUUID(), draftId: draft.id,
        expectedVersion: draft.version, kind: draft.employeeId ? 'update' : 'create' });
    },
    retry: () => attempt.current ? execute(attempt.current) : Promise.resolve(false),
    reviewed: () => { if (!attempt.current && !busy.current) { setError(null); setNeedsReload(false); } },
  };
}
