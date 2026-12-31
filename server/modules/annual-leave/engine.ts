import {calendarDates,monthBounds,shiftDate,maxEffectiveDate,minEffectiveDate} from '../../core/operational-day/index.ts';
import {onDay,restOn,type LeaveData} from '../../../shared/employees/leave-data.ts';
import {activePolicy,type Annual,type HolidayFields,type ExceptionFields,type Routing} from '../../../shared/leave-configuration/contracts.ts';
import type {Issue,Preview} from '../../../shared/annual-leave/contracts.ts';
import {Days,zero} from './math.ts';
import {annualCoverage} from './coverage.ts';
type Calendar='gregorian'|'hijri';
export type Inputs=LeaveData & {joined:string;today:string;branchId:string;
  openingCoverage?:{from:string;through:string;policyId:string;version:number};
  clocks:{effectiveDate:string;calendarKind:Calendar;revision:number}[];
  policies:Annual[];holidays:HolidayFields[];exceptions:ExceptionFields[];holidayIds:string[];
  agreements:{effective:string;days:number;revision:number}[];routing:Routing|null};
export class Problem extends Error{readonly issue:Issue;constructor(issue:Issue){super(issue);this.issue=issue}}
export function stop(key:Issue):never{throw new Problem(key)}
export function valid(day:string){
  return typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&day>=minEffectiveDate&&day<=maxEffectiveDate&&
    Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
}
const span=(a:string,b:string)=>(Date.parse(b)-Date.parse(a))/86400000+1;
export function anniversary(start:string,years:number,cal:Calendar){
  const label=calendarDates('gregorian',start)[cal];
  const prefix=String(Number(label.slice(0,4))+years)+label.slice(4,8);
  const first=calendarDates(cal,prefix+'01').gregorian;
  const last=monthBounds(cal,first).last;
  const target=shiftDate(first,Number(label.slice(8))-1);
  return target>last?last:target;
}
function clock(s:Inputs,d:string){return s.clocks.find(v=>v.effectiveDate<=d)??stop('clock')}
function policy(s:Inputs,d:string){return activePolicy(s.policies,d)??stop('policy')}
function service(s:Inputs,d:string){
  if(d<s.joined)stop('dates');
  const state=onDay(s.status,d)??stop('service');
  if(state.status!=='active')stop('inactive');
  if(!s.service.length&&!s.status.some(t=>t.start<=d&&t.status==='inactive'))return s.joined;
  return onDay(s.service,d)?.start??stop('service');
}
export function entitlement(s:Inputs,d:string){
  return rateForPolicy(s,d,'policy').rate;
}
function rateForPolicy(s:Inputs,d:string,missing:'policy'|'accrualPolicy'){
  const start=service(s,d),cal=clock(s,d).calendarKind;
  let rule:Annual|undefined=activePolicy(s.policies,d);
  // A verified opening gap can affect accrual only. Leave dates still need their own live policy.
  const gap=s.openingCoverage;
  if(!rule&&missing==='accrualPolicy'&&gap&&d>=gap.from&&d<=gap.through&&
      s.opening.mode==='verified'&&s.opening.matched&&s.opening.through&&
      shiftDate(s.opening.through,1)===gap.from){
    rule=s.policies.find(p=>p.id===gap.policyId&&p.version===gap.version&&!p.cancelled&&
      p.effective===shiftDate(gap.through,1));
  }
  if(!rule)stop(missing);
  const senior=d>=anniversary(start,5,cal);
  if(!(senior?rule.definition.senior:rule.definition.annual))stop('policy');
  const minimum=Math.max(senior?30:21,Number(senior?rule.definition.senior:rule.definition.annual));
  if(!Number.isFinite(minimum))stop('policy');
  const agreed=s.agreements.find(a=>a.effective<=d)?.days??0;
  const days=Math.max(minimum,agreed);
  return {rule,rate:{minimum,days,agreed,monthly:Days.decimal(String(days)).scale(1,12).text()}};
}
export function opening(s:Inputs){
  const o=s.opening;
  if(o.mode==='pending'||(o.mode==='verified'&&(!o.through||!o.matched||o.amount===null)))stop('opening');
  const from=o.mode==='new'?s.joined:shiftDate(o.through!,1);
  if(from<s.joined)stop('opening');
  const initial=Days.decimal(o.mode==='new'?'0':o.amount!);
  let reserved=zero,net=initial;
  for(const b of o.bookings){
    const amount=Days.decimal(b.days);
    reserved=reserved.add(amount);
    if(!b.included)net=net.add(amount.scale(-1));
  }
  return {from,initial,net,reserved};
}
export type Portion={from:string;through:string;effective:string;year:string;amount:Days;source:string};
export function nextServiceYear(joined:string,end:string,clocks:Pick<Inputs['clocks'][number],'effectiveDate'|'calendarKind'>[]){
  const cal=clocks.find(v=>v.effectiveDate<=end)?.calendarKind;
  if(!cal||end<joined)return;
  const years=Number(calendarDates('gregorian',end)[cal].slice(0,4))-Number(calendarDates('gregorian',joined)[cal].slice(0,4));
  return anniversary(joined,years,cal)>end?anniversary(joined,years,cal):anniversary(joined,years+1,cal);
}
function yearStart(s:Inputs,d:string,cal:Calendar){
  const years=Number(calendarDates('gregorian',d)[cal].slice(0,4))-Number(calendarDates('gregorian',s.joined)[cal].slice(0,4));
  const first=anniversary(s.joined,years,cal);
  return first<=d?first:anniversary(s.joined,years-1,cal);
}
// One close per calendar month or calendar transition. Rate changes split a close, not its denominator.
export function accruals(s:Inputs,from:string,through:string){
  const result:Portion[]=[];
  for(let d=from;d<=through;){
    const cal=clock(s,d).calendarKind,month=monthBounds(cal,d);
    let last=month.last;
    for(const c of s.clocks)if(c.effectiveDate>d&&c.effectiveDate<=last&&c.calendarKind!==cal)last=shiftDate(c.effectiveDate,-1);
    if(last>through)break;
    const full=d===month.first&&last===month.last;
    const effective=shiftDate(last,1);
    const source=cal+':'+month.first+':'+last;
    while(d<=last){
      const {rule:v,rate:r}=rateForPolicy(s,d,'accrualPolicy'),year=yearStart(s,d,cal);
      const denom=full||v.rules.divisor==='actual'?span(month.first,month.last):30;
      // Split only at a change of source, a service milestone or an employee anniversary.
      let end=last;
      const cut=(next:string|null)=>{if(next&&next>d&&next<=end)end=shiftDate(next,-1)};
      for(const p of s.policies)if(!p.cancelled)cut(p.effective);
      for(const a of s.agreements)cut(a.effective);
      for(const state of s.status)cut(state.start);
      for(const period of s.service){cut(period.start);if(period.end)cut(shiftDate(period.end,1))}
      cut(anniversary(service(s,d),5,cal));
      if(yearStart(s,last,cal)!==year)cut(yearStart(s,last,cal));
      result.push({from:d,through:end,effective,year,source,amount:Days.decimal(String(r.days)).scale(span(d,end),12*denom)});
      d=shiftDate(end,1);
    }
  }
  // Reconcile a complete, continuous, constant-rate service year at its final close.
  // A mid-month hire can otherwise lose a fraction through the fixed-30 divisor.
  const years=new Map<string,Portion[]>();
  for(const row of result){
    if(!years.has(row.year))years.set(row.year,[]);
    years.get(row.year)!.push(row);
  }
  for(const [year,rows] of years){
    if(rows[0].from!==year)continue;
    const last=rows.at(-1)!,next=shiftDate(last.through,1);
    const cal=clock(s,year).calendarKind;
    if(yearStart(s,next,cal)!==next||rows.some(r=>clock(s,r.from).calendarKind!==cal))continue;
    const rate=rateForPolicy(s,year,'accrualPolicy').rate.days;
    if(rows.some(r=>rateForPolicy(s,r.from,'accrualPolicy').rate.days!==rate))continue;
    const total=rows.reduce((v,r)=>v.add(r.amount),zero);
    const missing=Days.decimal(String(rate)).add(total.scale(-1));
    if(missing.n>0n)last.amount=last.amount.add(missing);
  }
  return result;
}
export function dayInfo(s:Inputs,d:string,requireActive=true){
  if(!valid(d))stop('unsupported');
  clock(s,d);if(requireActive)service(s,d);
  const rest=restOn(s.rest,d)??stop('rest');
  const holiday=s.holidays.some((h,i)=>h.start<=d&&d<=h.end&&(!h.branchId||h.branchId===s.branchId)&&
    !s.exceptions.some(e=>e.holidayId===s.holidayIds[i]&&e.original===d&&e.start<=d&&(!e.end||e.end>=d)))||
    s.exceptions.some(e=>e.replacement===d&&e.start<=d&&(!e.end||e.end>=d));
  return {rest:rest.days.includes(new Date(d).getUTCDay()),holiday};
}
export function preview(s:Inputs,start:string,end:string,available:Days,expected:Days):Preview{
  if(!valid(start)||!valid(end)||start>end||start<s.joined)stop('dates');
  if(start<opening(s).from)stop('opening');
  if(start<s.today){
    const route=s.routing??stop('routing');
    if(!route.retro||!['never','limited','unlimited'].includes(route.retro))stop('routing');
    if(route.retro==='limited'&&(!route.retroDays||!route.retroCount))stop('routing');
    if(route.retro==='never')stop('retro');
  }
  let days=0,extension=0;
  const detail:Preview['detail']=[];
  for(let day=start;day<=end;day=shiftDate(day,1)){
    const info=dayInfo(s,day),working=policy(s,day).rules.count==='working';
    if(s.opening.bookings.some(b=>b.start<=day&&day<=b.end))stop('booking');
    const effect=working&&info.holiday?'holiday':working&&info.rest?'rest':info.holiday?'extend':'counted';
    if(effect==='extend')extension++;
    if(effect==='extend'||effect==='counted')days++;
    detail.push({day,effect});
  }
  if(!days)stop('empty');
  let back=shiftDate(end,1);
  for(let i=0;i<extension;i++){
    if(s.opening.bookings.some(b=>b.start<=back&&back<=b.end))stop('booking');
    if(dayInfo(s,back).holiday)extension++;
    back=shiftDate(back,1);
  }
  // D-189: the submission window starts after the last covered day, including extensions.
  if(start<s.today&&s.routing?.retro==='limited'){
    let count=0;
    for(let d=back;d<=s.today;d=shiftDate(d,1)){
      if(s.routing.retroCount==='working'){
        const info=dayInfo(s,d,false);
        if(info.holiday||info.rest)continue;
      }
      if(++count>s.routing.retroDays!)stop('retro');
    }
  }
  for(;;back=shiftDate(back,1)){
    const info=dayInfo(s,back,false);
    if(!info.holiday&&!info.rest)break;
  }
  const {covered,shortfall}=annualCoverage(days,available);
  return {days,extension,back,detail,possible:covered.text(),shortfall:shortfall.text(),expected:expected.text()};
}
