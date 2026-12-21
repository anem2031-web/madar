import { useState } from 'react';
import type { Exception, Holiday } from '../../../../shared/leave-configuration/contracts.ts';
import { display, fields, person, type Editor } from './editor.ts';

function Search({l,find}:Editor) {
  return <form className="config-actions" onSubmit={e=>{
    e.preventDefault();
    find({search:fields(e.currentTarget)('search')});
  }}>
    <label className="field flex-1">{l.find}<input name="search" maxLength={100} type="search" autoComplete="off"/></label>
    <button data-activity="search" className="control">{l.search}</button>
  </form>;
}

export function LinkEditor(p:Editor) {
  const {v,l,lang,preview}=p;
  const t=v.links[0];
  const known=v.people.find(r=>r.id===t.employeeId);
  return <div className="config-card">
    <h3><bdi>{t.username}</bdi></h3>
    <p>{l.current} · {known?person(known,lang):l.noLink}</p>
    <Search {...p}/>
    <form className="grid gap-3" onSubmit={e=>{
      e.preventDefault();
      const get=fields(e.currentTarget),value=get('employee');
      preview({kind:'link',userId:t.userId,employeeId:value==='unlink'?null:value,reason:get('reason')});
    }}>
      <label className="field">{l.employee}
        <select required name="employee" key={v.people.map(i=>i.id).join()} defaultValue="">
          <option value="">{l.choose}</option>
          {known && <option value="unlink">{l.unlink}</option>}
          {v.people.filter(i=>i.id!==t.employeeId).map(i=><option key={i.id} value={i.id}>{person(i,lang)}</option>)}
        </select>
        <small>{l.limit}</small>
      </label>
      <label className="field">{l.reason}<input name="reason" maxLength={300} required/></label>
      <p className="field-hint">{l.session}</p>
      <div className="config-actions"><button data-activity="preview" className="primary-button">{l.preview}</button></div>
    </form>
  </div>;
}

function ExceptionEditor(p:Editor & {employeeId?:string}){
  const {v,l,lang,find,preview,employeeId}=p;
  const [row,edit]=useState<Exception|null>(null);
  const employee=v.people.find(r=>r.id===employeeId);
  const applicable=v.holidays.filter(r=>!r.branchId||r.branchId===employee?.branchId);
  const [holidayId,pick]=useState('');
  const holiday=applicable.find(r=>r.id===holidayId);
  return <section className="config-card">
    <h3>{l.exceptions}</h3>
    <p className="field-hint">{l.exceptionHelp}</p>
    <Search {...p}/>
    <label className="field">{l.employee}
      <select value={employeeId??''} onChange={e=>find(e.target.value?{employeeId:e.target.value}:{search:''})}>
        <option value="">{l.choose}</option>
        {v.people.map(r=><option key={r.id} value={r.id}>{person(r,lang)}</option>)}
      </select>
      {!employee && <small>{l.limit}</small>}
    </label>
    {employee && <>
      {v.exceptions.map(item=><div key={item.id} className="config-actions">
        <span>{item.original} · {l.replacement} {item.replacement}</span>
        <button data-activity="edit" type="button" className="control" onClick={()=>{edit(item);pick(item.holidayId);}}>{l.edit}</button>
      </div>)}
      {!applicable.length?<p>{l.empty}</p>:<form className="grid gap-3" key={row?.id??'add'} onSubmit={e=>{
        e.preventDefault();
        const get=fields(e.currentTarget);
        preview({kind:'exception',id:row?.id??null,exception:{employeeId:employee.id,holidayId,original:row?.original??get('original'),
          replacement:get('replacement'),start:get('start'),end:get('end')||null,reason:get('reason')}});
      }}>
        <div className="config-fields">
          <label className="field">{l.holiday}<select required value={holidayId} disabled={!!row} onChange={e=>pick(e.target.value)}>
            <option value="">{l.choose}</option>
            {applicable.map(h=><option key={h.id} value={h.id}>{display(h,lang)} · {h.start} – {h.end}</option>)}
          </select></label>
          <label className="field">{l.original}<input required type="date" name="original" key={holidayId} min={holiday?.start} max={holiday?.end}
            defaultValue={row?.original??holiday?.start} readOnly={!!row}/></label>
          <label className="field">{l.replacement}<input required type="date" name="replacement" defaultValue={row?.replacement} min={employee.joined}/></label>
          <label className="field">{l.start}<input required type="date" name="start" key={'from'+holidayId} defaultValue={row?.start??holiday?.start}/></label>
          <label className="field">{l.optionalEnd}<input type="date" name="end" defaultValue={row?.end??''}/></label>
          <label className="field">{l.reason}<input required name="reason" maxLength={300} defaultValue={row?.reason}/></label>
        </div>
        <div className="config-actions"><button data-activity="preview" className="primary-button">{l.preview}</button>
          {row && <button data-activity="close" type="button" className="control" onClick={()=>{edit(null);pick('');}}>{l.close}</button>}
        </div>
      </form>}
    </>}
  </section>;
}

export function HolidayEditor(p:Editor & {employeeId?:string}) {
  const {v,l,lang,permissions,preview}=p;
  const manage=permissions.includes('leave.holidays.manage');
  const [row,edit]=useState<Holiday|null>(null);
  const [start,setStart]=useState('');
  return <>
    <div className="config-card">
      {!v.holidays.length && <p>{l.empty}</p>}
      {v.holidays.map(h=>{
        const b=v.branches.find(r=>r.id===h.branchId);
        return <div className="config-actions" key={h.id}>
          <span className="flex-1">{display(h,lang)} · {b?display(b,lang):l.all} · <bdi>{h.start} – {h.end}</bdi></span>
          {manage && <button data-activity="edit" type="button" className="control" onClick={()=>{edit(h);setStart(h.start);}}>{l.edit}</button>}
        </div>;
      })}
      {manage && <form className="grid gap-3" key={row?.id??'add'} onSubmit={e=>{
        e.preventDefault();
        const get=fields(e.currentTarget);
        preview({kind:'holiday',id:row?.id??null,holiday:{name:get('name'),nameEn:get('nameEn'),branchId:get('branch')||null,start,end:get('end')}});
      }}>
        <h3>{row?l.edit:l.add} · {l.holiday}</h3>
        <div className="config-fields">
          <label className="field">{l.arName}<input required name="name" dir="rtl" maxLength={150} defaultValue={row?.name}/></label>
          <label className="field">{l.enName}<input required name="nameEn" dir="ltr" maxLength={150} defaultValue={row?.nameEn}/></label>
          <label className="field">{l.branch}<select name="branch" defaultValue={row?.branchId??''}>
            <option value="">{l.all}</option>{v.branches.map(b=><option value={b.id} key={b.id}>{display(b,lang)}</option>)}
          </select></label>
          <label className="field">{l.start}<input type="date" required value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label className="field">{l.end}<input name="end" required type="date" min={start} defaultValue={row?.end}/></label>
        </div>
        <div className="config-actions"><button data-activity="preview" className="primary-button">{l.preview}</button>
          {row && <button data-activity="close" type="button" className="control" onClick={()=>{edit(null);setStart('');}}>{l.close}</button>}
        </div>
      </form>}
    </div>
    {permissions.includes('employees.read')&&permissions.includes('leave.holidays.exception')&&
      <ExceptionEditor key={p.employeeId??'search'} {...p}/>}
  </>;
}
