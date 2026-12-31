import {touchSources} from '../payroll/source-guard.ts';
import {randomUUID} from 'node:crypto';
import {rights,type Input,type Response} from '../../../shared/annual-leave/workflow.ts';
import {permissionCodes} from '../../../shared/permissions/catalog.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {executeWriteOperation} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {NumberingFault} from '../../core/numbering/errors.ts';
import {authTransaction,permissionSetReader} from '../auth/repository.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit} from '../auth/store.ts';
import {issue} from '../annual-leave/service.ts';
import {validate,WorkflowError} from './policy.ts';
import {required} from './routing.ts';
import {list,prepare,commit} from './decision.ts';

export function createWorkflow(db:DatabaseConnection,auth:AuthService,secret:string){
  return async(request:AuthRequest,c:Input):Promise<Result<Response>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),
      module:'leave_config',action:'leave_config.requests',actorUserId:null,actorRoleId:null,
      actorRoleCode:null,entityId:null,result:'success',reasonCode:null};
    try{
      validate(c);
      event.action='leave_config.'+(c.kind==='list'?'requests':c.kind==='review'?'estimate':c.action);
      const value=await db.transaction<Response>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,rights.list,new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },c.kind==='commit'?'write':'read');
        if(!required.every(k=>hasPermission(user,k))||(c.kind!=='list'&&!hasPermission(user,rights[c.action])))
          throw new AuthFault('AUTH_FORBIDDEN');
        const now=new Date();
        let result:Response;
        event.entityId=c.kind==='list'?c.employeeId:c.id??c.employeeId;
        if(c.kind==='list')result={kind:'list',rows:await list(tx,user,c.employeeId,now,secret)};
        else if(c.kind==='review')result={kind:'review',review:(await prepare(tx,user,c,now,secret)).review};
        else{
          await touchSources(tx);
          const receipt=await executeWriteOperation(writeOperationsTransaction(tx),{operationId:c.operationId,
            actorUserId:user.id,operationCode:event.action,input:{employeeId:c.employeeId,id:c.id??null,
              start:c.start??null,end:c.end??null,note:c.note,token:c.token,...(c.fileIds?.length?{files:c.fileIds.join(",")}:{})},now,
            readResponse(raw){
              const r=raw as {id:string;revision:number;number:string};
              if(!isRequestId(r?.id)||!Number.isInteger(r.revision)||typeof r.number!=='string')throw Error('Invalid receipt');
              return r;
            },execute:()=>commit(tx,user,c,now,secret)});
          event.metadata={operationId:c.operationId,replayed:receipt.replayed};
          event.entityId=receipt.value.id;event.entityVersion=receipt.value.revision;
          if(receipt.replayed)event.action='leave_config.replay';
          result={kind:'saved',number:receipt.value.number};
        }
        await access.appendAudit(event);return result;
      });
      return {ok:true,value};
    }catch(e){
      const reason=e instanceof AuthFault?e.reason:e instanceof WorkflowError?e.issue:e instanceof NumberingFault?'series':issue(e);
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',reasonCode:reason}));
      if(e instanceof AuthFault)throw e;
      return {ok:true,value:{kind:'error',issue:reason as Extract<Response,{kind:'error'}>['issue']}};
    }
  };
}
