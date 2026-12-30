import {randomUUID} from 'node:crypto';
import {desc,eq} from 'drizzle-orm';
import {annualReferrals,leaveRequests,settlements} from '../../../database/schema/settlements.ts';
import type {DatabaseTransaction} from '../../core/database/connection.ts';
import {issueNumber} from '../../core/numbering/issue.ts';
import {writeInputHash,WriteOperationConflict} from '../../core/write-operations/service.ts';
import {authTransaction,sqlUtc} from '../auth/repository.ts';
import {Days,zero} from '../annual-leave/math.ts';
import {annualCoverage} from '../annual-leave/coverage.ts';

type Decision = {
  requestId:string; revision:number; actor:{id:string;roleId:string;roleCode:string};
  operationId:string; now:Date; balanceBeforeConsumption:Days; otherHolds:Days;
};
type Prior={id:string;state:string;amount:Days;shortfall:Days;revision:number};
export function referralPlan(shortfall:Days,prior?:Prior){
  if(shortfall.n<0n)throw new WriteOperationConflict();
  if(!prior)return shortfall.n===0n?null:{kind:'create',amount:shortfall} as const;
  const delta=shortfall.add(prior.shortfall.scale(-1));
  if(prior.state==='pending'){
    const amount=prior.amount.add(delta);
    return {kind:amount.n===0n?'close':'update',amount} as const;
  }
  if(prior.state!=='resolved'&&prior.state!=='closed')throw new WriteOperationConflict();
  return delta.n===0n?null:{kind:'create',amount:delta} as const;
}

// Internal only. The approval service owns the receipt, access checks, employee lock,
// decision and ledger. Any error must abort that same transaction.
export async function referAnnualShortfall(tx:DatabaseTransaction,input:Decision){
  const {requestId,revision,actor,operationId,now}=input;
  const [request]=await tx.select().from(leaveRequests).where(eq(leaveRequests.id,requestId)).for('update');
  const cancelled=request?.state==='cancelled'&&request.days===0;
  if(!request||(!cancelled&&request.state!=='approved')||request.revision!==revision)throw new WriteOperationConflict();
  const {covered,shortfall}=cancelled?{covered:zero,shortfall:zero}:annualCoverage(request.days,input.balanceBeforeConsumption,input.otherHolds);
  const [last]=await tx.select().from(annualReferrals).where(eq(annualReferrals.requestId,requestId))
    .orderBy(desc(annualReferrals.decisionRevision)).limit(1).for('update');
  let prior:Prior|undefined;
  if(last){
    const previous=new Days(BigInt(last.shortfallN),BigInt(last.shortfallD));
    if(last.decisionRevision===revision){
      if(previous.add(shortfall.scale(-1)).n!==0n||last.actorId!==actor.id)throw new WriteOperationConflict();
      return last.settlementId;
    }
    if(last.decisionRevision>revision)throw new WriteOperationConflict();
    const [row]=await tx.select().from(settlements).where(eq(settlements.id,last.settlementId)).for('update');
    if(!row||row.employeeId!==request.employeeId||row.unit!=='days')throw new WriteOperationConflict();
    prior={id:row.id,state:row.state,revision:row.revision,amount:new Days(BigInt(row.numerator),BigInt(row.denominator)),shortfall:previous};
  }
  const plan=referralPlan(shortfall,prior);
  if(!plan)return null;
  const at=sqlUtc(now),actorId=actor.id;
  const fields={start:request.start,end:request.end,numerator:String(plan.amount.n),denominator:String(plan.amount.d)};
  let settlementId:string,entityVersion:number;
  if(plan.kind==='create'){
    settlementId=randomUUID();
    entityVersion=1;
    const payloadHash=writeInputHash('settlements.issue',{requestId,revision,...fields});
    const issuance=await issueNumber(tx,{prefix:'Set',actorId,operationId,now,targetId:settlementId,payloadHash});
    await tx.insert(settlements).values({...fields,id:settlementId,employeeId:request.employeeId,unit:'days',
      issuanceId:issuance.id,state:'pending',revision:entityVersion,createdAt:at});
  }else{
    if(!prior)throw new WriteOperationConflict();
    settlementId=prior.id;
    entityVersion=prior.revision+1;
    await tx.update(settlements).set({...fields,state:plan.kind==='close'?'closed':'pending',revision:entityVersion})
      .where(eq(settlements.id,settlementId));
  }
  await tx.insert(annualReferrals).values({requestId,decisionRevision:revision,settlementId,actorId,at,
    coveredN:String(covered.n),coveredD:String(covered.d),shortfallN:String(shortfall.n),shortfallD:String(shortfall.d)});
  await authTransaction(tx).appendAudit({eventId:randomUUID(),requestId:operationId,occurredAt:now,module:'leave_config',
    action:'leave_config.referral',actorUserId:actorId,actorRoleId:actor.roleId,actorRoleCode:actor.roleCode,
    entityId:settlementId,entityVersion,result:'success',reasonCode:null});
  return settlementId;
}
