import {payrollAccess} from '../../../shared/payroll/contracts.ts';
import {touchSources} from '../payroll/source-guard.ts';
import {createHash,randomUUID} from 'node:crypto';
import {roles,leaveTypeDefinitions} from '../../../database/schema/index.ts';
import {permits,decisions,type Command,type Data,type Write} from '../../../shared/annual-leave/operations.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import {permissionCodes,type PermissionCode} from '../../../shared/permissions/catalog.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {executeWriteOperation} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {NumberingFault} from '../../core/numbering/errors.ts';
import {authTransaction,permissionSetReader,sqlUtc} from '../auth/repository.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit} from '../auth/store.ts';
import {issue} from '../annual-leave/service.ts';
import {WorkflowError} from './policy.ts';
import {required} from './routing.ts';
import {readCases,writeCase} from './cases.ts';
import {readWages,salary,moneyList,resolve} from './finance.ts';
import {Rule,check,settings,configure,fileRight} from './operation-rules.ts';
export function needs(c:Command):PermissionCode[]{
  switch(c.op){
    case 'settings':case 'configure':return [permits.configure,'leave.types.read'];
    case 'wages':return [permits.wages];
    case 'salary':return [permits.wages,permits.salary];
    case 'money':return [rights.settlement];
    case 'reviewMoney':case 'approveMoney':return [rights.settlement,permits[c.op]];
    case 'cases':case 'choices':return [...required];
    case 'decide':check(decisions.includes(c.decision));return [...required];
    case 'file':check(c.input&&isRequestId(c.input.employeeId));return [...required,fileRight(c.input.kind)];
    default:throw new Rule('invalid');
  }
}
function writing(c:Command):c is Write{return ['configure','salary','file','decide','reviewMoney','approveMoney'].includes(c.op)}
export function createOperations(db:DatabaseConnection,auth:AuthService,secret:string){
  return async(request:AuthRequest,c:Command):Promise<Result<Data>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),
      module:'leave_config',action:'leave_config.ops_cases',actorUserId:null,actorRoleId:null,
      actorRoleCode:null,entityId:null,result:'success',reasonCode:null};
    try{
      check(c&&typeof c==='object');
      const codes=needs(c);
      event.action='leave_config.ops_'+(c.op==='decide'?c.decision:c.op).toLowerCase();
      const value=await db.transaction<Data>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,'employees.read',new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },writing(c)?'write':'read');
        if(!codes.every(k=>hasPermission(user,k)))throw new AuthFault('AUTH_FORBIDDEN');
        if('employeeId' in c&&c.employeeId!==undefined)check(isRequestId(c.employeeId));
        if('id' in c)check(isRequestId(c.id));
        if('page' in c)check(Number.isSafeInteger(c.page)&&c.page>=0&&c.page<=100000);
        const canReadPayroll=payrollAccess.every(code=>hasPermission(user,code));
        const now=new Date(),at=sqlUtc(now);
        let result:Data;
        if(writing(c)){
          check(isRequestId(c.operationId));
          if(c.op==='salary'||c.op==='approveMoney'||c.op==='decide'||c.op==='file')await touchSources(tx);
          const receipt=await executeWriteOperation(writeOperationsTransaction(tx),{operationId:c.operationId,
            actorUserId:user.id,operationCode:event.action,input:{digest:createHash('sha256').update(JSON.stringify(c)).digest('hex')},now,
            readResponse(raw){
              const r=raw as {id:string;number:string};
              check(isRequestId(r?.id)&&typeof r.number==='string');return r;
            },execute:()=>{
              switch(c.op){
                case 'configure':return configure(tx,c,user.id,at);
                case 'salary':return salary(tx,c,user.id,at);
                case 'reviewMoney':case 'approveMoney':return resolve(tx,c,user.id,at,now,secret,canReadPayroll);
                case 'file':case 'decide':return writeCase(tx,user,c,now,secret);
              }
            }});
          event.metadata={operationId:c.operationId,replayed:receipt.replayed};event.entityId=receipt.value.id;
          result={op:'saved',number:receipt.value.number};
        }else if(c.op==='wages'){
          check(isRequestId(c.employeeId));event.entityId=c.employeeId;result=await readWages(tx,c.employeeId);
        }else if(c.op==='cases'||c.op==='money'){
          check(Number.isInteger(c.page));
          result=c.op==='cases'?await readCases(tx,user,c.page,c.employeeId,c.due===true):await moneyList(tx,c.page,hasPermission(user,permits.wages),canReadPayroll);
        }else{
          const admin=c.op==='settings',list=await settings(tx);
          const defs=admin?await tx.select().from(leaveTypeDefinitions):[];
          result={op:c.op,setup:{settings:list.filter(s=>admin||s.enabled&&hasPermission(user,fileRight(s.kind))),
            roles:admin?await tx.select({id:roles.id,name:roles.name,code:roles.code}).from(roles):[],
            types:defs.filter(d=>d.policyJson.balanceEffect==='none').map(d=>({id:d.id,name:d.name,nameEn:d.nameEn,version:d.version,pay:d.policyJson.payMode}))}};
        }
        await access.appendAudit(event);return result;
      });
      return {ok:true,value};
    }catch(e){
      const code=e instanceof AuthFault?e.reason:e instanceof Rule?e.message:e instanceof WorkflowError?e.issue:e instanceof NumberingFault?'series':issue(e);
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',reasonCode:code}));
      if(e instanceof AuthFault)throw e;
      return {ok:true,value:{op:'problem',code}};
    }
  };
}
