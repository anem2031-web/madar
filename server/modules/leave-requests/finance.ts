import {and,eq,desc,inArray} from 'drizzle-orm';
import {wages,cases,settlements,employees,numberingIssuances as n,resolutions,employeeLinks,annualReferrals,leaveRequests} from '../../../database/schema/index.ts';
import {money,gross,showMoney,type Data,type Write,type Resolution,type Wage} from '../../../shared/annual-leave/operations.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {Days} from '../annual-leave/math.ts';
import {valid} from '../annual-leave/engine.ts';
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
  let total=0;
  for(const day of dates){
    const row=history.find(w=>w.month<=day.slice(0,7));if(!row)return null;
    total+=gross(row.wage);
  }
  return showMoney(Math.round(total*factor/30));
}
export async function moneyList(tx:Tx,page:number,withWage:boolean):Promise<Data>{
  const rows=await tx.select({s:settlements,employee:employees.fullName,number:n.formattedNumber,proposal:resolutions.proposal})
    .from(settlements).innerJoin(employees,eq(employees.id,settlements.employeeId)).innerJoin(n,eq(n.id,settlements.issuanceId))
    .leftJoin(resolutions,and(eq(resolutions.settlementId,settlements.id),eq(resolutions.revision,settlements.revision)))
    .orderBy(desc(settlements.createdAt),desc(settlements.id)).limit(26).offset(page*25);
  const items=rows.slice(0,25),ids=items.map(r=>r.s.id);
  if(!ids.length)return {op:'money',rows:[],more:false};
  const sources=await tx.select().from(cases).where(inArray(cases.settlementId,ids)).orderBy(desc(cases.at));
  const annual=await tx.select({id:annualReferrals.settlementId,number:n.formattedNumber}).from(annualReferrals)
    .innerJoin(leaveRequests,eq(annualReferrals.requestId,leaveRequests.id)).innerJoin(n,eq(n.id,leaveRequests.issuanceId))
    .where(inArray(annualReferrals.settlementId,ids));
  const history=withWage?await tx.select().from(wages).where(inArray(wages.employeeId,items.map(r=>r.s.employeeId)))
    .orderBy(desc(wages.month),desc(wages.revision)):[];
  return {op:'money',more:rows.length>25,rows:items.map(({s,employee,number,proposal})=>{
    const src=sources.find(a=>a.settlementId===s.id);
    const amount=new Days(BigInt(s.numerator),BigInt(s.denominator));
    const suggested=src&&src.action==='new'&&s.unit==='days'&&src.data.charge===Number(amount.n)/Number(amount.d)?
      estimate(history.filter(w=>w.employeeId===s.employeeId),src.data.dates,(100-Number(src.data.setting?.percent))/100):null;
    return {id:s.id,revision:s.revision,employee,number,source:src?.number??annual.find(a=>a.id===s.id)?.number??'',
      unit:s.unit,amount:amount.text(),start:s.start,end:s.end,state:s.state,proposal,suggested};
  })};
}
export function validateResolution(p:Resolution,negative:boolean){
  check(p&&note(p.reason)&&note(p.reference),'agreement');
  check(['gift','waive','deduct','credit'].includes(p.treatment));
  if(p.treatment==='deduct'||p.treatment==='credit'){
    check(negative===(p.treatment==='credit')&&money(p.amount)>0&&valid(p.month+'-01'));
  }else check(p.month===''&&money(p.amount)===0);
  return {treatment:p.treatment,month:p.month,reason:p.reason.trim(),reference:p.reference.trim(),amount:p.amount};
}
export async function resolve(tx:Tx,c:Extract<Write,{op:'reviewMoney'|'approveMoney'}>,actorId:string,at:string){
  const [row]=await tx.select().from(settlements).where(eq(settlements.id,c.id)).for('update');
  check(row&&row.state==='pending'&&row.revision===c.revision,'stale');
  const [self]=await tx.select().from(employeeLinks).where(and(eq(employeeLinks.userId,actorId),eq(employeeLinks.employeeId,row.employeeId))).for('update');
  check(!self,'self');
  const approve=c.op==='approveMoney';
  const previous=approve?(await tx.select().from(resolutions).where(and(eq(resolutions.settlementId,c.id),
    eq(resolutions.revision,c.revision),eq(resolutions.decision,'review'))).for('update'))[0]:null;
  const p=c.op==='reviewMoney'?c.proposal:previous?.proposal;check(p,'stale');
  const proposal=validateResolution(p,BigInt(row.numerator)<0n),revision=c.revision+1;
  await tx.insert(resolutions).values({settlementId:c.id,revision,proposal,decision:approve?'approve':'review',actorId,at});
  await tx.update(settlements).set({state:approve?'resolved':'pending',revision}).where(eq(settlements.id,c.id));
  return {id:c.id,number:''};
}
