import { money } from '../../../shared/annual-leave/operations.ts';
import { amountKeys, emptyEntry, type Entry, type ErrorCode, type Line, type Problem, type Adjustment, type Impact } from '../../../shared/payroll/contracts.ts';
import { monthBounds } from '../../core/operational-day/index.ts';
import { valid } from '../annual-leave/engine.ts';
import type { draftServicePay } from './service-pay.ts';

export class PayrollError extends Error {
  readonly code:ErrorCode;
  constructor(code:ErrorCode){super(code);this.code=code}
}
export function ensure(ok:unknown,code:ErrorCode='invalid'):asserts ok {
  if(!ok)throw new PayrollError(code);
}

export function readEntry(value:Entry):Entry {
  ensure(value && typeof value==='object' && Object.keys(value).length===Object.keys(emptyEntry).length);
  ensure(typeof value.basis==='string'&&(value.basis===''||/^[a-f0-9]{64}$/.test(value.basis)));
  ensure(typeof value.confirmed==='boolean' && typeof value.reference==='string' &&
    value.reference.length<=160 && !/[\x00-\x1f]/.test(value.reference));
  for(const key of amountKeys)ensure(value[key]===''||Number.isSafeInteger(money(value[key])));
  ensure(value.minutes===''||(/^\d{1,5}$/.test(value.minutes)&&Number(value.minutes)<=31*1440));
  if(Number(value.minutes)>0)ensure(money(value.basicHourly)>0 && money(value.actualHourly)>=money(value.basicHourly));
  else ensure(!Number(value.basicHourly)&&!Number(value.actualHourly));
  return {...value,reference:value.reference.trim()};
}

export function payDates(month:string,day:number,closed:{start:string;end:string}[]){
  ensure(Number.isInteger(day)&&day>=1&&day<=31&&valid(month+'-01'));
  const {last}=monthBounds('gregorian',month+'-01');
  ensure(valid(last),'calendar');
  const due=month+'-'+String(Math.min(day,Number(last.slice(-2)))).padStart(2,'0');
  const cursor=new Date(due);
  for(let i=0;i<=31;i++){
    const payOn=cursor.toISOString().slice(0,10);
    ensure(valid(payOn),'calendar');
    if(![5,6].includes(cursor.getUTCDay())&&!closed.some(h=>h.start<=payOn&&h.end>=payOn))return {due,payOn};
    cursor.setUTCDate(cursor.getUTCDate()-1);
  }
  throw new PayrollError('calendar');
}
type Service=ReturnType<typeof draftServicePay>[number];
type Source={id:string;name:string;nameEn:string|null;number:string;events:Impact[];adjustments:Adjustment[]};
export function calculate(person:Source,base:Service,input:Entry,uncertain:boolean):Line {
  ensure(person.id===base.employeeId);
  const problems:Problem[]=[];
  if(uncertain)problems.push('service');
  const source=base.status==='calculated'?{
    wage:base.wage,revision:base.revision,effectiveMonth:base.effectiveMonth,from:base.from,through:base.through,
    serviceDays:base.serviceDays,monthlyHalalas:base.monthlyHalalas,
  }:undefined;
  if(base.status==='missingWage')problems.push('missingWage');
  if(base.status==='outsideService')problems.push('outside');
  const service=base.status==='calculated'&&!uncertain?base.serviceHalalas:0;
  const amount=(s:string)=>s===''?0:money(s);
  const insurance=amount(input.insurance),loan=amount(input.loan),advance=amount(input.advance);
  const overtime=Number((BigInt(Number(input.minutes))*(2n*BigInt(amount(input.actualHourly))+BigInt(amount(input.basicHourly)))+60n)/120n);
  const ids=new Set<string>();
  let credits=0,debits=0;
  for(const a of person.adjustments){
    ensure(!ids.has(a.id)&&Number.isSafeInteger(a.amount)&&a.amount>0,'conflict');
    ids.add(a.id);
    if(a.kind==='credit')credits+=a.amount;
    else debits+=a.amount;
  }
  if(input.insurance==='')problems.push('insurance');
  if(!input.reference || !input.confirmed)problems.push('evidence');
  if(person.events.some(e=>e.kind==='annual')&&input.advance==='')problems.push('annualAdvance');
  const additions=amount(input.bonus)+overtime+credits;
  const deductions=insurance+loan+debits;
  if(loan*10>service)problems.push('loanLimit');
  // Flag cases above the conservative service-pay basis for individual review.
  if(deductions*2>service)problems.push('limit');
  const net=service+additions-deductions,transfer=net-advance;
  ensure([additions,deductions,net,transfer].every(Number.isSafeInteger));
  if(transfer<0)problems.push('negative');
  return {...person,input,source,problems,service,overtime,additions,deductions,net,transfer};
}
