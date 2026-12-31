import {createHmac} from 'node:crypto';
import {desc,eq,asc,isNull,or,and,isNotNull} from 'drizzle-orm';
import {employees,agreements,consentRules,annualEntries,annualPolicies,operationalDayVersions as time,
  holidays,holidayExceptions,leaveRouting,configHistory} from '../../../database/schema/index.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {leaveTransaction} from '../employees/leave-repository.ts';
import {guardRevision} from '../leave-configuration/revision.ts';
import {stop,valid,type Inputs} from './engine.ts';
import {maxEffectiveDate} from '../../core/operational-day/index.ts';
import {Days} from './math.ts';
import {records,held} from '../leave-requests/records.ts';
import {total} from '../leave-requests/policy.ts';

export async function rule(tx:Tx,lock:boolean){
  const q=tx.select({revision:consentRules.revision,required:consentRules.required}).from(consentRules).orderBy(desc(consentRules.revision)).limit(1);
  return (await (lock?q.for('update'):q))[0]??{revision:0,required:true};
}
export async function snapshot(tx:Tx,id:string,now:Date,secret:string,lock:boolean){
  const q=tx.select({joined:employees.joinedOn,branchId:employees.branchId,version:employees.version,amount:employees.annualLeaveOpeningBalance})
    .from(employees).where(eq(employees.id,id));
  const [employee]=await (lock?q.for('update'):q);
  if(!employee)stop('stale');
  const {data,clock}=await leaveTransaction(tx).leaveSnapshot(id,employee.amount,now);
  const today=clock.asOf??stop('clock');
  const setting=await rule(tx,lock);
  const [config]=await tx.select({revision:configHistory.revision}).from(configHistory).orderBy(desc(configHistory.revision)).limit(1);
  const configRevision=config?.revision??0;
  if(lock){
    await guardRevision(tx,configRevision,configRevision,true);
    const [latest]=await tx.select({revision:time.revision}).from(time).orderBy(desc(time.revision)).limit(1).for('update');
    if(latest?.revision!==clock.revision)stop('stale');
  }
  const clocks=await tx.select({calendarKind:time.calendarKind,effectiveDate:time.effectiveDate,revision:time.revision}).from(time)
    .orderBy(desc(time.effectiveDate),desc(time.revision));
  const versions=clocks.filter((r,i)=>!i||r.effectiveDate!==clocks[i-1].effectiveDate);
  const policies=await tx.select().from(annualPolicies).where(and(eq(annualPolicies.cancelled,false),isNotNull(annualPolicies.effective))).orderBy(desc(annualPolicies.effective));
  const changes=await tx.select({effective:agreements.effective,days:agreements.days,revision:agreements.revision,previous:agreements.previous})
    .from(agreements).where(eq(agreements.employeeId,id)).orderBy(desc(agreements.effective),desc(agreements.revision));
  const requests=await records(tx,id,lock);
  const entryQuery=tx.select().from(annualEntries).where(eq(annualEntries.employeeId,id)).orderBy(desc(annualEntries.effective),desc(annualEntries.id));
  const list=await (lock?entryQuery.for('update'):entryQuery);
  const markers=list.filter(r=>r.kind==='accrual_basis');
  const basis=markers[0];
  if(markers.length>1||basis&&(BigInt(basis.numerator)!==0n||BigInt(basis.denominator)!==1n||
    basis.effective!==basis.details.from||!valid(basis.details.from)||!valid(basis.details.through)||
    basis.details.from>basis.details.through||basis.details.through>=maxEffectiveDate))stop('settlement');
  const entries=list.filter(r=>r.kind!=='accrual_basis').map(r=>({...r.details,kind:r.kind,effective:r.effective,id:r.id,source:r.source,part:r.part,amount:new Days(BigInt(r.numerator),BigInt(r.denominator))}));
  const calendar=await tx.select().from(holidays).where(or(isNull(holidays.branchId),eq(holidays.branchId,employee.branchId))).orderBy(asc(holidays.id));
  const exceptions=await tx.select().from(holidayExceptions).where(eq(holidayExceptions.employeeId,id));
  const [routing]=await tx.select().from(leaveRouting).where(eq(leaveRouting.scope,'annual'));
  const s:Inputs={...data,today,joined:employee.joined,branchId:employee.branchId,clocks:versions,agreements:changes,
    openingCoverage:basis?{from:basis.details.from,through:basis.details.through,policyId:basis.source,version:basis.part}:undefined,
    policies,holidays:calendar,holidayIds:calendar.map(h=>h.id),exceptions,routing:routing?.options??null};
  const revision=createHmac('sha256',secret).update(JSON.stringify([id,employee.version,clock.revision,today,clock.day,setting.revision,
    configRevision,changes.map(c=>c.revision),list.map(r=>r.id),requests.map(x=>[x.request.id,x.request.revision])])).digest('hex');
  return {s,changes,entries,revision,setting,clock,requests,heldDays:total(held(requests)),routing};
}
type Current=Awaited<ReturnType<typeof snapshot>>;
export type Snapshot=Omit<Current,'requests'|'heldDays'|'routing'> & Partial<Pick<Current,'requests'|'heldDays'|'routing'>>;
