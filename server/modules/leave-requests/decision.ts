import {randomUUID,createHmac} from 'node:crypto';
import {and,eq,desc} from 'drizzle-orm';
import {leaveRequests,requestSteps,annualEntries,annualReferrals,settlements,numberingIssuances,roles} from '../../../database/schema/index.ts';
import {rights,type Change,type Row,type State,type Operation,type Review} from '../../../shared/annual-leave/workflow.ts';
import {activePolicy} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {issueNumber} from '../../core/numbering/issue.ts';
import {writeInputHash} from '../../core/write-operations/service.ts';
import {shiftDate} from '../../core/operational-day/index.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {sqlUtc} from '../auth/repository.ts';
import type {AuthUser} from '../auth/store.ts';
import {snapshot} from '../annual-leave/repository.ts';
import {preview} from '../annual-leave/engine.ts';
import {annualCoverage} from '../annual-leave/coverage.ts';
import {Days} from '../annual-leave/math.ts';
import {statement,openingEntries,sum,due} from '../annual-leave/ledger.ts';
import {referAnnualShortfall} from '../settlements/annual.ts';
import {records,held,type RecordRow} from './records.ts';
import {allocate,total,fail,destination} from './policy.ts';
import {eligible,candidates,canAct,type Route} from './routing.ts';

type Current=Awaited<ReturnType<typeof snapshot>>;
function routeFor(x:Current,row?:RecordRow):Route{
  const r=x.routing;
  if(row&&r?.options.scope!=='pending')return {roleId:row.step.roleId,backupId:row.step.backupId};
  return {roleId:r?.approverRole??'',backupId:r?.approverBackup??null};
}
export async function list(tx:Tx,user:AuthUser,employeeId:string,now:Date,secret:string){
  const x=await snapshot(tx,employeeId,now,secret,false);
  const all=await records(tx,employeeId,false,true);
  const people=await candidates(tx,false);
  const rows:Row[]=all.map(row=>{
    const {request:r,step}=row;
    const actions:Operation[]=['approve','reject','return','resubmit','withdraw'];
    return {id:r.id,state:r.state as State,number:row.number,start:r.start,end:r.end,days:r.days,
      note:step.note,deadline:step.deadline,held:total(held([row])).text(),
      used:r.state==='approved'?total(step.allocations).text():'0.00',
      actions:actions.filter(a=>canAct(user,row,a,people,routeFor(x,row)))};
  });
  if(hasPermission(user,rights.settlement)){
    const links=await tx.select({id:annualReferrals.requestId,number:numberingIssuances.formattedNumber,
      n:settlements.numerator,d:settlements.denominator,state:settlements.state}).from(annualReferrals)
      .innerJoin(settlements,eq(settlements.id,annualReferrals.settlementId))
      .innerJoin(numberingIssuances,eq(numberingIssuances.id,settlements.issuanceId))
      .where(eq(settlements.employeeId,employeeId)).orderBy(desc(annualReferrals.decisionRevision));
    for(const row of rows){
      const l=links.find(a=>a.id===row.id);
      if(l)row.settlement={number:l.number,days:new Days(BigInt(l.n),BigInt(l.d)).text(),state:l.state};
    }
  }
  return rows;
}

export async function prepare(tx:Tx,user:AuthUser,c:Change,now:Date,secret:string){
  const lock=c.kind==='commit',x=await snapshot(tx,c.employeeId,now,secret,lock);
  const {s,entries,requests}=x;
  if(!x.clock.day)fail('gap');
  const row=c.action==='submit'?undefined:requests.find(r=>r.request.id===c.id)??fail('stale');
  const start=row?.request.start??c.start!,end=row?.request.end??c.end!;
  const route=routeFor(x,row),people=await candidates(tx,lock);
  const decision=['approve','reject','return'].includes(c.action);
  if(decision&&people.some(p=>p.id===user.id&&p.employeeId===c.employeeId))fail('self');
  if(row&&!canAct(user,row,c.action,people,route))fail('blocked');
  if(c.action==='submit'&&start<s.today&&!hasPermission(user,rights.retroactive))fail('blocked');
  if(c.action==='return'&&(!s.routing?.completionDays||s.routing.reminderDays===undefined))fail('followUp');
  const calculate=['submit','resubmit','approve'].includes(c.action);
  const candidatesForTask=eligible(people,route,c.employeeId);
  if(calculate&&!candidatesForTask.length)fail('noApprover');
  const policy=(calculate?activePolicy(s.policies,start):s.policies.find(p=>p.id===row?.request.policyId));
  if(!policy&&calculate)fail('policy');
  const other=held(requests,c.id),otherHolds=total(other);
  let calculation=row?.step.calculation,parts=row?.step.allocations??[];
  let balance=otherHolds;
  if(calculate){
    if(c.action==='submit'&&s.policies.some(p=>p.effective&&p.effective<=end&&
      (p.id===policy!.id||p.effective>start)&&['submission','approval'].includes(p.rules.evidence)))fail('evidence');
    balance=statement(s,entries,s.today);
    // The retroactive submission window is checked at first filing, not again while waiting for a decision.
    const source=row?{...s,routing:{...s.routing,retro:'unlimited' as const}}:s;
    const expected=statement(s,entries,start).add(sum(due(s,entries,start))).add(otherHolds.scale(-1));
    calculation=preview(source,start,end,balance.add(otherHolds.scale(-1)),expected);
    const through=shiftDate(end,calculation.extension);
    if(requests.some(({request:r,step})=>r.id!==c.id&&r.start<=through&&shiftDate(r.end,step.calculation.extension)>=start))fail('overlap');
    const {covered}=annualCoverage(calculation.days,balance,otherHolds);
    parts=allocate(s,entries,other,covered);
  }
  if(!calculation)fail('stale');
  const [role]=await tx.select({name:roles.name}).from(roles).where(eq(roles.id,route.roleId));
  const token=createHmac('sha256',secret).update(JSON.stringify([user.id,c.employeeId,c.action,c.id,start,end,
    c.note,x.revision,route,candidatesForTask.map(p=>p.id),calculation,parts])).digest('hex');
  const review:Review={token,name:policy?.definition.name??'',nameEn:policy?.definition.nameEn??'',
    number:row?.number,route:role?.name,preview:calculate?calculation:undefined};
  return {x,row,route,review,calculation,parts,policy,start,end,balance,otherHolds};
}

export async function commit(tx:Tx,user:AuthUser,c:Extract<Change,{kind:'commit'}>,now:Date,secret:string){
  const {x,row,route,review,calculation,parts,policy,start,end,balance,otherHolds}=await prepare(tx,user,c,now,secret);
  if(review.token!==c.token)fail('stale');
  const id=row?.request.id??randomUUID(),employeeId=c.employeeId,revision=(row?.request.revision??0)+1;
  const state=destination[c.action],at=sqlUtc(now),actorId=user.id;
  let number=row?.number;
  if(!row){
    const issuance=await issueNumber(tx,{prefix:'Lev',targetId:id,actorId,now,operationId:c.operationId,
      payloadHash:writeInputHash('leave_requests.issue',{employeeId,start,end,token:c.token})});
    number=issuance.formattedNumber;
    await tx.insert(leaveRequests).values({id,employeeId,issuanceId:issuance.id,policyId:policy!.id,
      submittedBy:actorId,submittedAt:at,start,end,days:calculation.days,state,revision});
  }else{
    const [result]=await tx.update(leaveRequests).set({state,revision,days:calculation.days})
      .where(and(eq(leaveRequests.id,id),eq(leaveRequests.revision,revision-1)));
    if(result.affectedRows!==1)fail('stale');
  }
  const deadline=state==='returned'?shiftDate(x.s.today,x.s.routing!.completionDays!):null;
  await tx.insert(requestSteps).values({requestId:id,revision,action:c.action,actorId,at,note:c.note.trim(),
    ...route,deadline,reminder:deadline?shiftDate(deadline,-x.s.routing!.reminderDays!):null,
    calculation,allocations:state==='rejected'||state==='withdrawn'?[]:parts,basis:review.token});
  if(state==='approved'){
    const initial=x.entries.some(e=>e.kind==='opening')?[]:openingEntries(x.s).map(e=>({
      id:randomUUID(),employeeId,kind:'opening',source:e.source,part:e.part,effective:e.effective,
      numerator:String(e.amount.n),denominator:String(e.amount.d),actorId,at,
      details:{year:e.year,from:e.from,through:e.through,revision:x.revision}}));
    const usage=parts.map((p,part)=>({id:randomUUID(),employeeId,kind:'used',source:id,part,effective:x.s.today,
      numerator:String(-BigInt(p.n)),denominator:p.d,actorId,at,details:{year:p.year,from:start,through:end,revision:x.revision}}));
    if(usage.length)await tx.insert(annualEntries).values([...initial,...usage]);
    await referAnnualShortfall(tx,{requestId:id,revision,actor:{id:user.id,roleId:user.roleId,roleCode:user.roleCode},
      operationId:c.operationId,now,balanceBeforeConsumption:balance,otherHolds});
  }
  return {id,revision,number:number!};
}
