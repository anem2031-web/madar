import { TRPCError } from '@trpc/server';
import { authErrorCodes, employeesErrorCodes } from '../../../shared/errors/contracts.ts';
import { knownReason } from '../../core/errors/public-error.ts';
import { logTechnicalFailure } from '../../core/errors/technical-log.ts';
import { databaseAcquisitionFailure } from '../../core/errors/database-failure.ts';
import { AuthFault } from '../auth/errors.ts';
import { authRequest } from '../auth/routes.ts';
import type { AuthRequest } from '../auth/service.ts';
import type { AuditContext } from '../../core/audit/router.ts';
import { EmployeesFault } from './errors.ts';
import type { EmployeesService } from './service.ts';

export type EmployeesContext = AuditContext & { employees?: EmployeesService };
export async function employeesRoute<T>(context: EmployeesContext, work: (service: EmployeesService, request: AuthRequest) => Promise<T>) {
  const request = authRequest(context);
  try {
    if (!context.employees) throw new EmployeesFault('EMPLOYEES_UNAVAILABLE');
    return await work(context.employees, request);
  } catch (error) {
    const acquisition = databaseAcquisitionFailure(error, { requestId: request.requestId, scope: 'employees', code: 'EMPLOYEES_STORE_FAILURE' });
    if (acquisition) throw acquisition;
    const reason = (error instanceof EmployeesFault ? knownReason(error, employeesErrorCodes)
      : error instanceof AuthFault ? knownReason(error, authErrorCodes) : undefined) ?? 'EMPLOYEES_UNAVAILABLE';
    if (reason === 'EMPLOYEES_UNAVAILABLE') logTechnicalFailure({ requestId: request.requestId, scope: 'employees', operation: 'request', code: 'EMPLOYEES_STORE_FAILURE', error });
    const code = reason === 'EMPLOYEES_UNAVAILABLE' ? 'SERVICE_UNAVAILABLE' : reason === 'AUTH_REQUIRED' ? 'UNAUTHORIZED'
      : reason === 'AUTH_FORBIDDEN' || reason === 'AUTH_CSRF' ? 'FORBIDDEN' : reason === 'AUTH_RATE_LIMITED' ? 'TOO_MANY_REQUESTS'
      : ['EMPLOYEES_NOT_FOUND', 'EMPLOYEES_BRANCH_NOT_FOUND', 'EMPLOYEES_DEPARTMENT_NOT_FOUND', 'EMPLOYEES_DRAFT_NOT_FOUND'].includes(reason) ? 'NOT_FOUND'
      : ['EMPLOYEES_DRAFT_CONFLICT', 'EMPLOYEES_CONFLICT', 'EMPLOYEES_OPERATION_CONFLICT', 'EMPLOYEES_DUPLICATE_NUMBER', 'EMPLOYEES_DUPLICATE_BIOMETRIC'].includes(reason) ? 'CONFLICT' : 'BAD_REQUEST';
    const cause = reason.startsWith('AUTH_') ? new AuthFault(reason as AuthFault['reason'], request.requestId)
      : new EmployeesFault(reason as EmployeesFault['reason'], request.requestId);
    throw new TRPCError({ code, message: reason, cause });
  }
}
