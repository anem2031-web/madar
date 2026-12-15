import { TRPCError } from '@trpc/server';
import { authErrorCodes, timeSettingsErrorCodes } from '../../../shared/errors/contracts.ts';
import { knownReason } from '../../core/errors/public-error.ts';
import { logTechnicalFailure } from '../../core/errors/technical-log.ts';
import { databaseAcquisitionFailure } from '../../core/errors/database-failure.ts';
import { AuthFault } from '../auth/errors.ts';
import { authRequest } from '../auth/routes.ts';
import type { AuthRequest } from '../auth/service.ts';
import type { LeaveCenterContext } from '../leave-center/routes.ts';
import { TimeSettingsFault } from './errors.ts';
import type { TimeSettingsService } from './service.ts';

export type TimeSettingsContext = LeaveCenterContext & { timeSettings?: TimeSettingsService };
export async function timeSettingsRoute<T>(context: TimeSettingsContext, work: (service: TimeSettingsService, request: AuthRequest) => Promise<T>) {
  const request = authRequest(context);
  try {
    if (!context.timeSettings) throw new TimeSettingsFault('TIME_SETTINGS_UNAVAILABLE');
    return await work(context.timeSettings, request);
  } catch (error) {
    const acquisition = databaseAcquisitionFailure(error, { requestId: request.requestId, scope: 'time_settings', code: 'TIME_SETTINGS_STORE_FAILURE' });
    if (acquisition) throw acquisition;
    const reason = (error instanceof TimeSettingsFault ? knownReason(error, timeSettingsErrorCodes) : error instanceof AuthFault ? knownReason(error, authErrorCodes) : undefined) ?? 'TIME_SETTINGS_UNAVAILABLE';
    if (reason === 'TIME_SETTINGS_UNAVAILABLE') logTechnicalFailure({ requestId: request.requestId, scope: 'time_settings', operation: 'request', code: 'TIME_SETTINGS_STORE_FAILURE', error });
    const code = reason === 'TIME_SETTINGS_UNAVAILABLE' ? 'SERVICE_UNAVAILABLE' : reason === 'AUTH_REQUIRED' ? 'UNAUTHORIZED'
      : reason === 'AUTH_FORBIDDEN' || reason === 'AUTH_CSRF' ? 'FORBIDDEN' : reason === 'AUTH_RATE_LIMITED' ? 'TOO_MANY_REQUESTS'
      : reason === 'TIME_SETTINGS_CONFLICT' || reason === 'TIME_SETTINGS_OPERATION_CONFLICT' ? 'CONFLICT' : 'BAD_REQUEST';
    const cause = reason.startsWith('AUTH_') ? new AuthFault(reason as AuthFault['reason'], request.requestId) : new TimeSettingsFault(reason as TimeSettingsFault['reason'], request.requestId);
    throw new TRPCError({ code, message: reason, cause });
  }
}
