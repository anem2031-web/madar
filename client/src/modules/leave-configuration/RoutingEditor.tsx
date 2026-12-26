import { useState } from 'react';
import { countModes, linkedCandidates, routingPart, type RoutingFields, type RoutingGroup } from '../../../../shared/leave-configuration/contracts.ts';
import { fields, role, type Editor } from './editor.ts';

export function RoutingEditor({v,l,preview}:Editor) {
  const r=v.routing;
  const [dirty,setDirty]=useState<RoutingGroup|null>(null);
  const [reset,setReset]=useState(0);
  const [retro,setRetro]=useState(r?.retro??'');
  const [duration,setDuration]=useState(String(r?.completionDays??''));
  const [lead,setLead]=useState(String(r?.reminderDays??''));
  const bad=!!duration && !!lead && Number(lead)>=Number(duration);
  const suggested=v.roles.find(item=>item.code==='hr')?.id??'';
  const initialRoles={approver:r?.approverRole??suggested,reviewer:r?.reviewerRole??suggested};
  const initialBackups={approver:r?.approverBackup??'',reviewer:r?.reviewerBackup??''};
  const [roles,setRoles]=useState(initialRoles);
  const [backups,setBackups]=useState(initialBackups);
  function discard(){
    setDirty(null);setReset(n=>n+1);setRoles(initialRoles);setBackups(initialBackups);
    setRetro(r?.retro??'');setDuration(String(r?.completionDays??''));setLead(String(r?.reminderDays??''));
  }
  function submit(group:RoutingGroup,form:HTMLFormElement){
    const get=fields(form);
    const kind='routing';
    switch(group){
      case 'approvals':return preview({kind,group,routing:{
        approverRole:roles.approver,reviewerRole:roles.reviewer,
        approverBackup:backups.approver||null,reviewerBackup:backups.reviewer||null,
        scope:get('scope') as RoutingFields['scope']}});
      case 'changes':return preview({kind,group,routing:{
        allowChange:get('change')==='yes',allowCancellation:get('cancellation')==='yes'}});
      case 'retroactive':return preview({kind,group,routing:{
        retro:retro as RoutingFields['retro'],retroDays:retro==='limited'?Number(get('retroDays')):null,
        retroCount:retro==='limited'?get('retroCount') as RoutingFields['retroCount']:'calendar'}});
      case 'followUp':if(!bad)preview({kind,group,routing:{completionDays:Number(duration),reminderDays:Number(lead)}});
    }
  }
  function groupForm(group:RoutingGroup,children:React.ReactNode){
    const saved=routingPart(r,group);
    const missing=group==='approvals'&&saved&&(['approver','reviewer'] as const).some(key=>{
      const backup=initialBackups[key];
      const candidates=linkedCandidates(v.candidates,initialRoles[key],backup);
      return !candidates.fallback&&(!!backup||!candidates.primary.length);
    });
    const state=dirty===group?'unsaved':!saved?'unconfigured':missing?'incomplete':'configured';
    return <form className="config-card" aria-label={l[group]} key={group+reset}
      onChange={()=>setDirty(group)} onSubmit={e=>{e.preventDefault();submit(group,e.currentTarget)}}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>{l[group]}</h3><span className={'config-status '+state}>{l[state]}</span>
      </div>
      <fieldset className="grid min-w-0 gap-3" disabled={!!dirty&&dirty!==group}>
        {children}
        {dirty===group&&<small className="field-hint">{l.finishGroup}</small>}
        <div className="config-actions">
          <button data-activity="preview" className="primary-button" disabled={group==='followUp'&&bad}>{l.reviewGroup}</button>
          {dirty===group&&<button data-activity="back" type="button" className="control" onClick={discard}>{l.discardGroup}</button>}
        </div>
      </fieldset>
    </form>;
  }
  return <>
    {groupForm('approvals',<>
    <p className="field-hint">{l.check}</p>
    {(['approver','reviewer'] as const).map(key=>{
      const {primary,fallback}=linkedCandidates(v.candidates,roles[key],backups[key]);
      return <fieldset key={key} className="grid min-w-0 gap-2">
        <legend className="mb-2 font-semibold">{l[key]}</legend>
        <div className="config-fields">
          <label className="field">{l.role}
            <select value={roles[key]} required onChange={e=>setRoles({...roles,[key]:e.target.value})}>
              <option value="">{l.choose}</option>
              {v.roles.map(item=><option key={item.id} value={item.id}>{role(v,l,item.id)}</option>)}
            </select>
          </label>
          <label className="field">{l.backup}
            <select value={backups[key]} onChange={e=>setBackups({...backups,[key]:e.target.value})}>
              <option value="">{l.noBackup}</option>
              {v.candidates.map(item=><option key={item.id} value={item.id} disabled={!item.active||!item.employeeId}>
                {item.username}{!item.employeeId?' · '+l.noLink:''}</option>)}
            </select>
          </label>
        </div>
        <p className="field-hint">{l.candidates} · {primary.length}</p>
        {backups[key]&&!fallback?<p role="alert">{l.invalidBackup}</p>:roles[key]&&!primary.length&&!fallback&&<p role="status">{l.noCandidate}</p>}
      </fieldset>;
    })}
      <label className="field">{l.scope}<select required name="scope" defaultValue={r?.scope??''}>
        <option value="">{l.choose}</option><option value="new">{l.new}</option><option value="pending">{l.pending}</option>
      </select></label>
    </>)}
    {groupForm('changes',<div className="config-fields">
      {(['change','cancellation'] as const).map(k=><label key={k} className="field">{l[k]}
        <select required name={k} defaultValue={r?.allowChange===undefined?'':(k==='change'?r.allowChange:r.allowCancellation)?'yes':'no'}>
          <option value="">{l.choose}</option><option value="yes">{l.yes}</option><option value="no">{l.no}</option>
        </select>
      </label>)}
    </div>)}
    {groupForm('retroactive',<div className="config-fields">
      <label className="field">{l.retro}
        <select value={retro} required onChange={e=>setRetro(e.target.value)}>
          <option value="">{l.choose}</option>{(['never','limited','unlimited'] as const).map(k=><option value={k} key={k}>{l[k]}</option>)}
        </select>
      </label>
      {retro==='limited' && <>
        <label className="field">{l.retroDays}<input name="retroDays" required type="number" min="1" defaultValue={r?.retroDays??''}/></label>
        <label className="field">{l.retroCount}<select required name="retroCount" defaultValue={r?.retro==='limited'?r.retroCount:''}>
          <option value="">{l.choose}</option>{countModes.map(k=><option value={k} key={k}>{l[k]}</option>)}
        </select></label>
      </>}
    </div>)}
    {groupForm('followUp',<div className="config-fields">
      <label className="field">{l.completion}<input type="number" min="2" required value={duration} onChange={e=>setDuration(e.target.value)}/></label>
      <label className="field">{l.reminder}<input type="number" min="1" required value={lead} onChange={e=>setLead(e.target.value)} aria-invalid={bad}/>
        {bad && <small role="alert">{l.less}</small>}
      </label>
    </div>)}
    <p className="field-hint">{l.rest}</p>
  </>;
}
