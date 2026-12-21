import { useState } from 'react';
import type { Language } from '../../i18n/locale.ts';
import type { Employee } from '../../../../shared/employees/contracts.ts';
import type { Change, LeaveData, LeaveProfile, Opening, Section } from '../../../../shared/employees/leave-data.ts';
import { blankOpening, leavePermissions, sections } from '../../../../shared/employees/leave-data.ts';
import type { useEmployees } from './useEmployees.ts';
import { messages, Weekdays, weekday } from './InitialLeave.tsx';
import { employeeErrorText, employeeMessages } from './locale.ts';

type Actions = ReturnType<typeof useEmployees>;
type Labels = typeof messages.ar;
type Props = { employee:Employee; language:Language; permissions:readonly string[]; actions:Actions; disabled:boolean };
function DateField({label,value,min,set,optional=false}:{label:string;value:string|null;min:string;set:(s:string)=>void;optional?:boolean}) {
  return <label className="field min-w-0">{label}<input required={!optional} type="date" value={value??''} min={min} onChange={e=>set(e.target.value)}/></label>;
}
function TextField({label,value,set,max=160,optional=false}:{label:string;value:string;set:(s:string)=>void;max?:number;optional?:boolean}) {
  return <label className="field min-w-0">{label}<input required={!optional} maxLength={max} value={value} onChange={e=>set(e.target.value)}/></label>;
}
function Amount({label,value,set,optional=false}:{label:string;value:string|null;set:(s:string)=>void;optional?:boolean}) {
  return <label className="field min-w-0">{label}<input dir="ltr" inputMode="decimal" required={!optional} pattern="-?[0-9]{1,6}([.][0-9]{1,2})?"
    value={value??''} onChange={e=>set(e.target.value)}/></label>;
}
function OpeningInputs({value:v,set,t,min,allowNew}:{value:Opening;set:(v:Opening)=>void;t:Labels;min:string;allowNew:boolean}) {
  const patch=(part:Partial<Opening>)=>set({...v,...part});
  return <>
    <label className="field">{t.mode}<select value={v.mode} onChange={e=>{
      const mode=e.target.value as Opening['mode'];
      if(mode==='new'){
        if(window.confirm(t.confirmNew))set({...blankOpening('0.00'),mode,matched:true});
      } else patch({mode,matched:false});
    }}>
      {allowNew && <option value="pending">{t.pending}</option>}
      {allowNew && <option value="new">{t.noPrior}</option>}
      <option value="verified">{t.verified}</option>
    </select></label>
    {v.mode!=='new' && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Amount label={t.amount} value={v.amount} set={amount=>patch({amount:amount||null})} optional={v.mode==='pending'}/>
        <DateField label={t.through} min={min} value={v.through} set={through=>patch({through:through||null})} optional={v.mode==='pending'}/>
        <TextField label={t.evidence} value={v.reference} set={reference=>patch({reference})} optional={v.mode==='pending'}/>
      </div>
      <details open={!!v.sources.length}><summary className="cursor-pointer font-bold">{t.source} ({v.sources.length})</summary>
        {v.sources.map((line,i)=><div className="my-3 grid gap-3 sm:grid-cols-3" key={i}>
          <TextField label={t.year} value={line.year} max={4} optional set={year=>patch({sources:v.sources.map((s,j)=>j===i?{...s,year}:s)})}/>
          <Amount label={t.amount} value={line.amount} set={amount=>patch({sources:v.sources.map((s,j)=>j===i?{...s,amount}:s)})}/>
          <button data-activity="remove" type="button" className="control self-end" onClick={()=>patch({sources:v.sources.filter((_,j)=>i!==j)})}>{t.remove}</button>
        </div>)}
        <button data-activity="add" type="button" className="control my-2" onClick={()=>patch({sources:[...v.sources,{year:'',amount:''}]})}>+ {t.add}</button>
      </details>
      <details open={!!v.bookings.length}><summary className="cursor-pointer font-bold">{t.bookings} ({v.bookings.length})</summary>
        {v.bookings.map((b,i)=>{
          const update=(p:Partial<typeof b>)=>patch({matched:false,bookings:v.bookings.map((item,j)=>j===i?{...item,...p}:item)});
          return <div key={i} className="my-3 grid gap-3 sm:grid-cols-2">
            <TextField label={t.evidence} value={b.reference} set={reference=>update({reference})}/>
            <Amount label={t.days} value={b.days} set={days=>update({days})}/>
            <DateField label={t.start} min={min} value={b.start} set={start=>update({start})}/>
            <DateField label={t.endRequired} min={b.start||min} value={b.end} set={end=>update({end})}/>
            <label className="flex items-center gap-2"><input type="checkbox" checked={b.included} onChange={e=>update({included:e.target.checked})}/>{t.included}</label>
            <button data-activity="remove" type="button" className="control" onClick={()=>patch({matched:false,bookings:v.bookings.filter((_,j)=>i!==j)})}>{t.remove}</button>
          </div>;
        })}
        <button data-activity="add" type="button" className="control my-2" onClick={()=>patch({matched:false,bookings:[...v.bookings,{reference:'',start:'',end:'',days:'',included:false}]})}>+ {t.add}</button>
      </details>
      <label className="flex items-center gap-2"><input type="checkbox" required={v.mode==='verified'} checked={v.matched} onChange={e=>patch({matched:e.target.checked})}/>{t.matched}</label>
      {v.mode==='verified' && <p className="field-hint">{t.openHint}</p>}
    </>}
  </>;
}

function describe(value:LeaveData[Section]|null,language:Language) {
  const t=messages[language];
  if(!value)return t.none;
  if (!Array.isArray(value)) return [
    value.mode==='new'?t.noPrior:value.mode==='pending'?t.unknown:t.verified,
    value.amount, value.through, value.reference, ...value.sources.map(s=>(s.year||t.opening)+' · '+s.amount),
    ...value.bookings.map(b=>[b.reference,b.start,b.end,b.days,b.included?t.included:'' ].join(' · ')),
    value.matched?t.matched:''
  ].filter(Boolean).join(' / ');
  return value.map(v=>[v.start,'status' in v?t[v.status]:v.end,'days' in v?v.days.map(d=>weekday(d,language)).join(' '):v.reference,
    'reason' in v?(v.reason==='initial'?t.initial:v.reason):''].filter(Boolean).join(' · ')).join(' / ') || t.none;
}
function dayLabel(date:string,language:Language) {
  return new Intl.DateTimeFormat(language==='ar'?'ar-SA-u-ca-gregory':'en-GB',{timeZone:'Asia/Riyadh',dateStyle:'short',timeStyle:'short'}).format(new Date(date));
}

type RestIssue = { kind: 'conflict'; start: string; end: string } | { kind: 'weeklyIssue' };

export function restScheduleIssue(rows: LeaveData['rest']): RestIssue | null {
  const temporary = rows.filter(row => row.end).sort((a,b) => a.start.localeCompare(b.start));
  for (let i = 1; i < temporary.length; i++) {
    const { start, end } = temporary[i - 1];
    if (end && end >= temporary[i].start) return { kind: 'conflict', start, end };
  }
  return rows.some(row => !row.days.length) ? { kind: 'weeklyIssue' } : null;
}

export function RestIssueAlert({issue, language}: {issue: RestIssue; language: Language}) {
  const t = messages[language];
  return <p role="alert" className="feedback feedback-error">
    {issue.kind === 'conflict'
      ? <>{t.conflict} <bdi dir="ltr">{issue.start} – {issue.end}</bdi>. {t.conflictHint}</>
      : t.weeklyIssue}
  </p>;
}

function LeaveEditor({employee,language,actions,disabled,change:initial,close,profile:p}:Props&{change:Change;close:()=>void;profile:LeaveProfile}) {
  const [change,setChange]=useState(initial),[reason,setReason]=useState('');
  const [review,setReview]=useState<Awaited<ReturnType<Actions['preview']>>>();
  const [issue,setIssue]=useState<RestIssue | null>(null);
  const t=messages[language], min=employee.joinedOn, today=p.clock.day??'', section=change.section;
  const proposed:Change=change.section==='rest' ? {section:'rest',value:change.value.map(row=>{
    const original=p.data.rest?.find(r=>r.start===row.start && r.end===row.end && r.days.join()===row.days.join());
    return { ...row,reason:original?.reason??reason };
  })}:change;
  const input={ employeeId:employee.id,expectedVersion:employee.version,change:proposed,reason,correction:section==='opening'&&p.verified };
  const remove=(i:number)=>setChange({...change,value:Array.isArray(change.value)?change.value.filter((_,j)=>i!==j):change.value} as Change);
  return <form className="auth-form mt-4 min-w-0 rounded-xl border border-line bg-slate-50 p-4" onSubmit={async e=>{
    e.preventDefault();
    if(disabled)return;
    setIssue(null);
    if(review){
      if(review.canSave && await actions.saveLeave(input,review.preview)) close();
      return;
    }
    if(change.section==='rest'){
      const problem = restScheduleIssue(change.value);
      if (problem) { setIssue(problem); return; }
    }
    setReview(await actions.preview(input));
  }}>
    <h4 className="font-bold">{t[section]}</h4>
    {review ? <div className="grid min-w-0 gap-3 break-words sm:grid-cols-2">
      <div><b>{t.before}</b><p>{describe(review.before,language)}</p>{review.currentNet!==null && <p>{t.net} · {review.currentNet}</p>}</div>
      <div><b>{t.after}</b><p>{describe(review.after,language)}</p>{review.proposedNet!==null && <p>{t.net} · {review.proposedNet}</p>}</div>
      {review.intervals.map(row=><p key={row.start} className="sm:col-span-2">
        {t.start} <bdi>{row.start}</bdi> {row.end&&<>{t.endRequired} <bdi>{row.end}</bdi></>}
        {' · '}{t.before} {row.previous?t[row.previous]:t.unknown} · {t.after} {row.proposed?t[row.proposed]:t.unknown}
      </p>)}
      <p>{t.cause} · {reason}</p>
      {!review.canSave && <p role="alert">{t.noDay} {review.clock.next&&dayLabel(review.clock.next,language)}</p>}
    </div> : <fieldset disabled={disabled} className="grid min-w-0 gap-4" onChange={()=>setIssue(null)}>
      {change.section==='opening'? <OpeningInputs t={t} min={min} value={change.value} allowNew={p.data.opening?.mode!=='verified'}
        set={value=>setChange({section:'opening',value})}/> : <>
        {section==='rest' && <p className="field-hint">{t.restHint}</p>}
        {section==='status' && <p className="field-hint">{t.refHint}</p>}
        {change.value.map((row,i)=>{
          const patch=(data:Partial<typeof row>)=>setChange({...change,value:change.value.map((r,j)=>i===j?{...r,...data}:r)} as Change);
          return <div key={i} className="grid min-w-0 gap-3 rounded-xl border border-line bg-white p-3 sm:grid-cols-2">
            <DateField label={section==='status'?t.effective:t.start} value={row.start} min={min} set={start=>patch({start})}/>
            {'status' in row ? <label className="field">{t.status}<select value={row.status} onChange={e=>patch({status:e.target.value==='active'?'active':'inactive'})}>
              <option value="active">{t.active}</option><option value="inactive">{t.inactive}</option></select></label> :
              <DateField label={t.end} min={row.start||min} optional value={row.end} set={end=>patch({end:end||null})}/>}
            {'days' in row ? <>
              <Weekdays language={language} days={row.days} set={days=>patch({days})}/>
            </> : <TextField label={t.evidence} optional={section==='status'} value={row.reference} set={reference=>patch({reference})}/>}
            {(!('status' in row) || !p.data.status?.[i] || (today && p.data.status[i].start>today)) &&
              <button data-activity="remove" className="control self-end" type="button" onClick={()=>{setIssue(null);remove(i);}}>{t.remove}</button>}
          </div>;
        })}
        <button data-activity="add" type="button" className="control justify-self-start" onClick={()=>{
          setIssue(null);
          if(change.section==='status') setChange({section:'status',value:[...change.value,{start:today,status:employee.employmentStatus==='active'?'inactive':'active',reference:''}]});
          if(change.section==='rest') setChange({section:'rest',value:[...change.value,{start:today,end:null,days:[],reason:''}]});
          if(change.section==='service') setChange({section:'service',value:[...change.value,{start:'',end:null,reference:''}]});
        }}>+ {t.add} · {t[section]}</button>
      </>}
      <TextField label={t.cause} max={300} value={reason} set={setReason}/>
    </fieldset>}
    {issue && <RestIssueAlert issue={issue} language={language}/>}
    {actions.error && <p className="feedback feedback-error" role="alert">{employeeErrorText(actions.error,employeeMessages[language])}</p>}
    <div className="flex flex-wrap gap-2">
      <button data-activity={review?"save":"preview"} className="primary-button" type="submit" disabled={disabled||review?.canSave===false}>{actions.pending?t.working:review?t.save:t.preview}</button>
      {review && <button data-activity="back" className="control" type="button" disabled={actions.pending} onClick={()=>{actions.clearFeedback();setReview(undefined);}}>{t.back}</button>}
      <button data-activity="cancel" className="control" type="button" disabled={actions.pending} onClick={close}>{t.cancel}</button>
    </div>
  </form>;
}

export function LeavePanel(props:Props) {
  const {employee,language,permissions,actions,disabled}=props;
  const [change,setChange]=useState<Change>();
  const t=messages[language], p=employee.leave;
  if(!p)return null;
  const permitted=(key:Section)=>permissions.includes(leavePermissions[key]) && p.data[key]!==undefined;
  const locked=p.verified&&!permissions.includes('employees.opening.correct');
  return <section className="mt-5 min-w-0 border-t border-line pt-5">
    <h3 className="font-bold">{t.title}</h3>
    <p className="field-hint">{p.clock.day?t.today+' · '+p.clock.day:t.noDay}
      {!p.clock.day && p.clock.asOf && ' '+t.last+' '+p.clock.asOf}
      {!p.clock.day && p.clock.next && ' '+t.next+' '+dayLabel(p.clock.next,language)}</p>
    {!!p.missing.length && <p className="my-3 text-sm text-amber-800">{t.missing} · {p.missing.map(s=>t[s]).join(' / ')}</p>}
    <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
      {sections.map(key=><div key={key} className="min-w-0 rounded-xl border border-line p-4 text-sm">
        <h4 className="font-bold">{t[key]}</h4>
        {key==='status'&&<><p>{t[employee.employmentStatus]} · {p.statusFrom?t.current+' '+p.statusFrom:t.unknown}</p>
          {p.nextStatus&&<p>{t.future} · {p.nextStatus.start} · {t[p.nextStatus.status]}</p>}</>}
        {key==='rest'&&<p>{p.currentRest?p.currentRest.days.map(d=>weekday(d,language)).join(' / '):t.unknown}
          {p.currentRest?.end&&' · '+t.endRequired+' '+p.currentRest.end}</p>}
        {key==='opening'&&<p>{employee.annualLeaveOpeningBalance??'—'} · {p.verified?t.verified:t.unknown}</p>}
        {key==='service'&&permitted(key)&&<p className="break-words">{describe(p.data.service??[],language)}</p>}
        {permitted(key)&&<>{key==='opening'&&locked?<p>{t.locked}</p>:
          <button data-activity={key==="status"?"changeStatus":key==="rest"?"rest":key==="opening"?"opening":"service"} className="control mt-3" type="button" disabled={disabled||!!change} onClick={()=>{
            actions.clearFeedback();setChange({section:key,value:p.data[key]} as Change);
          }}>{key==='status'?employeeMessages[language].changeStatus:key==='rest'?t.adjust:t.edit+' · '+t[key]}</button>}
          <details className="mt-3 break-words"><summary className="cursor-pointer text-primary">{t.history}</summary>
            {p.history.filter(r=>r.section===key).map(r=><div key={r.version} className="mt-2 border-t border-line py-2">
              <b>{dayLabel(r.createdAt,language)} · {t.version} {r.version}</b><p>{r.reason||t.initial}</p>
              <p>{t.before} · {describe(r.before,language)}</p><p>{t.after} · {describe(r.after,language)}</p></div>)}
          </details></>}
      </div>)}
    </div>
    {change&&permitted(change.section)&&!(change.section==='opening'&&locked)&&<LeaveEditor {...props} change={change} profile={p} close={()=>{actions.clearFeedback();setChange(undefined);}}/>}
  </section>;
}
