import {entries as bank,reviews as payrollReviews,payrollDrafts} from '../../../database/schema/index.ts';
import {alias} from 'drizzle-orm/mysql-core';
import {and,eq,desc,inArray,ne} from 'drizzle-orm';
import {wages,cases,settlements,employees,numberingIssuances as n,resolutions,employeeLinks,annualReferrals,leaveRequests} from '../../../database/schema/index.ts';
import {money,gross,showMoney,type Data,type Write,type Resolution,type Wage} from '../../../shared/annual-leave/operations.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {Days} from '../annual-leave/math.ts';
import {randomUUID} from 'node:crypto';
import {annualEntries,operationalDayVersions as time} from '../../../database/schema/index.ts';
import {entitlement,nextServiceYear,valid} from '../annual-leave/engine.ts';
import {openingEntries,statement,sum} from '../annual-leave/ledger.ts';
import {snapshot,type Snapshot} from '../annual-leave/repository.ts';
import {check,note,validateWage} from './operation-rules.ts';
export async function readWages(tx:Tx,id:string):Promise<Data>{
  const history=await tx.select().from(wages).where(eq(wages.employeeId,id)).orderBy(desc(wages.revision));
  return {op:'wages',rows:history.map(({month,wage,revision})=>({...wage,revision,month,gross:showMoney(gross(wage)),daily:showMoney(Math.round(gross(wage)/30))}))};
}
export async function salary(tx:Tx,c:Extract<Write,{op:'salary'}>,actorId:string,at:string){
  const {employeeId,month}=c,wage=validateWage(c.wage,month);
  const [employee]=await tx.select({joined:employees.joinedOn}).from(employees).where(eq(employees.id,employeeId)).for('update');
  check(employee&&month>=employee.joined.slice(0,7),'dates');
  const [last]=await tx.select({revision:wages.revision}).from(wages).where(eq(wages.employeeId,employeeId)).orderBy(desc(wages.revision)).limit(1).for('update');
  check((last?.revision??0)===c.revision,'stale');
  await tx.insert(wages).values({employeeId,month,wage,revision:c.revision+1,actorId,at});
  return {id:employeeId,number:''};
}
export function estimate(history:{month:string;wage:Wage}[],dates:string[],factor:number){
  if(!dates.length)return null;
  let total=0n;
  for(const day of dates){
    const row=history.find(w=>w.month<=day.slice(0,7));if(!row)return null;
    total+=BigInt(gross(row.wage));
  }
  // Sum halalas first and round only once, after applying the rate in basis points.
  const basisPoints=BigInt(Math.round(factor*10000));
  return showMoney(Number((total*basisPoints+150000n)/300000n));
}
export async function moneyList(tx:Tx,page:number,withWage:boolean,canReadPayroll:boolean):Promise<Data>{
  const payNumber=alias(n,'pay_number');
  const rows=await tx.select({payrollNumber:payNumber.formattedNumber,s:settlements,employee:employees.fullName,joined:employees.joinedOn,number:n.formattedNumber,proposal:resolutions.proposal})
    .from(settlements).innerJoin(employees,eq(employees.id,settlements.employeeId)).innerJoin(n,eq(n.id,settlements.issuanceId))
    .leftJoin(bank,eq(bank.id,settlements.id))
    .leftJoin(payrollReviews,and(eq(payrollReviews.draftId,bank.draftId),eq(payrollReviews.revision,bank.revision)))
    .leftJoin(payNumber,eq(payNumber.id,payrollReviews.issuanceId))
    .leftJoin(resolutions,and(eq(resolutions.settlementId,settlements.id),eq(resolutions.revision,settlements.revision)))
    .where(canReadPayroll?undefined:ne(settlements.unit,'sar'))
    .orderBy(desc(settlements.createdAt),desc(settlements.id)).limit(26).offset(page*25);
  const items=rows.slice(0,25),ids=items.map(r=>r.s.id);
  if(!ids.length)return {op:'money',rows:[],more:false};
  const sources=await tx.select().from(cases).where(inArray(cases.settlementId,ids)).orderBy(desc(cases.at));
  const annual=await tx.select({id:annualReferrals.settlementId,number:n.formattedNumber}).from(annualReferrals)
    .innerJoin(leaveRequests,eq(annualReferrals.requestId,leaveRequests.id)).innerJoin(n,eq(n.id,leaveRequests.issuanceId))
    .where(inArray(annualReferrals.settlementId,ids));
  const history=withWage?await tx.select().from(wages).where(inArray(wages.employeeId,items.map(r=>r.s.employeeId)))
    .orderBy(desc(wages.month),desc(wages.revision)):[];
  const clocks=annual.length?await tx.select({effectiveDate:time.effectiveDate,calendarKind:time.calendarKind})
    .from(time).orderBy(desc(time.effectiveDate),desc(time.revision)):[];
  return {op:'money',more:rows.length>25,rows:items.map(({s,employee,joined,number,proposal,payrollNumber})=>{
    const src=sources.find(a=>a.settlementId===s.id);
    const amount=new Days(BigInt(s.numerator),BigInt(s.denominator));
    const suggested=src&&src.action==='new'&&s.unit==='days'&&src.data.charge===Number(amount.n)/Number(amount.d)?
      estimate(history.filter(w=>w.employeeId===s.employeeId),src.data.dates,(100-Number(src.data.setting?.percent))/100):null;
    const referral=annual.find(a=>a.id===s.id);
    const targetYear=referral&&s.state==='pending'&&s.unit==='days'&&amount.n>0n?nextServiceYear(joined,s.end,clocks):undefined;
    return {id:s.id,revision:s.revision,employee,number,targetYear,source:src?.number??referral?.number??payrollNumber??'',
      unit:s.unit,amount:amount.text(),start:s.start,end:s.end,state:s.state,proposal,suggested};
  })};
}
export function validateResolution(p:Resolution,negative:boolean){
  check(p&&note(p.reason)&&note(p.reference),'agreement');
  check(['gift','waive','deduct','credit','nextYear'].includes(p.treatment));
  if(p.treatment==='nextYear'){
    check(!negative&&p.month===''&&money(p.amount)===0&&typeof p.targetYear==='string'&&valid(p.targetYear),'advanceInvalid');
  }else check(p.targetYear===undefined);
  if(p.treatment==='deduct'||p.treatment==='credit'){
    check(negative===(p.treatment==='credit')&&money(p.amount)>0&&valid(p.month+'-01'));
  }else check(p.month===''&&money(p.amount)===0);
  return {treatment:p.treatment,month:p.month,reason:p.reason.trim(),reference:p.reference.trim(),amount:p.amount,
    ...(p.treatment==='nextYear'?{targetYear:p.targetYear}:{})};
}
export function advanceEntries(x:Snapshot,source:string,start:string,end:string,amount:Days,targetYear:string){
  const {s,entries}=x;
  check(x.clock.day,'gap');
  const year=nextServiceYear(s.joined,end,s.clocks);
  check(year&&year===targetYear&&year>s.today&&amount.n>0n,'advanceInvalid');
  check(s.clocks.find(c=>c.effectiveDate<=year)?.calendarKind===s.clocks.find(c=>c.effectiveDate<=end)?.calendarKind,'advanceInvalid');
  check(!entries.some(e=>e.kind==='advance'&&e.source===source),'stale');
  statement(s,entries,s.today);
  const prior=sum(entries.filter(e=>e.kind==='advance'&&e.year===year));
  check(Days.decimal(String(entitlement(s,year).days)).add(prior).add(amount.scale(-1)).n>=0n,'advanceLimit');
  return [...(entries.some(e=>e.kind==='opening')?[]:openingEntries(s)),
    {kind:'advance',source,part:0,effective:year,year,from:start,through:end,amount:amount.scale(-1)}];
}
export async function resolve(tx:Tx,c:Extract<Write,{op:'reviewMoney'|'approveMoney'}>,actorId:string,at:string,now:Date,secret:string,canReadPayroll=false){
  const [row]=await tx.select().from(settlements).where(eq(settlements.id,c.id)).for('update');
  check(row&&(row.unit!=='sar'||canReadPayroll)&&row.state==='pending'&&row.revision===c.revision,'stale');
  const [self]=await tx.select().from(employeeLinks).where(and(eq(employeeLinks.userId,actorId),eq(employeeLinks.employeeId,row.employeeId))).for('update');
  check(!self,'self');
  const approve=c.op==='approveMoney';
  const previous=approve?(await tx.select().from(resolutions).where(and(eq(resolutions.settlementId,c.id),
    eq(resolutions.revision,c.revision),eq(resolutions.decision,'review'))).for('update'))[0]:null;
  const p=c.op==='reviewMoney'?c.proposal:previous?.proposal;check(p,'stale');
  const proposal=validateResolution(p,BigInt(row.numerator)<0n),revision=c.revision+1;
  if(row.unit==='sar'){
    check(proposal.treatment==='credit'&&BigInt(money(proposal.amount))===-BigInt(row.numerator),'agreement');
  }
  if(approve&&proposal.month){
    const [run]=await tx.select({state:payrollReviews.state}).from(payrollDrafts)
      .innerJoin(payrollReviews,and(eq(payrollReviews.draftId,payrollDrafts.id),eq(payrollReviews.revision,payrollDrafts.revision)))
      .where(eq(payrollDrafts.month,proposal.month)).for('update');
    check(!run||!['approved','matching','closed'].includes(run.state),'stale');
  }
  if(proposal.treatment==='nextYear'){
    const [source]=await tx.select({id:leaveRequests.id}).from(annualReferrals)
      .innerJoin(leaveRequests,eq(annualReferrals.requestId,leaveRequests.id))
      .where(and(eq(annualReferrals.settlementId,row.id),eq(leaveRequests.employeeId,row.employeeId),
        eq(leaveRequests.state,'approved'),eq(leaveRequests.end,row.end))).limit(1).for('update');
    check(source&&row.unit==='days'&&proposal.targetYear,'advanceInvalid');
    const x=await snapshot(tx,row.employeeId,now,secret,true);
    const changes=advanceEntries(x,row.id,row.start,row.end,new Days(BigInt(row.numerator),BigInt(row.denominator)),proposal.targetYear);
    if(approve)await tx.insert(annualEntries).values(changes.map(e=>({
      employeeId:row.employeeId,id:randomUUID(),actorId,at,kind:e.kind,source:e.source,part:e.part,effective:e.effective,
      numerator:String(e.amount.n),denominator:String(e.amount.d),details:{from:e.from,through:e.through,year:e.year,revision:x.revision}
    })));
  }
  await tx.insert(resolutions).values({settlementId:c.id,revision,proposal,decision:approve?'approve':'review',actorId,at});
  await tx.update(settlements).set({state:approve?'resolved':'pending',revision}).where(eq(settlements.id,c.id));
  return {id:c.id,number:''};
}
