import {randomUUID} from 'node:crypto';
import {agreements,consentRules} from '../../../database/schema/index.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import {permissionCodes} from '../../../shared/permissions/catalog.ts';
import type {Request,Outcome,Balance,Issue} from '../../../shared/annual-leave/contracts.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection,DatabaseTransaction} from '../../core/database/connection.ts';
import {CalendarError} from '../../core/operational-day/index.ts';
import {executeWriteOperation,WriteOperationConflict} from '../../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../../core/write-operations/repository.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit,AuthUser} from '../auth/store.ts';
import {authTransaction,permissionSetReader,sqlUtc} from '../auth/repository.ts';
import {RevisionConflict} from '../leave-configuration/revision.ts';
import {snapshot,rule,type Snapshot} from './repository.ts';
import {Problem,stop,valid,entitlement,preview,opening} from './engine.ts';
import {statement,due} from './ledger.ts';
import {zero} from './math.ts';

const keys={settings:[],configure:['revision','required','operationId'],balance:['employeeId','before','effective'],
  preview:['employeeId','revision','start','end'],agreement:['employeeId','revision','effective','days','operationId','reference','consentDate']} as const;
export function validate(c:Request){
  if(!c||typeof c!=='object'||typeof c.kind!=='string'||!Object.hasOwn(keys,c.kind)||
    Object.keys(c).some(k=>k!=='kind'&&!(keys[c.kind] as readonly string[]).includes(k)))stop('invalid');
  if(c.kind==='settings')return;
  if(c.kind==='configure'||c.kind==='agreement')if(!isRequestId(c.operationId))stop('invalid');
  if(c.kind==='configure'){
    if(typeof c.required!=='boolean'||!Number.isSafeInteger(c.revision)||c.revision<0)stop('invalid');
    return;
  }
  if(!isRequestId(c.employeeId))stop('invalid');
  if(c.kind==='balance'){
    if(c.before!==undefined&&!isRequestId(c.before))stop('invalid');
    if(c.effective!==undefined&&!valid(c.effective))stop('dates');
    return;
  }
  if(typeof c.revision!=='string'||!/^[a-f0-9]{64}$/.test(c.revision))stop('invalid');
  if(c.kind==='preview'){
    if(!valid(c.start)||!valid(c.end)||c.start>c.end)stop('dates');
  }else{
    if(!valid(c.effective)||!Number.isInteger(c.days)||c.days>4294967295||c.days<1)stop('invalid');
    if(c.reference!==undefined&&(typeof c.reference!=='string'||c.reference.length>160||!c.reference.trim()))stop('consent');
    if(c.consentDate!==undefined&&!valid(c.consentDate))stop('consent');
  }
}
export function authorize(actor:AuthUser,c:Request){
  const rights=c.kind==='settings'||c.kind==='configure'?['leave.entitlement.configure'] as const:
    c.kind==='agreement'?['employees.read','leave.annual.read','leave.balance.read','employees.update','leave.entitlement.update'] as const:
    ['employees.read','leave.annual.read','leave.balance.read'] as const;
  for(const right of rights)if(!hasPermission(actor,right))throw new AuthFault('AUTH_FORBIDDEN');
}
export function issue(e:unknown):Issue{
  if(e instanceof Problem)return e.issue;
  if(e instanceof CalendarError)return 'unsupported';
  if(e instanceof RevisionConflict||e instanceof WriteOperationConflict)return 'stale';
  let cause=e;
  for(let i=0;i<6&&cause&&typeof cause==='object';i++){
    const err=cause as {errno?:number;cause?:unknown};
    if([1062,1213,9007].includes(err.errno??0))return 'stale';
    cause=err.cause;
  }
  throw e;
}
export function readBalance(x:Snapshot,c:Extract<Request,{kind:'balance'|'preview'}>):Outcome{
  const {s,entries,clock,changes,revision,setting}=x;
  const held=x.heldDays??zero;
  if(c.kind==='preview'){
    if(c.revision!==revision)stop('stale');
    if(x.requests?.some(({request:r})=>r.start<=c.end&&r.end>=c.start))stop('booking');
    const available=statement(s,entries,s.today).add(held.scale(-1));
    if(c.start<s.today)due(s,entries,s.today);
    const expected=statement(s,entries,c.start,due(s,entries,c.start)).add(held.scale(-1));
    return {kind:'preview',value:preview(s,c.start,c.end,available,expected)};
  }
  const effective=c.effective??s.today;
  const offset=c.before?entries.findIndex(r=>r.id===c.before)+1:0;
  if(c.before&&!offset)stop('stale');
  const rows=entries.slice(offset,offset+25);
  const value:Balance={revision,rule:setting,today:s.today,effective,resume:clock.day?null:clock.next,
    rate:null,available:null,opening:null,reserved:'0.00',prior:[],history:changes.map(({effective,days,previous})=>({effective,days,previous})),
    last:entries.find(r=>r.effective<=s.today)?.effective??null,pending:false,
    entries:rows.map(({from,through,effective,amount,kind,source,year})=>({from,through,effective,amount:amount.text(),kind,source,year})),
    next:offset+25<entries.length?rows[24].id:null};
  try{const {minimum,days,monthly}=entitlement(s,effective);value.rate={minimum,days,monthly}}catch(e){value.issue=issue(e)}
  try{
    const o=opening(s);
    value.opening=o.initial.text();value.reserved=o.reserved.add(held).text();
    value.prior=s.opening.bookings.map(({reference,start,end,days,included})=>({reference,start,end,days,included}));
    value.available=statement(s,entries,s.today).add(held.scale(-1)).text();
    const missing=due(s,entries,s.today);
    value.pending=!entries.some(r=>r.kind==='opening')||missing.length>0;
    if(c.effective)value.postedAsOf=statement(s,entries,effective).text();
  }catch(e){value.issue??=issue(e)}
  return {kind:'balance',value};
}
export function agreement(x:Snapshot,c:Extract<Request,{kind:'agreement'}>){
  if(c.revision!==x.revision)stop('stale');
  if(!x.clock.day)stop('gap');
  const {s,setting,changes}=x;
  const {days:previous,minimum}=entitlement(s,c.effective);
  if(c.days<minimum)stop('minimum');
  if(c.days===previous)stop('invalid');
  if(c.effective<s.today||x.entries.some(r=>r.kind==='monthly'&&r.through>=c.effective))stop('settlement');
  const required=setting.required&&c.days<previous;
  if(required?(!c.reference?.trim()||!c.consentDate||c.consentDate>s.today):c.reference!==undefined||c.consentDate!==undefined)stop('consent');
  // A new earlier increase must not turn an existing future change into an undocumented reduction.
  const next=changes.findLast(a=>a.effective>c.effective);
  if(next&&changes.find(a=>a.effective===next.effective)!.days<c.days)stop('future');
  return {effective:c.effective,days:c.days,previous,ruleRevision:setting.revision,required:setting.required,
    consentDate:c.consentDate??null,reference:c.reference?.trim()??null,revision:changes.reduce((n,a)=>Math.max(n,a.revision),0)+1};
}
async function persist(tx:DatabaseTransaction,c:Extract<Request,{kind:'agreement'|'configure'}>,actorId:string,now:Date,secret:string){
  const at=sqlUtc(now);
  if(c.kind==='configure'){
    const current=await rule(tx,true);
    if(c.revision!==current.revision||c.required===current.required)stop('stale');
    const revision=current.revision+1;
    await tx.insert(consentRules).values({revision,required:c.required,actorId,at});
    return {id:c.operationId,revision};
  }
  const row=agreement(await snapshot(tx,c.employeeId,now,secret,true),c);
  await tx.insert(agreements).values({...row,employeeId:c.employeeId,actorId,at});
  return {id:c.employeeId,revision:row.revision};
}
export function createAnnualService(db:DatabaseConnection,auth:AuthService,secret:string){
  return async(request:AuthRequest,c:Request):Promise<Result<Outcome>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),module:'leave_config',
      action:'leave_config.balance',actorUserId:null,actorRoleId:null,actorRoleCode:null,entityId:null,reasonCode:null,result:'success'};
    try{
      validate(c);
      const config=c.kind==='settings'||c.kind==='configure';
      event.action='leave_config.'+(config?'consent':c.kind==='preview'?'estimate':c.kind);
      const value=await db.transaction<Outcome>(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,config?'leave.entitlement.configure':'employees.read',new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },'operationId' in c?'write':'read');
        authorize(user,c);
        const now=new Date();
        if('employeeId' in c)event.entityId=c.employeeId;
        let response:Outcome;
        if(c.kind==='settings')response={kind:'settings',rule:await rule(tx,false)};
        else if(c.kind==='balance'||c.kind==='preview')response=readBalance(await snapshot(tx,c.employeeId,now,secret,false),c);
        else{
          const result=await executeWriteOperation(writeOperationsTransaction(tx),{
            operationId:c.operationId,actorUserId:user.id,operationCode:event.action,input:{payload:JSON.stringify(c)},now,
            readResponse(raw){const r=raw as {id:string;revision:number};if(!isRequestId(r?.id)||!Number.isInteger(r.revision))throw Error('Invalid receipt');return r},
            execute:()=>persist(tx,c,user.id,now,secret)
          });
          event.metadata={operationId:c.operationId,replayed:result.replayed};
          if(result.replayed)event.action='leave_config.replay';
          else {
            const version=result.value.revision;
            if(version>1)event.beforeValues={version:version-1};
            event.afterValues={version};
          }
          response={kind:'saved',id:result.value.id};
        }
        await access.appendAudit(event);
        return response;
      });
      return {ok:true,value};
    }catch(e){
      const reason=e instanceof AuthFault?e.reason:issue(e);
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',reasonCode:reason}));
      if(e instanceof AuthFault)throw e;
      return {ok:true,value:{kind:'issue',issue:reason as Issue}};
    }
  };
}
