import {Batch,Review} from './Review.tsx';
import type {Flow} from '../../../../shared/payroll/contracts.ts';
import { useEffect, useRef, useState } from 'react';
import { trpc } from '../../lib/trpc.ts';
import { readRequestFailure } from '../../lib/request-failure.ts';
import type { AccessFailureHandlers } from '../auth/access-failures.ts';
import type { Language } from '../../i18n/locale.ts';
import type { Command, Draft, Entry, Inputs, Line, Reply } from '../../../../shared/payroll/contracts.ts';
import ar from '../../../../shared/i18n/ar/payroll.ts';
import en from '../../../../shared/i18n/en/payroll.ts';

type Props={language:Language;permissions:readonly string[];verifying:boolean;accessHandlers:AccessFailureHandlers;
  foregroundActions:{begin:()=>boolean;end:()=>void}};
type Text=typeof ar;
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
const box='grid min-w-0 gap-3 rounded-xl border border-line bg-white p-4';
const grid='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3';
const primary='control bg-teal-800 text-white font-bold px-5 disabled:opacity-50';
const price=(n:number)=>(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
function Metric({label,value}:{label:string;value:string|number}){
  return <div className="grid min-w-0 gap-1 rounded-lg bg-slate-50 px-3 py-2">
    <span className="text-xs text-slate-600">{label}</span><bdi className="break-words font-semibold tabular-nums">{value}</bdi>
  </div>;
}
function Breakdown({line:l,t,input,update}:{line:Line;t:Text;input:Entry;update?:(e:Entry)=>void}){
  const s=l.source;
  return <div className="grid gap-3 border-t border-line pt-3">
    {s&&<>
      <p>{t.source} <bdi>{s.effectiveMonth} · #{s.revision}</bdi> · {t.days} {s.serviceDays} <bdi>{s.from} → {s.through}</bdi></p>
      <div className={grid}>
        {(['basic','housing','transport'] as const).map(k=><Metric key={k} label={t[k]} value={s.wage[k]}/>)}
        {s.wage.extras.map(x=><Metric key={x.name} label={x.name} value={x.amount}/>)}
        <Metric label={t.gross} value={price(s.monthlyHalalas)}/>
        <Metric label={t.overtime} value={price(l.overtime)}/>
      </div>
    </>}
    {!!l.events.length&&<div><p>{t.events}</p>{l.events.map(e=><p key={e.number}>{t[e.kind]} <bdi>{e.number} · {e.start} → {e.end}</bdi></p>)}</div>}
    {l.adjustments.map(a=><p key={a.id}>{t[a.kind]} <bdi>{a.number} · {price(a.amount)}</bdi></p>)}
    <div className={grid}>
      {(['insurance','bonus','loan','minutes','actualHourly','basicHourly','advance','reference'] as const).map(k=>
        <label key={k} className="grid min-w-0 gap-1">{k==='insurance'?t.insuranceLabel:t[k]}
          <input className="control w-full min-w-0" value={input[k]} dir={k==='reference'?'auto':'ltr'} readOnly={!update}
            inputMode={k==='reference'?'text':k==='minutes'?'numeric':'decimal'} maxLength={k==='reference'?160:12}
            onChange={e=>update?.({...input,[k]:e.target.value,confirmed:false})}/>
        </label>)}
    </div>
    <label><input type="checkbox" disabled={!update} checked={input.confirmed}
      onChange={e=>update?.({...input,confirmed:e.target.checked})}/> {t.confirmed}</label>
  </div>;
}

export function PayrollScreen({language,permissions,verifying,accessHandlers,foregroundActions}:Props){
  const t:Text=language==='ar'?ar:en;
  const [flow,setFlow]=useState<Flow>();
  const prepare=permissions.includes('payroll.prepare')&&(!flow||['draft','returned','withdrawn'].includes(flow.state)),configure=permissions.includes('payroll.configure');
  const [catalog,setCatalog]=useState<Extract<Reply,{op:'list'}>>();
  const [draft,setDraft]=useState<Draft>(),[inputs,setInputs]=useState<Inputs>({});
  const [day,setDay]=useState(''),[month,setMonth]=useState('');
  const [mode,setMode]=useState<'open'|'preview'|'dirty'>('open');
  const [notice,setNotice]=useState<keyof Text>(),[pending,setPending]=useState<Command>();
  const [busy,setBusy]=useState(false),[search,setSearch]=useState(''),[only,setOnly]=useState(false),[page,setPage]=useState(0);
  const active=useRef<AbortController|null>(null);
  const disabled=busy||verifying;
  const reset=()=>{setPage(0);setSearch('');setOnly(false)};
  async function run(command:Command){
    const write='operationId' in command;
    if(active.current||(write&&!foregroundActions.begin()))return;
    const ctrl=new AbortController();
    active.current=ctrl;setBusy(true);setNotice(undefined);setPending(undefined);
    const timer=setTimeout(()=>ctrl.abort(),45000);
    let reload=false;
    try{
      const res=await trpc.leaveConfig.payroll.mutate(command,{signal:ctrl.signal});
      if(active.current!==ctrl)return;
      if(!res.ok){setNotice('invalid');return}
      const data=res.value;
      if(data.op==='error'){setNotice(data.code);return}
      if(data.op==='review'){setFlow(data.flow);return}
      if(data.op==='document'){
        const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.pdf),x=>x.charCodeAt(0))],{type:'application/pdf'}));
        if(command.op==='workflow'&&command.action==='print'){
          const frame=document.createElement('iframe');
          frame.hidden=true;frame.src=url;
          frame.onload=()=>frame.contentWindow?.print();
          document.body.append(frame);setTimeout(()=>frame.remove(),120000);
        }else{
          const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener';
          if(command.op==='workflow'&&command.action==='download')link.download=data.number+'.pdf';
          link.click();
        }
        setTimeout(()=>URL.revokeObjectURL(url),120000);return;
      }
      if(data.op==='list'){
        setFlow(undefined);
        setCatalog(data);setDay(data.policy?.day.toString()??'');setDraft(undefined);setInputs({});reset();
      }else if(data.op==='saved'){
        setDraft(undefined);setCatalog(undefined);setInputs({});reload=true;
      }else{
        setFlow(data.flow);setDraft(data.draft);setMode(data.op);setMonth(data.draft.month);reset();
        setInputs(Object.fromEntries(data.draft.lines.map(l=>[l.id,l.input])));
      }
    }catch(e){
      if(active.current!==ctrl)return;
      const failure=readRequestFailure(e,known,'failed',write);
      if(known.has(failure.code)){
        setCatalog(undefined);setDraft(undefined);setInputs({});
        if(failure.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();else accessHandlers.onSessionInvalid();
      }else {setNotice('unavailable');setPending(command)}
    }finally{
      clearTimeout(timer);
      if(write)foregroundActions.end();
      if(active.current===ctrl){active.current=null;setBusy(false)}
    }
    if(reload){await run(command.op==='workflow'?{op:'open',month:command.month}:{op:'list'});setNotice(old=>old??'saved')}
  }
  useEffect(()=>{void run({op:'list'});return ()=>{active.current?.abort();active.current=null}},[]);
  const filtered=draft?.lines.filter(l=>(!only||l.problems.length)&&
    [l.name,l.nameEn,l.number].some(s=>s?.toLowerCase().includes(search.trim().toLowerCase())))??[];
  const preview=()=>run({op:'preview',month,revision:draft?.revision??0,inputs});
  const current=catalog?.runs.find(r=>r.month===month);
  return <section className="grid min-w-0 gap-4 break-words" aria-busy={busy}>
    <header><h1 className="text-xl font-bold">{t.title}</h1><p>{t.intro}</p></header>
    {busy&&<p role="status">{t.working}</p>}
    {notice&&<p role="alert" className={notice==='saved'?'text-teal-800':'text-red-800'}>{t[notice]} {pending&&
      <button data-activity="retry" className="control" disabled={disabled} onClick={()=>run(pending)}>{t.retry}</button>}</p>}
    <fieldset className="grid min-w-0 gap-4" disabled={disabled}>
      {!draft&&catalog&&<>
        {configure&&<details className={box} open={!catalog.policy}>
          <summary data-activity="edit" className="cursor-pointer font-semibold">{t.configure}</summary>
          <p className="my-2">{t.policy}</p>
          <div className="flex flex-wrap items-end gap-2"><label className="grid gap-1">{t.day}
            <input className="control" type="number" min="1" max="31" value={day} onChange={e=>setDay(e.target.value)}/></label>
            <button data-activity="save" className="control" disabled={!Number.isInteger(+day)||+day<1||+day>31||+day===catalog.policy?.day}
              onClick={()=>run({op:'configure',day:+day,revision:catalog.policy?.revision??0,operationId:crypto.randomUUID()})}>{t.savePolicy}</button>
          </div>
        </details>}
        {!catalog.policy&&<p>{t.policyMissing}</p>}
        {prepare&&catalog.policy&&<div className={box}><div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 gap-1">{t.month}<input className="control w-full min-w-0" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
          <button data-activity={current?'details':'preview'} className={primary} disabled={!month}
            onClick={()=>current?run({op:'open',month}):preview()}>{current?t.open:t.new}</button>
        </div></div>}
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{t.list}</h2>
          <button data-activity="refresh" className="control" onClick={()=>run({op:'list'})}>{t.refresh}</button></div>
        {!catalog.runs.length&&<p>{t.none}</p>}
        {catalog.runs.map(r=><article className={box} key={r.id}>
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.month} · {t.revision} {r.revision}</strong>
            <button data-activity="details" className="control" onClick={()=>run({op:'open',month:r.month})}>{t.open}</button></div>
          <div className={grid}><Metric label={t.count} value={r.count}/><Metric label={t.issues} value={r.issues}/><Metric label={t.total} value={price(r.transfer)}/></div>
        </article>)}
      </>}
      {draft&&<>
        <div className={box}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{draft.month} · {draft.revision?t.revision+' '+draft.revision:t.newDraft}</strong>
            <button data-activity="back" className="control" onClick={()=>{if(mode==='open'||window.confirm(t.discard))void run({op:'list'})}}>{t.back}</button>
          </div>
          <p>{t.due} <bdi>{draft.due}</bdi> · {t.payOn} <bdi>{draft.payOn}</bdi> · {t.money}</p>
          {(!flow||['draft','returned','withdrawn'].includes(flow.state))&&<p role="status" className="font-semibold text-teal-800">{mode==='dirty'?t.dirty:mode==='preview'?t.newDraft:t.readOnly}</p>}
          {mode!=='dirty'&&<div className={grid}><Metric label={t.count} value={draft.lines.length}/><Metric label={t.issues} value={draft.issues}/><Metric label={t.total} value={price(draft.transfer)}/></div>}
          {flow&&mode==='open'&&<Review key={flow.state+flow.version} {...{flow,t,month,revision:draft.revision,language,permissions,run}}/>}
          {flow?.state==='matching'&&permissions.includes('payroll.prove')&&<Batch {...{t,flow,run,month,revision:draft.revision,lines:draft.lines}}/>}
          {prepare&&<div className="flex flex-wrap gap-2">
            <button data-activity="preview" className="control" onClick={preview}>{t.preview}</button>
            <button data-activity="saveDraft" className={primary} disabled={mode!=='preview'}
              onClick={()=>run({op:'save',month,revision:draft.revision,inputs,digest:draft.digest,operationId:crypto.randomUUID()})}>{t.save}</button>
          </div>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input aria-label={t.filter} placeholder={t.filter} className="control min-w-0" type="search" data-activity="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/>
          <label><input type="checkbox" data-activity="filter" checked={only} onChange={e=>{setOnly(e.target.checked);setPage(0)}}/> {t.only}</label>
        </div>
        {!filtered.length&&<p>{t.noRows}</p>}
        {filtered.slice(page*25,page*25+25).map(l=><article key={l.id} className={box}>
          <h3 className="font-bold"><bdi>{l.number}</bdi> · {language==='en'&&l.nameEn||l.name}</h3>
          {mode!=='dirty'&&<>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
              <Metric label={t.servicePay} value={l.source?price(l.service):'—'}/>
              <Metric label={t.additions} value={price(l.additions)}/><Metric label={t.deductions} value={price(l.deductions)}/>
              <Metric label={t.net} value={l.problems.length?t.pending:price(l.net)}/><Metric label={flow?.state==='matching'||flow?.state==='closed'?t.remaining:t.transfer} value={l.problems.length?'—':price(flow?.matches.find(m=>m.employeeId===l.id)?.remaining??l.transfer)}/>
            </div>
            {l.problems.length>0&&<ul className="text-sm text-amber-900">{l.problems.map(p=><li key={p}>{t[p]}</li>)}</ul>}
          </>}
          {flow&&mode==='open'&&flow.matches.filter(m=>m.employeeId===l.id).map(match=>
            <Review key={match.employeeId+match.version} {...{match,flow,t,month,revision:draft.revision,language,permissions,run}}/>)}
          <details><summary className="cursor-pointer py-2 text-teal-800" data-activity="details">{t.details}</summary>
            <Breakdown t={t} line={l} input={inputs[l.id]} update={prepare?entry=>{
              setInputs(old=>({...old,[l.id]:entry}));setMode('dirty');setPending(undefined);setNotice(undefined);
            }:undefined}/>
          </details>
        </article>)}
        {filtered.length>25&&<div className="flex gap-3">
          <button data-activity="previous" className="control" disabled={!page} onClick={()=>setPage(page-1)}>{t.prev}</button>
          <button data-activity="next" className="control" disabled={(page+1)*25>=filtered.length} onClick={()=>setPage(page+1)}>{t.next}</button>
        </div>}
      </>}
    </fieldset>
  </section>;
}
