import type {Stage,Workflow,Movement} from '../../../shared/payroll/contracts.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import {valid} from '../annual-leave/engine.ts';
import {ensure} from './calculation.ts';

export const steps={
 submit:['draft','pendingReview'],return:['pendingReview','returned'],approve:['pendingReview','approved'],
 withdraw:['approved','withdrawn'],beginMatching:['approved','matching'],close:['matching','closed']
} as const;
export function transition(state:Stage,action:keyof typeof steps,mine:boolean){
  const [before,after]=steps[action];
  ensure(state===before,'locked');
  if(action==='approve')ensure(!mine,'maker');
  if(action==='submit')ensure(mine,'maker');
  return after;
}
export function totals(transfer:number,rows:Movement[]){
  let paid=0,returned=0;
  for(const row of rows)if(row.state==='success'){
    if(row.originalId)returned+=row.amount;
    else paid+=row.amount;
    ensure(Number.isSafeInteger(paid)&&Number.isSafeInteger(returned));
  }
  const remaining=transfer-paid+returned;
  ensure(Number.isSafeInteger(remaining));
  return {paid,returned,remaining,pending:rows.some(r=>r.state==='pending')};
}
export function reason(c:Workflow){
  ensure(c.reason===undefined||typeof c.reason==='string'&&c.reason.length<=500);
  const value=c.reason?.trim()||null;
  if(['withdraw','return','recordReturn'].includes(c.action))ensure(value,'evidenceRequired');
  if(['withdraw','beginMatching','reconcile','close'].includes(c.action))ensure(c.checked===true,'evidenceRequired');
  return value;
}
function ref(value:string,optional=false){
  ensure(typeof value==='string'&&value.length<=100);
  const normalized=value.trim().toUpperCase();
  ensure(optional&&!normalized||/^[A-Z0-9._/-]+$/.test(normalized),'evidenceRequired');
  return normalized;
}
export function movement(c:Workflow,rows:Movement[],transfer:number,today:string):Movement{
  const {action,bank:b}=c;
  ensure(b&&['success','failed','pending'].includes(b.state));
  const {remaining,pending}=totals(transfer,rows);
  const prior=rows.find(r=>r.id===c.entryId);
  const reverse=action==='recordReturn';
  const confirm=action==='confirm';
  if(confirm)ensure(prior?.state==='pending'&&b.state!=='pending','stale');
  if(reverse){
    ensure(prior?.state==='success'&&!prior.originalId&&b.state==='success','mismatch');
    ensure(prior.date&&b.date&&b.date>=prior.date,'evidenceRequired');
    ensure(b.amount<=prior.amount-rows.filter(r=>r.originalId===prior.id).reduce((s,r)=>s+r.amount,0),'excess');
  }
  if(!reverse&&!confirm)ensure(!pending,'unknownBank');
  const amount=confirm?prior!.amount:b.amount;
  ensure(Number.isSafeInteger(amount)&&amount>0);
  if(b.state==='success')ensure(typeof b.date==='string'&&valid(b.date)&&b.date<=today,'evidenceRequired');
  if(b.state!=='success'||reverse||amount!==remaining)ensure(reason(c),'evidenceRequired');
  const date=b.state==='success'?b.date:null;
  if(confirm)return {...prior!,state:b.state,date};
  const source=ref(b.source),reference=ref(b.reference),batch=ref(b.batch,true);
  const lineKey=ref(b.lineKey,true);
  ensure(Boolean(batch)===Boolean(lineKey),'evidenceRequired');
  ensure(!rows.some(r=>r.source===source&&r.reference===reference&&r.lineKey===lineKey),'duplicate');
  return {id:crypto.randomUUID(),source,reference,batch,lineKey,amount,date,state:b.state,originalId:reverse?prior!.id:null};
}
export function checkPerson(c:Workflow){
  ensure(isRequestId(c.employeeId)&&Number.isSafeInteger(c.matchVersion));
  return c.employeeId as string;
}
