import {createPersonnel} from '../personnel.ts';
import {createWorkspace} from '../workspace.ts';
import {touchSources} from '../payroll/source-guard.ts';
import {createPayroll} from '../payroll/service.ts';
import {createOperations} from '../leave-requests/operations.ts';
import {createInbox} from '../leave-requests/inbox.ts';
import {createFileService} from '../leave-requests/files.ts';
import {createWorkflow} from '../leave-requests/service.ts';
import {createAnnualService} from '../annual-leave/service.ts';
import {randomUUID} from 'node:crypto';
import type {Command,ConfigView,Preview,PreviewInput,Query,Receipt,Result,SaveInput} from '../../../shared/leave-configuration/contracts.ts';
import { permissionCodes } from '../../../shared/permissions/catalog.ts';
import { isRequestId } from '../../../shared/errors/contracts.ts';
import type { DatabaseConnection, DatabaseTransaction } from '../../core/database/connection.ts';
import { executeWriteOperation, WriteOperationConflict } from '../../core/write-operations/service.ts';
import { writeOperationsTransaction } from '../../core/write-operations/repository.ts';
import { AuthFault } from '../auth/errors.ts';
import type { AuthRequest,AuthService } from '../auth/service.ts';
import type { AuthAudit,AuthUser } from '../auth/store.ts';
import { authTransaction, permissionSetReader } from '../auth/repository.ts';
import type {UsersService} from '../users/service.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import { authorize, basePermissions, queryFor, review } from './policy.ts';
import { RevisionConflict } from './revision.ts';
import { load } from './repository.ts';
import { persist } from './persist.ts';
import { InvalidConfiguration, fail, previewInput,queryInput,saveInput } from './validation.ts';

function receipt(raw:unknown):Receipt {
  const r=raw as Receipt;
  if(!r||!isRequestId(r.id)||!Number.isSafeInteger(r.revision)||r.revision<1)throw Error('Invalid receipt');
  return {id:r.id,revision:r.revision};
}
function collision(cause:unknown) {
  for(let i=0;i<6 && cause && typeof cause==='object';i++){
    const e=cause as {errno?:number;cause?:unknown};
    if(e.errno===1062||e.errno===1213||e.errno===9007)return true;
    cause=e.cause;
  }
  return false;
}
export function createConfigurationService(db:DatabaseConnection,auth:AuthService,accounts:UsersService,secret:string) {
  async function guarded<T>(request:AuthRequest,q:Query,c:Command|undefined,operationId:string|undefined,
    work:(tx:DatabaseTransaction,actor:AuthUser,now:Date,event:AuthAudit)=>Promise<T>):Promise<Result<T>>{
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),module:'leave_config',
      action:'leave_config.'+(operationId?c!.kind:c?'preview':q.search!==undefined?'search':'read'),
      actorUserId:null,actorRoleId:null,actorRoleCode:null,entityId:q.userId??null,reasonCode:null,result:'success',
      ...(operationId?{metadata:{operationId}}:{})};
    try{
      return await db.transaction<Result<T>>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user:actor}=await auth.authorizeInTransaction(access,request,basePermissions[q.section],new Date(),user=>{
          event.actorRoleId=user.roleId;event.actorUserId=user.id;event.actorRoleCode=user.roleCode;
        },operationId?'write':'read');
        authorize(actor,q,c);
        if(operationId&&q.section==='holidays')await touchSources(tx);
        let value:T;
        try{
          value=await work(tx,actor,new Date(),event);
        }catch(error){
          if(!(error instanceof RevisionConflict))throw error;
          await access.appendAudit({...event,result:'denied',reasonCode:error.problem});
          return {ok:false,problem:error.problem};
        }
        await access.appendAudit(event);
        return {ok:true,value};
      });
    }catch(error){
      const reason=error instanceof InvalidConfiguration?error.problem:
        error instanceof WriteOperationConflict||collision(error)?'stale':undefined;
      if(!reason&&!(error instanceof AuthFault))throw error;
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',
        reasonCode:error instanceof AuthFault?error.reason:reason!}));
      if(error instanceof AuthFault)throw error;
      return {ok:false,problem:reason!};
    }
  }
  async function read(request:AuthRequest,raw:Query):Promise<Result<ConfigView>>{
    await auth.checkMutation(request);
    const q=queryInput(raw);
    return guarded(request,q,undefined,undefined,async(tx,actor,now,event)=>{
      const {view}=await load(tx,actor,q,now);
      if (q.section==='annual' && !hasPermission(actor,'leave.types.read')) view.definitions=[];
      event.metadata={count:q.search!==undefined?view.people.length:view.history.length};
      return view;
    });
  }
  async function preview(request:AuthRequest,raw:PreviewInput):Promise<Result<Preview>>{
    await auth.checkMutation(request);
    const {command:c,revision}=previewInput(raw),q=queryFor(c);
    return guarded(request,q,c,undefined,async(tx,actor,now)=>{
      const s=await load(tx,actor,q,now,c,false,revision);
      if(s.view.revision!==revision)fail('stale');
      return review(c,s,actor,secret);
    });
  }
  async function save(request:AuthRequest,raw:SaveInput):Promise<Result<Receipt>>{
    await auth.checkMutation(request);
    const {command:c,revision,token,operationId,currentPassword}=saveInput(raw),q=queryFor(c);
    const verified=c.kind==='link'?await accounts.reauthenticate(request,'users.link_employee',currentPassword!,c.userId, actor=>{
      if(actor.id===c.userId)throw new AuthFault('AUTH_FORBIDDEN');
      authorize(actor,q,c);
    }):null;
    return guarded(request,q,c,operationId,async(tx,actor,now,event)=>{
      if(verified&&(verified.id!==actor.id||verified.authVersion!==actor.authVersion||verified.passwordHash!==actor.passwordHash))throw new AuthFault('AUTH_REQUIRED');
      const operationCode='leave_config.'+c.kind;
      // Use the central claim-and-lock path directly. A new operation does not need
      // a second, speculative receipt lookup. Existing receipts still undergo all replay checks.
      const result=await executeWriteOperation(writeOperationsTransaction(tx),{
        operationId,actorUserId:actor.id,operationCode,input:{command:JSON.stringify(c),revision,token},now,readResponse:receipt,
        execute:async()=>{
          const sources=await load(tx,actor,q,now,c,true,revision);
          if(sources.view.revision!==revision)fail('stale');
          const checked=review(c,sources,actor,secret);
          if(checked.token!==token)fail('stale');
          if(checked.warnings.length)fail(checked.warnings[0]);
          return persist(tx,sources.view,c,actor.id,now,auth.securityKey('users:reauth:'+actor.id));
        }
      });
      event.entityId=result.value.id;event.entityVersion=result.value.revision;
      event.metadata={operationId,replayed:result.replayed};
      if(result.replayed)event.action='leave_config.replay';
      else{
        if(revision)event.beforeValues={version:revision};
        event.afterValues={version:result.value.revision};
      }
      return result.value;
    });
  }
  return {read,preview,save,personnel:createPersonnel(db,auth),workspace:createWorkspace(db,auth),annual:createAnnualService(db,auth,secret),payroll:createPayroll(db,auth,secret),operations:createOperations(db,auth,secret),inbox:createInbox(db,auth),file:createFileService(db,auth),workflow:createWorkflow(db,auth,secret)};
}
export type ConfigurationService=ReturnType<typeof createConfigurationService>;
