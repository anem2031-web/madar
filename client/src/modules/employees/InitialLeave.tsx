import ar from '../../../../shared/i18n/ar/employee-leave.ts';
import en from '../../../../shared/i18n/en/employee-leave.ts';
import { blankOpening } from '../../../../shared/employees/leave-data.ts';
import type { InitialData } from '../../../../shared/employees/leave-data.ts';
import type { Language } from '../../i18n/locale.ts';
import type { EmployeeDraft } from './form-data.ts';
import { employeeDecimal, validEmployeeDate } from './form-data.ts';

export const messages = {ar,en};
export function weekday(day: number,language:Language) {
  return new Intl.DateTimeFormat(language,{weekday:'long',timeZone:'UTC'}).format(Date.UTC(2026,0,4+day));
}
export function Weekdays({days,language,set}:{days:number[];language:Language;set:(days:number[])=>void}) {
  return <fieldset className="min-w-0"><legend className="font-bold">{messages[language].weekly}</legend>
    <div className="flex flex-wrap gap-3 py-2">{[0,1,2,3,4,5,6].map(day=>
      <label className="flex items-center gap-2" key={day}><input type="checkbox" checked={days.includes(day)}
        onChange={e=>set(e.target.checked ? [...days,day].sort() : days.filter(d=>d!==day))}/>{weekday(day,language)}</label>)}</div>
  </fieldset>;
}
function chosen(d:EmployeeDraft) {
  return d.restDays ? d.restDays.split(',').filter(v=>/^[0-6]$/.test(v)).map(Number) : [];
}
export function initialData(d:EmployeeDraft):InitialData | null {
  const start=d.statusFrom, days=chosen(d), restStart=d.restStart ?? d.joinedOn;
  if (!start || !validEmployeeDate(start) || start < d.joinedOn || (days.length && (!validEmployeeDate(restStart) || restStart < d.joinedOn))) return null;
  const initial:InitialData={start};
  if(days.length) initial.rest={days,start:restStart,end:null,reason:'initial'};
  if(d.openingMode==='new') initial.opening={...blankOpening('0.00'),mode:'new',matched:true};
  if(d.openingMode==='verified'){
    const amount=employeeDecimal(d.annualLeaveOpeningBalance);
    if(!amount || !d.openingRef?.trim() || d.openingMatched!=='yes' || !d.openingThrough || !validEmployeeDate(d.openingThrough) || d.openingThrough<d.joinedOn) return null;
    initial.opening={...blankOpening(amount),mode:'verified',matched:true,through:d.openingThrough,reference:d.openingRef};
  }
  return initial;
}

export function InitialLeave({d,change,language,permissions,invalid}:{d:EmployeeDraft;change:(update:Partial<EmployeeDraft>)=>void;
  language:Language;permissions:readonly string[];invalid:boolean}) {
  const t=messages[language], start=d.statusFrom ?? d.joinedOn, days=chosen(d);
  return <div className="mt-5 grid min-w-0 gap-4 border-t border-line pt-4">
    <h4 className="font-bold">{t.title}</h4>
    <label className="field">{t.effective}<input type="date" min={d.joinedOn} value={start} onChange={e=>change({statusFrom:e.target.value})}/></label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!d.statusFrom} disabled={!start}
      onChange={e=>change({statusFrom:e.target.checked ? start : undefined})}/>{t.confirm}</label>
    {permissions.includes('employees.rest.manage') && <>
      <Weekdays days={days} language={language} set={value=>change({restDays:value.join(',')})}/>
      {!!days.length && <label className="field">{t.start}<input type="date" value={d.restStart??d.joinedOn} min={d.joinedOn} onChange={e=>change({restStart:e.target.value})}/></label>}
    </>}
    {permissions.includes('employees.opening.document') && <>
      <label className="field">{t.mode}<select value={d.openingMode??'pending'} onChange={e=>{
        const openingMode=e.target.value;
        if(openingMode==='new' && d.annualLeaveOpeningBalance && Number(d.annualLeaveOpeningBalance)!==0 && !window.confirm(t.confirmNew))return;
        change({openingMode,...(openingMode==='new'?{annualLeaveOpeningBalance:'0.00'}:{})});
      }}><option value="pending">{t.pending}</option><option value="new">{t.noPrior}</option><option value="verified">{t.verified}</option></select></label>
      {d.openingMode==='verified' && <>
        <label className="field">{t.through}<input type="date" min={d.joinedOn} value={d.openingThrough??''} onChange={e=>change({openingThrough:e.target.value})}/></label>
        <label className="field">{t.evidence}<input value={d.openingRef??''} maxLength={160} onChange={e=>change({openingRef:e.target.value})}/></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={d.openingMatched==='yes'} onChange={e=>change({openingMatched:e.target.checked?'yes':''})}/>{t.noBookings}</label>
      </>}
    </>}
    <p className="field-hint">{t.choose}</p>
    {invalid && <p className="feedback feedback-error" role="alert">{t.required}</p>}
  </div>;
}
