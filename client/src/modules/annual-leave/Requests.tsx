import {Operations} from './Operations.tsx';
import {approverLabel} from './labels.ts';
import {Attachments} from './Attachments.tsx';
import type {FileInfo} from '../../../../shared/annual-leave/files.ts';
import {useEffect,useRef,useState} from 'react';
import {rights,type Input,type Operation,type Review,type Row} from '../../../../shared/annual-leave/workflow.ts';
import type {Language} from '../../i18n/locale.ts';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import {RequestReference} from '../../components/feedback/RequestFailure.tsx';
import ar from '../../../../shared/i18n/ar/annual-leave.ts';
import en from '../../../../shared/i18n/en/annual-leave.ts';

type Props={focusId?:string;employeeId:string;language:Language;permissions:readonly string[];start:string;end:string;today:string;
  accessHandlers:AccessFailureHandlers;foregroundActions:{begin:()=>boolean;end:()=>void};onSaved:(n:string)=>void};
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
export function Requests({focusId,employeeId,language,permissions,start,end,today,accessHandlers,foregroundActions,onSaved}:Props){
  const t=language==='ar'?ar:en;
  const [rows,setRows]=useState<Row[]>(),[edit,setEdit]=useState<{action:Operation;row?:Row}>();
  const [note,setNote]=useState(''),[review,setReview]=useState<Review>(),[error,setError]=useState<keyof typeof ar>();
  const [reference,setReference]=useState<string>(),[retry,setRetry]=useState<Input>(),[busy,setBusy]=useState(false);
  const [files,setFiles]=useState<FileInfo[]>([]),[fileBusy,setFileBusy]=useState(false);
  const fileProps={employeeId,language,permissions,accessHandlers,lock:setFileBusy};
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
  useEffect(()=>{if(focusId)void run({kind:'list',employeeId})},[focusId,employeeId]);
  function choose(action?:Operation,row?:Row){
    setFiles([]);setEdit(action?{action,row}:undefined);setReview(undefined);setNote('');setError(undefined);
  }
  async function run(c:Input){
    const write=c.kind==='commit';
    if(active.current||(write&&!foregroundActions.begin()))return;
    const ctrl=new AbortController();active.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),20000);
    setBusy(true);setError(undefined);setRetry(undefined);setReference(undefined);
    try{
      const response=await trpc.leaveConfig.workflow.mutate(c,{signal:ctrl.signal});
      ctrl.signal.throwIfAborted();
      if(!response.ok){setError('failed');return}
      const r=response.value;
      if(r.kind==='error'){setError(r.issue);setReview(undefined);return}
      if(r.kind==='saved'){choose();setRows(undefined);onSaved(r.number)}
      if(r.kind==='review')setReview(r.review);
      if(r.kind==='list')setRows(r.rows);
    }catch(e){
      if(active.current!==ctrl)return;
      const f=readRequestFailure(e,known,write?'uncertain':'failed',write);
      setReference(f.requestId);
      if(known.has(f.code)){
        setRows(undefined);choose();
        if(f.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();else accessHandlers.onSessionInvalid();
      }else{setError(write?'uncertain':'failed');if(write)setRetry(c)}
    }finally{
      clearTimeout(timer);if(write)foregroundActions.end();
      if(active.current===ctrl){active.current=null;setBusy(false)}
    }
  }
  const action=edit?.action,row=edit?.row;
  const required=action&&['return','reject','withdraw','resubmit'].includes(action);
  const p=review?.preview;
  const cmd=action?{action,employeeId,note,...(row?{id:row.id}:{start,end,...(files.length?{fileIds:files.map(f=>f.id)}:{})})}:undefined;
  const canSubmit=!focusId&&permissions.includes(rights.submit);
  const datesOK=start&&end&&start<=end;
  return <section className="grid min-w-0 gap-3 border-t border-line pt-4" aria-busy={busy}>
    <h4 className="font-bold">{t.requests}</h4>
    {error&&<div className="feedback feedback-error" role="alert">{t[error]} <RequestReference language={language} requestId={reference}/></div>}
    {retry&&<button data-activity="retry" type="button" className="control" onClick={()=>run(retry)}>{t.retry}</button>}
    <fieldset disabled={busy||fileBusy||!!retry} className="grid min-w-0 gap-3">
      {action&&cmd?<div className="grid min-w-0 gap-3 rounded-xl border border-line p-3">
        <strong>{t[action]} <bdi>{row?.number}</bdi></strong>
        <bdi>{row?.start??start} – {row?.end??end}</bdi>
        {row?.note&&<p className="break-words">{row.note}</p>}
        {action==='submit'&&!review&&<Attachments {...fileProps} files={files} append update={setFiles}/>}
        {files.length>0&&review&&<p>{t.fileAdd} · {files.length}</p>}
        {!review?<label className="grid gap-1">{required?t.reason:t.optional}
          <input className="control w-full" maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label>:
          <div className="grid gap-2" role="status">
            <strong>{language==='ar'?review.name:review.nameEn}</strong>
            {review.route&&<p>{t.route} · {approverLabel(language,review.routeCode,review.route)}</p>}
            {note&&<p className="break-words">{note}</p>}
            {p?<>{(['days','back','extension','expected','possible','shortfall'] as const).map(k=>
              <p key={k}>{t[k]} · <bdi>{p[k]}</bdi></p>)}
              {action!=='approve'&&<p>{t.holdHint}</p>}<p>{t.shortHint}</p></>:<p>{action==='return'?t.retain:t.release}</p>}
          </div>}
        <div className="flex flex-wrap gap-2">
          {review?<button data-activity={action==='submit'?'annual_submit':action==='approve'?'annual_approve':action==='reject'?'annual_reject':action==='return'?'annual_return':action==='withdraw'?'annual_withdraw':'annual_resubmit'} type="button" className="control font-bold"
            onClick={()=>run({...cmd,kind:'commit',operationId:crypto.randomUUID(),token:review.token})}>{t.confirm} · {t[action]}</button>:
            <button data-activity="preview" type="button" className="control" disabled={!!required&&!note.trim()}
              onClick={()=>run({...cmd,kind:'review'})}>{t.review}</button>}
          <button data-activity="back" type="button" className="control" onClick={()=>review?setReview(undefined):choose()}>{t.cancel}</button>
        </div>
      </div>:<>
        <div className="flex flex-wrap gap-2">
          {canSubmit&&<button data-activity="annual_submit" type="button" className="control font-bold"
            disabled={!datesOK||(start<today&&!permissions.includes(rights.retroactive))} onClick={()=>choose('submit')}>{t.newRequest}</button>}
          <button data-activity="annual_requests" type="button" className="control"
            onClick={()=>run({kind:'list',employeeId})}>{rows?t.refresh:t.requests}</button>
        </div>
        {canSubmit&&!datesOK&&<p>{t.newDates}</p>}
        {canSubmit&&datesOK&&start<today&&!permissions.includes(rights.retroactive)&&<p>{t.blocked}</p>}
        {rows?.length===0&&<p>{t.emptyRequests}</p>}
        {rows?.filter(r=>!focusId||focusId===r.id).map(r=><article key={r.id} className="grid min-w-0 gap-2 rounded-xl border border-line p-3">
          <strong><bdi>{r.number}</bdi> · {t[r.state==='pending'?'waiting':r.state]}</strong>
          <p><bdi>{r.start} – {r.end}</bdi> · {t.days} {r.days}</p>
          {(r.state==='pending'||r.state==='returned')&&<p>{t.reserved} {r.held}</p>}
          {r.state==='approved'&&<p>{t.used} <bdi>{r.used}</bdi></p>}
          {r.state==='approved'&&<Operations annual={r} disabled={busy||fileBusy} {...{employeeId,language,permissions,accessHandlers,foregroundActions}}/>}
          {r.note&&<p className="break-words">{r.note}</p>}
          <Attachments {...fileProps} requestId={r.id} files={r.files??[]} append={!!r.canAppend}
            update={items=>setRows(old=>old?.map(item=>item.id===r.id?{...item,files:items}:item))}/>
          {r.deadline&&<p>{t.deadline} <bdi>{r.deadline}</bdi></p>}
          {r.settlement&&<details><summary data-activity="details">{t.settlementLabel} · <bdi>{r.settlement.number}</bdi></summary>
            <p>{t.shortfall} {r.settlement.days} · {r.settlement.state==='closed'?t.closed:r.settlement.state==='resolved'?t.resolved:t.pendingReview}</p>
          </details>}
          <div className="flex flex-wrap gap-2">{r.actions.map(a=><button data-activity={a==='approve'?'annual_approve':a==='reject'?'annual_reject':a==='return'?'annual_return':a==='withdraw'?'annual_withdraw':'annual_resubmit'}
            key={a} className="control" type="button" onClick={()=>choose(a,r)}>{t[a]}</button>)}</div>
        </article>)}
      </>}
    </fieldset>
  </section>;
}
