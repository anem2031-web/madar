import { routingPart } from '../../../../shared/leave-configuration/contracts.ts';
import { useEffect } from 'react';
import type { Annual, ExceptionFields, HolidayFields, Preview, Routing } from '../../../../shared/leave-configuration/contracts.ts';
import { usePasswordPrivacy } from '../auth/password-privacy.ts';
import { display, person, role, type Editor } from './editor.ts';
import { policyText } from './AnnualEditor.tsx';

type Props=Editor & {review:Preview; username:string; back:()=>void; confirm:(password?:string)=>void; uncertain:boolean};
export function Review(props:Props) {
  const {v,l,lang,review:r,username,back,confirm,uncertain}=props;
  const ref=usePasswordPrivacy(()=>{});
  useEffect(()=>{ref.current?.focus();},[ref]);
  const c=r.command;
  const policy=(a:Annual|null)=>a?[policyText(props,a.definition,a.rules),a.effective??l.draft].join(' · '):'—';
  const label=(id:string|null)=>{
    const p=v.people.find(p=>p.id===id);
    return p?person(p,lang):l.noLink;
  };
  const holiday=(h?:HolidayFields)=>{
    if(!h)return '—';
    const b=v.branches.find(b=>b.id===h.branchId);
    return [h.name,h.nameEn,b?display(b,lang):l.all,h.start,h.end].join(' · ');
  };
  const exception=(x?:ExceptionFields)=>{
    if(!x)return '—';
    const h=v.holidays.find(a=>a.id===x.holidayId);
    return [label(x.employeeId),h&&display(h,lang),x.original,l.replacement,x.replacement,x.start,x.end??'…',x.reason].join(' · ');
  };
  const backup=(id:string|null)=>v.candidates.find(user=>user.id===id)?.username??l.noBackup;
  const route=(d:Routing|null)=>{
    if(!d||c.kind!=='routing')return '—';
    switch(c.group){
      case 'approvals':return <ul>
        <li>{l.approver} · {role(v,l,d.approverRole!)} · {backup(d.approverBackup??null)}</li>
        <li>{l.reviewer} · {role(v,l,d.reviewerRole!)} · {backup(d.reviewerBackup??null)}</li>
        <li>{l.scope} · {l[d.scope!]}</li></ul>;
      case 'changes':return <ul><li>{l.change} · {d.allowChange?l.yes:l.no}</li>
        <li>{l.cancellation} · {d.allowCancellation?l.yes:l.no}</li></ul>;
      case 'retroactive':return <ul><li>{l[d.retro!]}</li>
        {d.retro==='limited'&&<><li>{l.retroDays} · {d.retroDays}</li><li>{l.retroCount} · {l[d.retroCount!]}</li></>}
      </ul>;
      case 'followUp':return <ul><li>{l.completion} · {d.completionDays}</li><li>{l.reminder} · {d.reminderDays}</li></ul>;
    }
  };
  const changes=()=>{
    switch(c.kind){
      case 'link':return [label(v.links[0].employeeId),label(c.employeeId)];
      case 'holiday':return [holiday(v.holidays.find(a=>a.id===c.id)),holiday(c.holiday)];
      case 'exception':return [exception(v.exceptions.find(a=>a.id===c.id)),exception(c.exception)];
      case 'routing':return [route(routingPart(v.routing,c.group)),route(c.routing)];
      case 'prepare':return [policy(r.current??r.previous),policyText(props,v.definitions.find(d=>d.id===c.definitionId)!,c.rules)+' · '+l.draft];
      case 'activate':return [policy(r.previous),policy({...r.current!,effective:c.effective})];
      case 'cancel':return [policy(r.current),policy(r.previous)];
    }
  };
  const [before,after]=changes();
  return <form className="config-card" ref={ref} tabIndex={-1} onSubmit={e=>{
    e.preventDefault();
    const input=e.currentTarget.elements.namedItem('password');
    const value=input instanceof HTMLInputElement?input.value:undefined;
    if(input instanceof HTMLInputElement)input.value='';
    confirm(value);
  }}>
    <h3>{l.preview} · {l[c.kind==='routing'?c.group:c.kind]} {c.kind==='link'&&<bdi>{v.links[0].username}</bdi>}</h3>
    <div className="config-fields">
      <div><h4>{l.before}</h4>{before}</div>
      <div><h4>{l.after}</h4>{after}</div>
    </div>
    {'reason' in c && c.reason && <p>{l.reason} · {c.reason}</p>}
    {c.kind==='link'&& <><p>{l.linkedAlso} · {r.affected}</p>{r.linkedAccounts.length>0 && <p><bdi>{r.linkedAccounts.join(' · ')}</bdi></p>}<p>{l.session}</p></>}
    {c.kind==='routing'&&c.group==='approvals'&& <><p>{l.check}</p>{r.conflicts>0&&<p>{l.noCandidate} · {r.conflicts}</p>}</>}
    {c.kind==='holiday'&&<p>{l.conflicts} · {r.conflicts}</p>}
    {(c.kind==='activate'||c.kind==='cancel') && <>
      {r.current?.effective && <p>{l.scheduled} · {r.current.effective}</p>}
      {r.next && <p>{l.next} · {r.next}</p>}
      <p className="field-hint">{l.noImpact}</p>
    </>}
    {c.kind!=='prepare'&&c.kind!=='routing'&&c.kind!=='link'&&<p>{l.affected} · {r.affected}</p>}
    <p className="field-hint">{l.noChange}</p>
    {r.warnings.map(w=><p key={w} className="feedback feedback-error" role="alert">{l[w]}</p>)}
    {c.kind==='link' && <>
      <input type="text" autoComplete="username" value={username} readOnly hidden/>
      <label className="field">{l.password} · {username}<input type="password" name="password" autoComplete="current-password" required dir="ltr"/></label>
    </>}
    <div className="config-actions">
      <button data-activity="save" className="primary-button" disabled={!!r.warnings.length}>{l.save}</button>
      <button data-activity="back" type="button" className="control" disabled={uncertain} onClick={back}>{l.back}</button>
    </div>
  </form>;
}
