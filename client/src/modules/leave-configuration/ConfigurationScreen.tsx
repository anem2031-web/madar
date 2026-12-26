import {useEffect,useRef,useState} from 'react';
import type {Command,ConfigView,Preview,Problem,Query,Result,Section} from '../../../../shared/leave-configuration/contracts.ts';
import type {Language} from '../../i18n/locale.ts';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import {RequestReference} from '../../components/feedback/RequestFailure.tsx';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import {configLabels} from './locale.ts';
import {AnnualPanel} from '../annual-leave/AnnualPanel.tsx';
import {AnnualEditor} from './AnnualEditor.tsx';
import {RoutingEditor} from './RoutingEditor.tsx';
import {HolidayEditor,LinkEditor} from './EmployeeEditors.tsx';
import {Review} from './Review.tsx';
import './configuration.css';

type Props={
  section:Section; userId?:string; username:string; language:Language; permissions:readonly string[];
  accessHandlers:AccessFailureHandlers; verifying:boolean; close?:()=>void;
  foregroundActions:{begin:()=>boolean;end:()=>void};
};
type Failure={key:Problem|'concurrentSave'|'uncertain'|'wrong'|'throttle'|'denied';requestId?:string};
type Attempt={review:Preview;operationId:string; revision:number};
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF','AUTH_RATE_LIMITED','USERS_REAUTH_FAILED']);

export function ConfigurationScreen(props:Props){
  const {language:lang,permissions,section,userId,close,username,foregroundActions,accessHandlers}=props;
  const l=configLabels[lang];
  const [view,show]=useState<ConfigView|null>(null);
  const [employeeId,choose]=useState<string>();
  const [pending,setPending]=useState(true);
  const [error,setError]=useState<Failure|null>(null);
  const [saved,setSaved]=useState(false);
  const [attempt,setAttempt]=useState<Attempt|null>(null);
  const [generation,reset]=useState(0);
  const active=useRef<AbortController|null>(null);
  const message=useRef<HTMLDivElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const busy=pending||props.verifying;
  useEffect(()=>{if(error||saved)message.current?.focus();},[error,saved]);
  async function run<T>(op:'load'|'find'|'more'|'preview'|'save',
    request:(signal:AbortSignal)=>Promise<Result<T>>,accept:(value:T)=>void){
    const writing=op==='save';
    if(active.current || (writing&&!foregroundActions.begin()))return;
    const ctrl=new AbortController();
    active.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),15000);
    setError(null); setPending(true);
    if(op!=='load')setSaved(false);
    let reload=false;
    try{
      const r=await request(ctrl.signal);
      ctrl.signal.throwIfAborted();
      if(!r.ok){setError({key:writing&&r.problem==='busy'?'concurrentSave':r.problem}); return;}
      accept(r.value);
      reload=writing;
    }catch(failure){
      if(active.current!==ctrl)return;
      const {code,requestId}=readRequestFailure(failure,known,writing?'uncertain':'busy',writing);
      const denied=code==='AUTH_REQUIRED'||code==='AUTH_FORBIDDEN'||code==='AUTH_CSRF';
      setError({key:denied?'denied':code==='USERS_REAUTH_FAILED'?'wrong':code==='AUTH_RATE_LIMITED'?'throttle':writing?'uncertain':'busy',requestId});
      if(denied){
        show(null);setAttempt(null);
        if(code!=='AUTH_FORBIDDEN')accessHandlers.onSessionInvalid();
        else if(op==='load'&&section!=='link')accessHandlers.onReadForbidden(requestId);
        else accessHandlers.onActionForbidden();
      }
    }finally{
      clearTimeout(timer);
      if(active.current===ctrl){
        active.current=null;
        setPending(false);
        if(reload)load();
      }
      if(writing)foregroundActions.end();
    }
  }
  function load(filter:Pick<Query,'search'|'employeeId'|'before'>={}){
    const op=filter.before?'more':filter.search!==undefined||filter.employeeId?'find':'load';
    void run(op, signal=>trpc.leaveConfig.read.mutate({section,userId,...filter},{signal}),data=>{
      if(view&&op!=='load'&&view.revision!==data.revision){setError({key:'stale'});return;}
      if(view&&op==='more')show({...view,history:[...view.history,...data.history],more:data.more});
      else if(view&&op==='find'){
        choose(filter.employeeId);
        show({...view,people:data.people,exceptions:data.exceptions});
      }else{
        choose(undefined);show(data);setAttempt(null);reset(n=>n+1);
      }
    });
  }
  useEffect(()=>{
    if(section==='link')heading.current?.focus();
    load();
    return ()=>{active.current?.abort();active.current=null;};
  },[section,userId]);
  function preview(command:Command){
    if(!view||busy)return;
    const revision=view.revision;
    void run('preview',signal=>trpc.leaveConfig.preview.mutate({command,revision},{signal}),
      review=>setAttempt({review,revision,operationId:crypto.randomUUID()}));
  }
  function confirm(currentPassword?:string){
    if(!attempt||busy)return;
    const {operationId,revision,review:{token,command}}=attempt;
    void run('save',signal=>trpc.leaveConfig.save.mutate({command,revision,token,operationId,currentPassword},{signal}),()=>{
      setSaved(true); setAttempt(null); show(null);
    });
  }
  const editor=view&&{v:view,l,lang,permissions,preview,find:load};
  return <section className="leave-config" aria-busy={pending}>
    <header className="config-actions">
      <h2 ref={heading} tabIndex={-1} className="card-title flex-1">{l[section]}</h2>
      {(!attempt||error?.key==='stale')&&<button data-activity="refresh" type="button" className="control" disabled={busy} onClick={()=>{setSaved(false);load();}}>{l.refresh}</button>}
      {close && <button data-activity="close" type="button" className="control" disabled={busy} onClick={close}>{l.close}</button>}
    </header>
    <div ref={message} tabIndex={-1}>
      {saved&&<p role="status" className="feedback feedback-success">{l.saved}</p>}
      {error&&<div role="alert" className="feedback feedback-error">{l[error.key]}<RequestReference requestId={error.requestId} language={lang}/></div>}
    </div>
    {pending&&<p role="status">{l.loading}</p>}
    {!attempt&&view&&(section==='routing'||(section==='annual'&&!permissions.includes('leave.routing.manage')))&&
      <AnnualPanel key={permissions.join()} {...{language:lang,permissions,accessHandlers,foregroundActions}} disabled={busy}/>}
    {view&&editor&&<>
      {section!=='link'&&<p className="field-hint">{l.today} · <bdi>{view.today??'—'}</bdi> · {l.dateHint}</p>}
      <fieldset className="min-w-0" disabled={busy} key={generation}>
        <div hidden={!!attempt}>
          {section==='link'?<LinkEditor {...editor}/>:section==='annual'?<AnnualEditor {...editor}/>:
            section==='routing'?<RoutingEditor {...editor}/>:<HolidayEditor {...editor} employeeId={employeeId}/>}
        </div>
        {attempt&&<Review {...editor} review={attempt.review} confirm={confirm} username={username}
          uncertain={error?.key==='uncertain'} back={()=>{setAttempt(null);setError(null);heading.current?.focus();}}/>}
      </fieldset>
      {!attempt&&<details className="config-card">
        <summary>{l.history}</summary>
        {!view.history.length&&<p>{l.empty}</p>}
        {view.history.map(h=><article key={h.revision}>
          <h4>{l[h.group??h.kind]} · {l.revision} {h.revision} · <bdi>{h.by}</bdi></h4>
          <time dateTime={h.at}>{new Date(h.at).toLocaleString(lang,{timeZone:'Asia/Riyadh'})}</time>
          {(h.before||h.after)&&<p>{l.before} · {h.before??'—'} · {l.after} · {h.after??'—'}</p>}
          {h.reason&&<p>{h.reason}</p>}
        </article>)}
        {view.more&&<button data-activity="more" className="control" disabled={busy} onClick={()=>load({before:view.history.at(-1)?.revision})}>{l.more}</button>}
      </details>}
    </>}
  </section>;
}
