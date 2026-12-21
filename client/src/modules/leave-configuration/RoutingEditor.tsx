import { useState } from 'react';
import { countModes, linkedCandidates, type Routing } from '../../../../shared/leave-configuration/contracts.ts';
import { fields, role, type Editor } from './editor.ts';

export function RoutingEditor({v,l,preview}:Editor) {
  const r=v.routing;
  const [retro,setRetro]=useState<string>(r?.retro??'');
  const [duration,setDuration]=useState(r?String(r.completionDays):'');
  const [lead,setLead]=useState(r?String(r.reminderDays):'');
  const bad=!!duration && !!lead && Number(lead)>=Number(duration);
  const base=v.roles.find(item=>item.code==='hr')?.id??'';
  const [roles,setRoles]=useState({approver:r?.approverRole??base,reviewer:r?.reviewerRole??base});
  const [backups,setBackups]=useState({approver:r?.approverBackup??'',reviewer:r?.reviewerBackup??''});
  return <form className="config-card" onSubmit={e=>{
    e.preventDefault();
    const get=fields(e.currentTarget);
    if(bad)return;
    const routing:Routing={
      approverRole:roles.approver, reviewerRole:roles.reviewer,
      approverBackup:backups.approver||null, reviewerBackup:backups.reviewer||null,
      scope:get('scope') as Routing['scope'],allowChange:get('change')==='yes',
      allowCancellation:get('cancellation')==='yes',retro:retro as Routing['retro'],
      retroDays:retro==='limited'?Number(get('retroDays')):null,retroCount:retro==='limited'?get('retroCount') as Routing['retroCount']:'calendar',
      completionDays:Number(duration),reminderDays:Number(lead),
    };
    preview({kind:'routing',routing});
  }}>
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
        {backups[key]&&!fallback?<p role="alert">{l.invalidBackup}</p>:!primary.length&&!fallback&&<p role="status">{l.noCandidate}</p>}
      </fieldset>;
    })}
    <div className="config-fields">
      <label className="field">{l.scope}<select required name="scope" defaultValue={r?.scope??''}>
        <option value="">{l.choose}</option><option value="new">{l.new}</option><option value="pending">{l.pending}</option>
      </select></label>
      {(['change','cancellation'] as const).map(k=><label key={k} className="field">{l[k]}
        <select required name={k} defaultValue={r?(k==='change'?r.allowChange:r.allowCancellation)?'yes':'no':''}>
          <option value="">{l.choose}</option><option value="yes">{l.yes}</option><option value="no">{l.no}</option>
        </select>
      </label>)}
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
      <label className="field">{l.completion}<input type="number" min="2" required value={duration} onChange={e=>setDuration(e.target.value)}/></label>
      <label className="field">{l.reminder}<input type="number" min="1" required value={lead} onChange={e=>setLead(e.target.value)} aria-invalid={bad}/>
        {bad && <small role="alert">{l.less}</small>}
      </label>
    </div>
    <p className="field-hint">{l.rest}</p>
    <div className="config-actions"><button data-activity="preview" className="primary-button" disabled={bad}>{l.preview}</button></div>
  </form>;
}
