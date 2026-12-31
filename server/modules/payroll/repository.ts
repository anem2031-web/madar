import { createHmac, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, lte, isNull, sql } from 'drizzle-orm';
import { employees, statusChanges, servicePeriods, wages, settlements, resolutions, numberingIssuances as numbers,
  holidays, cases, leaveRequests, payrollDrafts as runs, payrollPolicies as policies, payrollLines as lines,
  payrollReservations as reservations } from '../../../database/schema/index.ts';
import type { DatabaseTransaction as Tx } from '../../core/database/connection.ts';
import { monthBounds } from '../../core/operational-day/index.ts';
import { money } from '../../../shared/annual-leave/operations.ts';
import { emptyEntry, type Draft, type Adjustment, type Inputs, type Impact, type Line } from '../../../shared/payroll/contracts.ts';
import { draftServicePay } from './service-pay.ts';
import { calculate, ensure, payDates, readEntry } from './calculation.ts';

export async function policy(tx:Tx) {
  const [value]=await tx.select({day:policies.day,revision:policies.revision}).from(policies).orderBy(desc(policies.revision)).limit(1);
  return value??null;
}
export async function list(tx:Tx){
  const all=await tx.select().from(runs).orderBy(desc(runs.month));
  return {op:'list' as const,policy:await policy(tx),runs:all.map(({id,month,due,payOn,revision,summary})=>
    ({id,month,due,payOn,revision,...summary}))};
}
export async function current(tx:Tx,month:string,lock=false){
  const query=tx.select().from(runs).where(eq(runs.month,month)).limit(1);
  const [row]=await (lock?query.for('update'):query);
  return row;
}
export async function opened(tx:Tx,run:typeof runs.$inferSelect):Promise<Draft>{
  const [source]=await tx.select().from(policies).where(eq(policies.revision,run.policyRevision));
  const data=await tx.select({line:lines.snapshot}).from(lines)
    .where(and(eq(lines.draftId,run.id),eq(lines.revision,run.revision)));
  ensure(source&&data.length===run.summary.count,'conflict');
  return {month:run.month,revision:run.revision,due:run.due,payOn:run.payOn,policy:{day:source.day,revision:source.revision},
    digest:run.digest,issues:run.summary.issues,transfer:run.summary.transfer,
    lines:data.map(x=>x.line).sort((a,b)=>a.number.localeCompare(b.number,'en',{numeric:true}))};
}
function group<T extends {employeeId:string}>(items:T[]){
  const map=new Map<string,T[]>();
  for(const item of items){
    const rows=map.get(item.employeeId)??[];
    rows.push(item);map.set(item.employeeId,rows);
  }
  return map;
}
export async function sources(tx:Tx,month:string){
  const {first,last}=monthBounds('gregorian',month+'-01');
  const people=await tx.select({id:employees.id,number:employees.employeeNumber,name:employees.fullName,
    nameEn:employees.fullNameEn,joinedOn:employees.joinedOn,status:employees.employmentStatus})
    .from(employees).where(lte(employees.joinedOn,last)).orderBy(asc(employees.employeeNumberKey));
  const periods=await tx.select({employeeId:servicePeriods.employeeId,start:servicePeriods.start,end:servicePeriods.end})
    .from(servicePeriods).where(lte(servicePeriods.start,last)).orderBy(asc(servicePeriods.start));
  const breaks=await tx.select({employeeId:statusChanges.employeeId}).from(statusChanges)
    .where(and(lte(statusChanges.start,last),eq(statusChanges.status,'inactive')));
  const rates=await tx.select({employeeId:wages.employeeId,wage:wages.wage,month:wages.month,revision:wages.revision})
    .from(wages).where(lte(wages.month,month));
  const closures=await tx.select({start:holidays.start,end:holidays.end}).from(holidays)
    .where(and(isNull(holidays.branchId),lte(holidays.start,last),gte(holidays.end,sql`date_sub(${first},interval 31 day)`)));
  const annual=await tx.select({employeeId:leaveRequests.employeeId,number:numbers.formattedNumber,
    start:leaveRequests.start,end:leaveRequests.end}).from(leaveRequests)
    .innerJoin(numbers,eq(numbers.id,leaveRequests.issuanceId))
    .where(and(eq(leaveRequests.state,'approved'),lte(leaveRequests.start,last),gte(leaveRequests.end,first)))
    .orderBy(asc(leaveRequests.id));
  const other=await tx.select({employeeId:cases.employeeId,number:cases.number,start:cases.start,end:cases.end,
    kind:sql<Impact['kind']>`json_unquote(json_extract(${cases.data},'$.kind'))`}).from(cases)
    .where(and(eq(cases.state,'approved'),eq(cases.action,'new'),isNull(cases.annualId),lte(cases.start,last),gte(cases.end,first)))
    .orderBy(asc(cases.id));
  const approved=await tx.select({id:settlements.id,employeeId:settlements.employeeId,number:numbers.formattedNumber,
    revision:settlements.revision,proposal:resolutions.proposal}).from(settlements)
    .innerJoin(resolutions,and(eq(resolutions.settlementId,settlements.id),eq(resolutions.revision,settlements.revision)))
    .innerJoin(numbers,eq(numbers.id,settlements.issuanceId))
    .where(and(eq(settlements.state,'resolved'),eq(resolutions.decision,'approve'),
      sql`json_unquote(json_extract(${resolutions.proposal},'$.month')) = ${month}`)).orderBy(asc(settlements.id));
  return {people,periods,breaks,rates,closures,annual,other,approved};
}

// Use stable ordering even when JSON keys come back in a different order from TiDB.
function canonical(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.entries(value).filter(([,v])=>v!==undefined)
    .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(value);
}
export function assemble(data:Awaited<ReturnType<typeof sources>>,config:Draft['policy'],month:string,revision:number,inputs:Inputs,secret:string):Draft{
  const dates=payDates(month,config.day,data.closures);
  const {first,last}=monthBounds('gregorian',month+'-01');
  const periods=group(data.periods), breaks=group(data.breaks), approved=group(data.approved);
  const events=group([...data.annual.map(a=>({...a,kind:'annual' as const})),...data.other]);
  const uncertain=new Set<string>();
  const services=data.people.map(p=>{
    const all=periods.get(p.id)??[];
    const current=all.filter(s=>!s.end||s.end>=first);
    const period=current[0]??all.at(-1);
    if(current.length>1||(!period&&(breaks.has(p.id)||p.status!=='active'))||
      (period&&period.start<p.joinedOn))uncertain.add(p.id);
    return {employeeId:p.id,joinedOn:period?.start??p.joinedOn,lastPayableOn:period?.end??null};
  });
  const bases=draftServicePay(month,services,data.rates);
  const result:Line[]=[];
  const unmatched=new Set([...Object.keys(inputs),...approved.keys(),...events.keys()]);
  for(const [i,base] of bases.entries()){
    const {id,number,name,nameEn}=data.people[i];
    if(base.status==='outsideService'&&!unmatched.has(id))continue;
    unmatched.delete(id);
    const adjustments:Adjustment[]=[];
    for(const row of approved.get(id)??[]){
      const {treatment,amount,month:target}=row.proposal;
      if(target!==month||(treatment!=='credit'&&treatment!=='deduct'))continue;
      adjustments.push({id:row.id,number:row.number,revision:row.revision,kind:treatment,amount:money(amount)});
    }
    const impacts=(events.get(id)??[]).map(({number,kind,start,end})=>({number,kind,start,end}));
    const input=readEntry(Object.hasOwn(inputs,id)?inputs[id]:emptyEntry);
    const basis=createHmac('sha256',secret).update(canonical({month,id,base,impacts,adjustments,uncertain:uncertain.has(id)})).digest('hex');
    if(input.basis!==basis)input.confirmed=false;
    input.basis=basis;
    result.push(calculate({id,name,nameEn,number,events:impacts,adjustments},base,input,uncertain.has(id)));
  }
  ensure(!unmatched.size,'conflict');
  ensure(result.length,'empty');
  const ready=result.filter(l=>!l.problems.length);
  const transfer=ready.reduce((sum,line)=>sum+line.transfer,0);
  ensure(Number.isSafeInteger(transfer));
  const body={month,...dates,policy:config,lines:result,issues:result.length-ready.length,transfer};
  const digest=createHmac('sha256',secret).update(canonical({body,revision})).digest('hex');
  return {...body,revision,digest};
}
export async function persist(tx:Tx,draft:Draft,existing:string|undefined,actorId:string,at:string){
  const id=existing??randomUUID(), revision=draft.revision+1;
  const {month,payOn,due,lines:items,transfer,issues,digest}=draft;
  const value={policyRevision:draft.policy.revision,actorId,at,month,revision,due,payOn,digest,
    summary:{count:items.length,transfer,issues}};
  if(existing){
    const [updated]=await tx.update(runs).set(value).where(and(eq(runs.id,id),eq(runs.revision,draft.revision)));
    ensure(updated.affectedRows===1,'stale');
    await tx.delete(reservations).where(eq(reservations.draftId,id));
  }else await tx.insert(runs).values({id,...value});
  for(let i=0;i<items.length;i+=40){
    await tx.insert(lines).values(items.slice(i,i+40).map(snapshot=>({draftId:id,employeeId:snapshot.id,revision,snapshot})));
  }
  const claims=items.flatMap(l=>l.adjustments.map(a=>({draftId:id,settlementId:a.id,revision:a.revision})));
  if(claims.length)await tx.insert(reservations).values(claims);
  return id;
}
