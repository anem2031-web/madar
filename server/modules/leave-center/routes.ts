import { TRPCError } from '@trpc/server';
import { authErrorCodes, leaveCenterErrorCodes } from '../../../shared/errors/contracts.ts';
import { knownReason } from '../../core/errors/public-error.ts';
import { logTechnicalFailure } from '../../core/errors/technical-log.ts';
import { databaseAcquisitionFailure } from '../../core/errors/database-failure.ts';
import { AuthFault } from '../auth/errors.ts';
import { authRequest } from '../auth/routes.ts';
import type { AuthRequest } from '../auth/service.ts';
import type { EmployeesContext } from '../employees/routes.ts';
import { LeaveCenterFault } from './errors.ts';
import type { LeaveCenterService } from './service.ts';

export type LeaveCenterContext = EmployeesContext & { leaveCenter?: LeaveCenterService };
export async function leaveCenterRoute<T>(context: LeaveCenterContext, work: (service: LeaveCenterService, request: AuthRequest) => Promise<T>) {
  const request = authRequest(context);
  try {
    if (!context.leaveCenter) throw new LeaveCenterFault('LEAVE_CENTER_UNAVAILABLE');
    return await work(context.leaveCenter, request);
  } catch (error) {
    const acquisition = databaseAcquisitionFailure(error, { requestId: request.requestId, scope: 'leave_center', code: 'LEAVE_CENTER_STORE_FAILURE' });
    if (acquisition) throw acquisition;
    const reason = (error instanceof LeaveCenterFault ? knownReason(error, leaveCenterErrorCodes) : error instanceof AuthFault ? knownReason(error, authErrorCodes) : undefined) ?? 'LEAVE_CENTER_UNAVAILABLE';
    if (reason === 'LEAVE_CENTER_UNAVAILABLE') logTechnicalFailure({ requestId: request.requestId, scope: 'leave_center', operation: 'request', code: 'LEAVE_CENTER_STORE_FAILURE', error });
    const code = reason === 'LEAVE_CENTER_UNAVAILABLE' ? 'SERVICE_UNAVAILABLE' : reason === 'AUTH_REQUIRED' ? 'UNAUTHORIZED'
      : reason === 'AUTH_FORBIDDEN' || reason === 'AUTH_CSRF' ? 'FORBIDDEN' : reason === 'AUTH_RATE_LIMITED' ? 'TOO_MANY_REQUESTS'
      : reason === 'LEAVE_CENTER_NOT_FOUND' ? 'NOT_FOUND' : reason === 'LEAVE_CENTER_CONFLICT' || reason === 'LEAVE_CENTER_OPERATION_CONFLICT' ? 'CONFLICT' : 'BAD_REQUEST';
    const cause = reason.startsWith('AUTH_') ? new AuthFault(reason as AuthFault['reason'], request.requestId) : new LeaveCenterFault(reason as LeaveCenterFault['reason'], request.requestId);
    throw new TRPCError({ code, message: reason, cause });
  }
}
