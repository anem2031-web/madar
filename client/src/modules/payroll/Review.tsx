import {useState} from 'react';
import {workflowRights,type Workflow,type Action,type Flow,type Match,type Movement} from '../../../../shared/payroll/contracts.ts';
import {money} from '../../../../shared/annual-leave/operations.ts';
import type ar from '../../../../shared/i18n/ar/payroll.ts';

type Props={flow:Flow;t:typeof ar;month:string;revision:number;language:'ar'|'en';permissions:readonly string[];
  run:(command:Workflow)=>void;match?:Match};
const control='control border border-line bg-white px-3 text-teal-800 disabled:opacity-50';
const price=(v:number)=>(v/100).toFixed(2);
export function Review({flow:f,t,month,revision,language,permissions,run,match:m}:Props){
 const [reason,setReason]=useState(''),[checked,setChecked]=useState(false);
 const [state,setState]=useState('success'),[entryId,setId]=useState('');
 const [inputs,setInputs]=useState({bankCode:'',bankRef:'',batch:'',lineKey:'',amount:'',date:''});
 const allowed=(a:Action)=>workflowRights[a].every(k=>permissions.includes('payroll.'+k));
 const button=(action:Action,disabled=false)=>{
  if(!allowed(action))return null;
  const read=['slip','download','print','review'].includes(action);
  return <button data-activity={read?'details':'save'} type="button" className={control} disabled={disabled}
   onClick={()=>{
    if(!read&&!window.confirm(t.confirmAction+' — '+t[action]+' · '+month+'?'))return;
    const command:Workflow={op:'workflow',action,month,revision,version:f.version,language};
    if(!read)Object.assign(command,{operationId:crypto.randomUUID(),reason,checked});
    if(m)Object.assign(command,{employeeId:m.employeeId,matchVersion:m.version});
    if(['record','confirm','recordReturn'].includes(action)){
     command.entryId=entryId;
     command.bank={source:inputs.bankCode,reference:inputs.bankRef,batch:inputs.batch,lineKey:inputs.lineKey,
       amount:action==='confirm'?0:money(inputs.amount),date:inputs.date||null,state:action==='recordReturn'?'success':state};
    }
    run(command);
   }}>{t[action]}</button>;
 };
 const note=<label className="grid gap-1">{t.reason}<input className={control} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>;
 const check=(label:string)=><label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> {label}</label>;
 const box='grid gap-3 rounded-xl bg-teal-50 p-3 min-w-0';
 const actions='flex flex-wrap gap-2';
 if(!m)return <div className={box}>
  <strong>{t[f.state]} <bdi>{f.number}</bdi></strong>
  {f.state==='matching'&&<p>{t.matched} {f.matches.filter(x=>x.state==='matched').length} / {f.matches.length}
    {' · '}{t.waiting} {f.matches.filter(x=>x.state==='pending').length}
    {' · '}{t.remaining} <bdi>{price(f.matches.reduce((a,x)=>a+Math.max(0,x.remaining),0))}</bdi></p>}
  {f.state==='pendingReview'&&f.mine&&<p>{t.maker}</p>}
  {((f.state==='pendingReview'&&allowed('return'))||(f.state==='approved'&&allowed('withdraw')))&&note}
  {f.state==='approved'&&(allowed('beginMatching')||allowed('withdraw'))&&check(t.notSent)}
  {f.state==='matching'&&allowed('close')&&check(t.reviewed)}
  <div className={actions}>
   {f.state==='draft'&&button('submit',!f.mine)}
   {f.state==='pendingReview'&&<>{button('approve',f.mine)}{button('return',!reason.trim())}</>}
   {f.state==='approved'&&<>{button('beginMatching',!checked)}{button('withdraw',!checked||!reason.trim())}</>}
   {f.state==='matching'&&button('close',!checked||!f.matches.length||f.matches.some(x=>x.state!=='matched'))}
   {button('review')}
  </div>
  {f.history.map((h,i)=><p key={i}><bdi>{h.at} UTC</bdi> · #{h.revision} · {t[h.action as Action]} {h.reason}</p>)}
 </div>;
 const pending=m.entries.find(e=>e.state==='pending');
 const matched=m.state==='matched';
 const entry=m.entries.find(e=>e.id===entryId);
 const result=(e:Movement)=>e.originalId?t.recordReturn:e.state==='success'?t.success:e.state==='failed'?t.failure:t.waiting;
 const canRecord=allowed('record')&&!matched;
 return <div className={box}>
  <strong>{matched?t.matched:t.remaining+' '+price(m.remaining)}</strong>
  {m.state==='excess'&&<p role="alert">{t.excess}</p>}
  {m.entries.map(e=><p key={e.id}>{result(e)} · <bdi>{e.reference} {e.lineKey} · {price(e.amount)} · {e.date}</bdi></p>)}
  {f.state==='closed'&&m.remaining>0&&<p>{t.referred} · {price(m.remaining)}</p>}
  {matched&&<div className={actions}>{button('slip')}{button('print')}{button('download')}</div>}
  {(f.state==='matching'||f.state==='closed')&&<>
   {pending&&<p>{t.unknownBank}</p>}
   {(canRecord||allowed('recordReturn')&&m.entries.some(e=>e.state==='success'&&!e.originalId))&&
    <details><summary className="cursor-pointer">{matched?t.recordReturn:t.record}</summary>
     <div className="grid gap-3 pt-2">
      <select aria-label={t.record} className={control} value={entryId} onChange={e=>{setId(e.target.value);setState('success')}}>
       <option value="">{t.record}</option>
       {m.entries.filter(e=>!e.originalId&&(e.state==='pending'&&canRecord||e.state==='success'&&allowed('recordReturn'))).map(e=>
        <option key={e.id} value={e.id}>{e.state==='pending'?t.confirm:t.recordReturn} · {e.reference} {e.lineKey} · {price(e.amount)}</option>)}
      </select>
      <div className="grid gap-2 sm:grid-cols-2">
       {entry?.state!=='success'&&<label className="grid">{t.record}<select className={control} value={state} onChange={e=>setState(e.target.value)}>
        <option value="success">{t.success}</option><option value="failed">{t.failure}</option>{!entry&&<option value="pending">{t.waiting}</option>}
       </select></label>}
       {(Object.keys(inputs) as (keyof typeof inputs)[]).map(k=>entry?.state==='pending'&&k!=='date'?null:
        <label key={k} className="grid min-w-0">{t[k]}<input dir="ltr" className={control} maxLength={100} type={k==='date'?'date':'text'}
         inputMode={k==='amount'?'decimal':'text'} value={inputs[k]} onChange={e=>setInputs({...inputs,[k]:e.target.value})}/></label>)}
      </div>
      {note}
      {entry?button(entry.state==='pending'?'confirm':'recordReturn'):button('record',!!pending||matched)}
     </div>
    </details>}
   {!matched&&allowed('reconcile')&&<>{check(t.check)}{button('reconcile',!checked||m.remaining!==0||!!pending)}</>}
  </>}
 </div>;
}

export function Batch({t,flow,run,month,revision,lines}:Pick<Props,'t'|'flow'|'run'|'month'|'revision'>&{lines:import('../../../../shared/payroll/contracts.ts').Line[]}){
 const [fields,set]=useState({bankCode:'',batch:'',bankRef:'',date:''});
 const [keys,setKeys]=useState<Record<string,string>>({});
 const [checked,check]=useState(false);
 const rows=flow.matches.filter(m=>m.state==='open'&&m.remaining>0);
 const selected=rows.filter(m=>keys[m.employeeId]?.trim());
 if(!rows.length)return null;
 return <details className="rounded-xl border border-line p-3">
  <summary className="cursor-pointer font-semibold">{t.batchTitle}</summary>
  <p>{t.batchHelp}</p>
  <div className="grid gap-2 sm:grid-cols-2">
   {(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label className="grid" key={k}>{t[k]}
    <input dir="ltr" type={k==='date'?'date':'text'} maxLength={100} className={control} value={fields[k]} onChange={e=>{check(false);set({...fields,[k]:e.target.value})}}/></label>)}
  </div>
  <div className="grid max-h-72 gap-2 overflow-auto py-3">
   {rows.map(m=><label key={m.employeeId} className="flex flex-wrap items-center justify-between gap-1">
    <bdi>{lines.find(l=>l.id===m.employeeId)?.number} · {price(m.remaining)}</bdi>
    <input dir="ltr" className={control} placeholder={t.lineKey} maxLength={100} value={keys[m.employeeId]??''}
      onChange={e=>{check(false);setKeys({...keys,[m.employeeId]:e.target.value})}}/>
   </label>)}
  </div>
  <label><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/> {t.batchCheck}</label>
  <button data-activity="save" className={control} disabled={!checked||!selected.length||Object.values(fields).some(v=>!v.trim())}
   onClick={()=>run({op:'workflow',action:'record',month,revision,version:flow.version,operationId:crypto.randomUUID(),checked,
    bank:{source:fields.bankCode,reference:fields.bankRef,batch:fields.batch,date:fields.date,state:'success',amount:0,lineKey:''},
    batchRows:selected.map(m=>({employeeId:m.employeeId,matchVersion:m.version,amount:m.remaining,lineKey:keys[m.employeeId]}))})}>
    {t.record} · {selected.length} · {price(selected.reduce((v,m)=>v+m.remaining,0))}
  </button>
 </details>;
}
