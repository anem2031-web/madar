import {NumberingFault} from '../../core/numbering/errors.ts';
import {editable,flow,readFlow,writeFlow} from './workflow.ts';
import {touchSources} from './source-guard.ts';
import {workflowRights} from '../../../shared/payroll/contracts.ts';
import {createHmac,randomUUID} from 'node:crypto';
import {payrollPolicies} from '../../../database/schema/index.ts';
import {payrollAccess,type Command,type Reply} from '../../../shared/payroll/contracts.ts';
import {permissionCodes,type PermissionCode} from '../../../shared/permissions/catalog.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {executeWriteOperation} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {authTransaction,permissionSetReader,sqlUtc} from '../auth/repository.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit} from '../auth/store.ts';
import {issue} from '../annual-leave/service.ts';
import {valid} from '../annual-leave/engine.ts';
import {Rule} from '../leave-requests/operation-rules.ts';
import {ensure,PayrollError} from './calculation.ts';
import {assemble,current,list,opened,persist,policy,sources} from './repository.ts';

export function required(c:Command):PermissionCode[]{
  ensure(c&&['list','open','preview','save','configure','workflow'].includes(c.op));
  const codes:PermissionCode[]=[...payrollAccess];
  if(c.op==='workflow'){
    ensure(typeof c.action==='string'&&Object.hasOwn(workflowRights,c.action));
    for(const k of workflowRights[c.action])codes.push(`payroll.${k}`);
  }
  if(c.op==='configure')codes.push('payroll.configure');
  if(c.op==='save'||c.op==='preview')codes.push('payroll.prepare');
  return codes;
}
export function validate(c:Command){
  if(c.op==='list')return;
  if(c.op!=='configure')ensure(typeof c.month==='string'&&valid(c.month+'-01'));
  if(c.op==='open')return;
  ensure(Number.isSafeInteger(c.revision)&&c.revision>=0);
  if(c.op==='workflow'){
    if(c.employeeId!==undefined)ensure(isRequestId(c.employeeId));
    if(c.entryId!==undefined)ensure(c.entryId===''||isRequestId(c.entryId));
    ensure(c.revision>0&&Number.isSafeInteger(c.version)&&c.version>=0);
    if(!['review','slip','print','download'].includes(c.action))ensure(isRequestId(c.operationId));
    return;
  }
  if(c.op!=='preview')ensure(isRequestId(c.operationId));
  if(c.op==='configure'){
    ensure(Number.isInteger(c.day)&&c.day>=1&&c.day<=31);
    return;
  }
  ensure(c.inputs&&typeof c.inputs==='object'&&!Array.isArray(c.inputs)&&Object.keys(c.inputs).every(isRequestId));
  if(c.op==='save')ensure(typeof c.digest==='string'&&/^[0-9a-f]{64}$/.test(c.digest));
}
export function createPayroll(db:DatabaseConnection,auth:AuthService,secret:string){
  return async(request:AuthRequest,c:Command):Promise<Result<Reply>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),
      module:'payroll',action:'payroll.list',actorUserId:null,actorRoleId:null,actorRoleCode:null,
      entityId:null,result:'success',reasonCode:null};
    try{
      const codes=required(c);
      const write=c.op==='configure'||c.op==='save'||(c.op==='workflow'&&!['review','slip','print','download'].includes(c.action));
      event.action='payroll.'+(c.op==='workflow'?c.action:c.op);
      const value=await db.transaction<Reply>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,'payroll.read',new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },write?'write':'read');
        if(!codes.every(code=>hasPermission(user,code)))throw new AuthFault('AUTH_FORBIDDEN');
        validate(c);
        const now=new Date();
        let result:Reply;
        const bankAccess=hasPermission(user,'payroll.prove')||hasPermission(user,'payroll.reverse')||hasPermission(user,'payroll.reconcile');
        if(write){
          const receipt=await executeWriteOperation(writeOperationsTransaction(tx),{
            operationId:c.operationId!,actorUserId:user.id,operationCode:event.action,now,
            input:{digest:createHmac('sha256',secret).update(JSON.stringify(c)).digest('hex')},
            readResponse(raw){
              const r=raw as {id:string|null};
              ensure(r&&(r.id===null||isRequestId(r.id)));return r;
            },
            execute:async()=>{
              if(c.op==='workflow')return {id:await writeFlow(tx,c,user.id,now,secret)};
              const config=await policy(tx);
              if(c.op==='configure'){
                ensure((config?.revision??0)===c.revision,'stale');
                await touchSources(tx);
                await tx.insert(payrollPolicies).values({revision:c.revision+1,day:c.day,actorId:user.id,at:sqlUtc(now)});
                return {id:null};
              }
              ensure(config,'setup');
              const run=await current(tx,c.month,true);
              ensure((run?.revision??0)===c.revision,'stale');
              if(run)await editable(tx,run);
              const draft=assemble(await sources(tx,c.month),config,c.month,c.revision,c.inputs,secret);
              ensure(c.digest===draft.digest,'stale');
              return {id:await persist(tx,draft,run?.id,user.id,sqlUtc(now))};
            }
          });
          event.entityId=receipt.value.id;
          event.metadata={operationId:c.operationId,replayed:receipt.replayed};
          result={op:'saved'};
        }else if(c.op==='workflow'){
          event.entityId=(await current(tx,c.month))?.id??null;
          result=await readFlow(tx,c,user.id,bankAccess);
        }else if(c.op==='list')result=await list(tx);
        else{
          const run=await current(tx,c.month);
          event.entityId=run?.id??null;
          if(c.op==='open'){
            ensure(run,'stale');result={op:'open',draft:await opened(tx,run),flow:await flow(tx,run,user.id,false,bankAccess)};
          }else{
            ensure((run?.revision??0)===c.revision,'stale');
            const config=await policy(tx);ensure(config,'setup');
            result={op:'preview',draft:assemble(await sources(tx,c.month),config,c.month,c.revision,c.inputs,secret)};
          }
        }
        await access.appendAudit(event);
        return result;
      });
      return {ok:true,value};
    }catch(e){
      let code: string='unavailable';
      try{
        code=e instanceof NumberingFault?'series':e instanceof AuthFault?e.reason:e instanceof PayrollError?e.code:e instanceof Rule?'invalid':
          issue(e)==='stale'?'stale':issue(e)==='unsupported'?'calendar':'unavailable';
      }finally{
        await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:code==='unavailable'?'failed':'denied',reasonCode:code}));
      }
      if(e instanceof AuthFault)throw e;
      return {ok:true,value:{op:'error',code:code as Extract<Reply,{op:'error'}>['code']}};
    }
  };
}
