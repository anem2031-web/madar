import { useState } from 'react';
import { activePolicy, countModes, evidenceModes } from '../../../../shared/leave-configuration/contracts.ts';
import type { Annual, AnnualRules, Definition } from '../../../../shared/leave-configuration/contracts.ts';
import { display, fields, type Editor } from './editor.ts';

export function policyText({l,lang}: Pick<Editor,'l'|'lang'>, d:Definition, r:AnnualRules) {
  return [display(d,lang), l.version+' '+d.version, l.entitlement+' '+d.annual, l.senior+' '+d.senior, l[r.count], l[r.divisor], l[r.evidence]].join(' · ');
}
export function AnnualEditor(props: Editor) {
  const {v,l,lang,permissions,preview}=props;
  const [draft,setDraft]=useState<Annual|null>(null);
  const [selected,setSelected]=useState<Annual|null>(null);
  const [cancel,setCancel]=useState(false);
  const canPrepare=permissions.includes('leave.types.read') && permissions.includes('leave.annual.prepare');
  const canActivate=permissions.includes('leave.types.read') && permissions.includes('leave.annual.activate');
  const active=activePolicy(v.annual,v.today);
  const eligible=v.definitions.filter(d=>d.eligible);
  return <>
    <p className="card-description">{l.annualNote}</p>
    {!v.today && <p className="feedback feedback-error">{l.uncovered}</p>}
    {canPrepare && <form className="config-card" key={draft?.id??'new'} onSubmit={event=>{
      event.preventDefault();
      const get=fields(event.currentTarget);
      preview({kind:'prepare',id:draft?.id??null,definitionId:get('definition'),
        rules:{count:get('count'),divisor:get('divisor'),evidence:get('evidence')} as AnnualRules});
    }}>
      <h3>{l.prepare}{draft && ' · '+l.revision+' '+draft.version}</h3>
      <p className="field-hint">{l.eligibility}</p>
      <div className="config-fields">
        <label className="field">{l.definition}
          <select name="definition" required defaultValue={draft?.definitionId??''}>
            <option value="">{l.choose}</option>
            {v.definitions.map(d=><option value={d.id} key={d.id} disabled={!d.eligible}>{display(d,lang)} · {l.version} {d.version} · {l.entitlement} {d.annual} · {l.senior} {d.senior}</option>)}
          </select>
        </label>
        <label className="field">{l.count}<select name="count" required defaultValue={draft?.rules.count??''}>
          <option value="">{l.choose}</option>{countModes.map(k=><option value={k} key={k}>{l[k]}</option>)}
        </select></label>
        <label className="field">{l.divisor}<select name="divisor" required defaultValue={draft?.rules.divisor??''}>
          <option value="">{l.choose}</option><option value="actual">{l.actual}</option><option value="fixed30">{l.fixed30}</option>
        </select></label>
        <label className="field">{l.evidence}<select name="evidence" defaultValue={draft?.rules.evidence??'optional'}>
          {evidenceModes.map(k=><option value={k} key={k}>{l[k]}</option>)}
        </select></label>
      </div>
      {!eligible.length && <p className="feedback feedback-error">{l.ineligible}</p>}
      <div className="config-actions">
        <button data-activity="preview" className="primary-button" disabled={!eligible.length}>{l.preview}</button>
        {draft && <button data-activity="close" type="button" className="control" onClick={()=>setDraft(null)}>{l.close}</button>}
      </div>
    </form>}
    {!v.annual.length && <p className="config-card">{l.empty}</p>}
    {v.annual.map(r=>{
      const scheduled=!!r.effective && !!v.today && r.effective>v.today;
      const status=r.cancelled?l.cancelled:!r.effective?l.draft:!v.today?l.uncovered:scheduled?l.scheduled:active?.id===r.id?l.active:l.past;
      return <article className="config-card" key={r.id}>
        <h3>{status} · {l.revision} {r.version} {r.effective && <bdi>{r.effective}</bdi>}</h3>
        <p>{policyText(props,r.definition,r.rules)}</p>
        {!r.cancelled && (!r.effective||scheduled) && <div className="config-actions">
          {canPrepare && !r.effective && <button data-activity="edit" className="control" type="button" onClick={e=>{
            setDraft(r); setSelected(null);
            e.currentTarget.closest('fieldset')?.querySelector('form')?.scrollIntoView({block:'center'});
          }}>{l.edit}</button>}
          {canActivate && <button data-activity="activate" className="control" type="button" onClick={()=>{setSelected(r);setCancel(false);}}>{l.activate}</button>}
          {canActivate && scheduled && <button data-activity="cancel" type="button" className="control" onClick={()=>{setSelected(r);setCancel(true);}}>{l.cancel}</button>}
        </div>}
        {canActivate && selected===r && <form key={String(cancel)} className="grid gap-3" onSubmit={event=>{
          event.preventDefault();
          const get=fields(event.currentTarget),reason=get('reason');
          preview(cancel?{kind:'cancel',id:r.id,reason}:{kind:'activate',id:r.id,effective:get('effective'),reason});
        }}>
          {!cancel && <label className="field">{l.effective}<input type="date" name="effective" required defaultValue={r.effective??''}/></label>}
          <label className="field">{l.reason}<input name="reason" maxLength={300} required={cancel}/><small>{l.reasonHint}</small></label>
          <div className="config-actions"><button data-activity="preview" className="primary-button">{l.preview}</button>
            <button data-activity="close" type="button" className="control" onClick={()=>setSelected(null)}>{l.close}</button></div>
        </form>}
      </article>;
    })}
  </>;
}
