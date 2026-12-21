import { TRPCError } from '@trpc/server';
import { authRequest } from '../auth/routes.ts';
import { AuthFault } from '../auth/errors.ts';
import { UsersFault } from '../users/errors.ts';
import { PasswordBusyError } from '../../core/auth/password.ts';
import { databaseAcquisitionFailure } from '../../core/errors/database-failure.ts';
import { logTechnicalFailure } from '../../core/errors/technical-log.ts';
import type { AuthRequest } from '../auth/service.ts';
import type { TimeSettingsContext } from '../time-settings/routes.ts';
import type { Result } from '../../../shared/leave-configuration/contracts.ts';
import { InvalidConfiguration } from './validation.ts';
import type { ConfigurationService } from './service.ts';

export type ConfigContext=TimeSettingsContext & {leaveConfig?:ConfigurationService};
export async function configRoute<T>(context:ConfigContext,work:(service:ConfigurationService,request:AuthRequest)=>Promise<Result<T>>):Promise<Result<T>>{
  const request=authRequest(context);
  try{
    if(!context.leaveConfig)throw Error('Unavailable');
    return await work(context.leaveConfig,request);
  }catch(error){
    if(error instanceof InvalidConfiguration)return {ok:false,problem:error.problem};
    if(error instanceof AuthFault||error instanceof UsersFault||error instanceof PasswordBusyError){
      const cause=error instanceof PasswordBusyError?new AuthFault('AUTH_RATE_LIMITED',request.requestId):error;
      const code=cause.reason==='AUTH_RATE_LIMITED'?'TOO_MANY_REQUESTS':
        cause.reason==='AUTH_REQUIRED'||cause.reason==='USERS_REAUTH_FAILED'?'UNAUTHORIZED':'FORBIDDEN';
      throw new TRPCError({code,cause,message:cause.reason});
    }
    const details={requestId:request.requestId,scope:'leave_config',code:'LEAVE_CONFIG_STORE_FAILURE'} as const;
    const acquisition=databaseAcquisitionFailure(error,details);
    if(acquisition)throw acquisition;
    logTechnicalFailure({...details,operation:'request',error});
    throw new TRPCError({code:'INTERNAL_SERVER_ERROR'});
  }
}
