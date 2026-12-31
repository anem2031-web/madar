import {useEffect,useRef,useState} from 'react';
import {Requests} from './Requests.tsx';
import type {Balance,Consent,Request,Preview} from '../../../../shared/annual-leave/contracts.ts';
import type {Language} from '../../i18n/locale.ts';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import {RequestReference} from '../../components/feedback/RequestFailure.tsx';
import ar from '../../../../shared/i18n/ar/annual-leave.ts';
import en from '../../../../shared/i18n/en/annual-leave.ts';

type Props={employeeId?:string;language:Language;permissions:readonly string[];disabled:boolean;
  accessHandlers:AccessFailureHandlers;foregroundActions:{begin:()=>boolean;end:()=>void}};
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
type Key=keyof typeof ar;
export function AnnualPanel({employeeId,language,permissions,disabled,accessHandlers,foregroundActions}:Props){
  const t=(key:Key)=>(language==='ar'?ar:en)[key];
  const [b,setBalance]=useState<Balance>();
  const [result,show]=useState<Preview>();
  const [receipt,confirmNumber]=useState('');
  const [setting,setRule]=useState<Consent>();
  const [required,requireProof]=useState(true);
  const [days,enter]=useState(''),[effective,date]=useState(''),[consentDate,agree]=useState(''),[reference,refer]=useState('');
  const [start,first]=useState(''),[end,last]=useState('');
  const [pending,wait]=useState(false),[retry,repeat]=useState<Request>();
  const [message,notify]=useState<Key>(),[requestId,identify]=useState<string>();
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
  const canEdit=permissions.includes('employees.update')&&permissions.includes('leave.entitlement.update');
  if(employeeId?!['employees.read','leave.annual.read','leave.balance.read'].every(p=>permissions.includes(p)):!permissions.includes('leave.entitlement.configure'))return null;
  const load:Request=employeeId?{kind:'balance',employeeId}:{kind:'settings'};
  async function run(input:Request,saved=false){
    const write='operationId' in input;
    if(active.current||(write&&!foregroundActions.begin()))return;
    const ctrl=new AbortController();
    active.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),15000);
    wait(true);show(undefined);notify(saved?'saved':undefined);identify(undefined);repeat(undefined);
    let reload=false;
    try{
      const response=await trpc.leaveConfig.annual.mutate(input,{signal:ctrl.signal});
      ctrl.signal.throwIfAborted();
      if(!response.ok){notify('failed');return}
      const r=response.value;
      if(r.kind==='issue'){notify(r.issue);return}
      if(r.kind==='settings'){setRule(r.rule);requireProof(r.rule.required)}
      if(r.kind==='balance'&&input.kind==='balance'){
        const v=r.value;
        if(input.before&&b){
          if(b.revision!==v.revision){notify('stale');return}
          setBalance({...b,entries:[...b.entries,...v.entries],next:v.next});
        }else{
          setBalance(v);date(v.effective);
          const manual=input.effective&&days!==String(b?.rate?.days)&&Number(days)>(v.rate?.days??0);
          if(!manual)enter(String(v.rate?.days??''));
          agree('');refer('');
        }
      }
      if(r.kind==='preview')show(r.value);
      if(r.kind==='saved'){reload=true;setBalance(undefined);setRule(undefined)}
    }catch(error){
      if(active.current!==ctrl)return;
      const f=readRequestFailure(error,known,write?'uncertain':'failed',write);
      identify(f.requestId);
      if(known.has(f.code)){
        setBalance(undefined);setRule(undefined);
        if(f.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();else accessHandlers.onSessionInvalid();
      }else{notify(write?'uncertain':'failed');if(write)repeat(input)}
    }finally{
      clearTimeout(timer);
      if(write)foregroundActions.end();
      if(active.current===ctrl){active.current=null;wait(false);if(reload)void run(load,true)}
    }
  }
  const n=Number(days),rate=b?.rate,valid=rate&&Number.isInteger(n)&&n>=rate.minimum&&n<=4294967295;
  const proof=b&&rate&&b.rule.required&&n<rate.days;
  const row='grid min-w-0 gap-3 sm:grid-cols-2';
  function field(key:Key,value:string,change:(v:string)=>void,type='date',max?:string){
    return <label className="grid min-w-0 gap-1">{t(key)}<input className="control min-w-0 w-full" type={type}
      value={value} max={max} maxLength={type==='text'?160:undefined} onChange={e=>{notify(undefined);show(undefined);change(e.target.value)}}/></label>
  }
  return <section className="mt-4 grid min-w-0 gap-3 rounded-xl border border-line p-4 text-sm" aria-busy={pending}>
    <div className="flex flex-wrap items-center gap-3">
      <strong>{t(employeeId?'contract':'configure')}</strong>
      <button data-activity={retry?'retry':employeeId?'annualBalance':'consent'} type="button" className="control"
        disabled={disabled||pending} onClick={()=>run(retry??load)}>{t(retry?'retry':b||setting?'refresh':employeeId?'title':'configure')}</button>
    </div>
    {message&&<p role={message==='saved'?'status':'alert'} className={message==='saved'?'feedback feedback-success':'feedback feedback-error'}>{t(message)} <RequestReference language={language} requestId={requestId}/></p>}
    <fieldset disabled={disabled||pending||!!retry} className="grid min-w-0 gap-3">
    {setting&&<>
      <label><input type="checkbox" checked={required} onChange={e=>{notify(undefined);requireProof(e.target.checked)}}/> {t('required')}</label>
      <p>{t('hint')}</p>
      <button data-activity="consent" type="button" className="control" disabled={required===setting.required}
        onClick={()=>run({kind:'configure',revision:setting.revision,required,operationId:crypto.randomUUID()})}>{t('save')}</button>
    </>}
    {b&&employeeId&&<>
      <p className="font-bold">{t('available')} <bdi>{b.available??'—'}</bdi> · {t('last')} <bdi>{b.last??'—'}</bdi></p>
      {b.resume&&<p>{t('gap')} <bdi>{new Date(b.resume).toLocaleString(language,{timeZone:'Asia/Riyadh'})}</bdi></p>}
      {b.issue&&<p role="status">{t(b.issue)}</p>}
      {b.pending&&<p>{t('pending')}</p>}
      <details><summary data-activity="details">{t('details')}</summary>
        <p>{t('initial')} <bdi>{b.opening??'—'}</bdi> · {t('reserved')} {b.reserved}</p>
        {b.prior.map((r,i)=><p key={i}><bdi className="break-all">{r.reference}</bdi> · <bdi>{r.start} – {r.end}</bdi> · {r.days} · {t(r.included?'included':'deducted')}</p>)}
        {b.entries.map((e,i)=><p className="break-all" key={i}><bdi>{e.effective}</bdi> · <bdi>{e.from} – {e.through}</bdi> · {e.amount} · {e.kind==='opening'?t('initial'):e.kind==='used'?t('used'):e.kind==='advance'?t('advance'):t('monthly')} · <bdi>{e.year==='opening'?t('initial'):e.year}</bdi></p>)}
        {b.next&&<button data-activity="more" type="button" className="control" onClick={()=>run({kind:'balance',employeeId,before:b.next!})}>{t('more')}</button>}
        {!!b.history.length&&<h4>{t('history')}</h4>}
        {b.history.map((h,i)=><p key={i}><bdi>{h.effective} · {h.previous} → {h.days}</bdi></p>)}
      </details>
      <p className="field-hint">{t('dateHint')}</p>
      {canEdit&&<div className={row}>
        {field('effective',effective,v=>{date(v);if(/^\d{4}-\d\d-\d\d$/.test(v)&&Number(v.slice(0,4))>=1950)void run({kind:'balance',employeeId,effective:v})})}
        {rate&&<label className="grid gap-1">{t('annual')}<input className="control w-full" type="number" min={rate.minimum} step="1" value={days}
          onChange={e=>{notify(undefined);enter(e.target.value);agree('');refer('')}} aria-invalid={!valid}/>
          {!valid?<span role="alert">{t('minimum')} {rate.minimum}</span>:<span>{t('monthly')} {rate.days===n?rate.monthly:(n/12).toFixed(2)}</span>}</label>}
        {proof&&<><p>{t('consent')}</p>{field('consentDate',consentDate,agree,'date',b.today)}{field('reference',reference,refer,'text')}</>}
        {rate&&<button data-activity="agreement" type="button" className="control" disabled={!valid||effective!==b.effective||!!b.resume||n===rate.days||!!(proof&&(!consentDate||!reference.trim()||consentDate>b.today))}
          onClick={()=>run({kind:'agreement',employeeId,effective,days:n,revision:b.revision,operationId:crypto.randomUUID(),...(proof?{consentDate,reference}:{})})}>{t('save')}</button>}
      </div>}
      {!canEdit&&rate&&<p>{t('annual')} {rate.days} · {t('monthly')} {rate.monthly}</p>}
      <div className={row}>{field('start',start,first)}{field('end',end,last)}</div>
      {start&&end&&start>end&&<p role="alert">{t('dates')}</p>}
      <button data-activity="annualPreview" type="button" className="control" disabled={!start||!end||start>end||b.available===null}
        onClick={()=>run({kind:'preview',employeeId,start,end,revision:b.revision})}>{t('estimate')}</button>
      {result&&<div role="status" className="grid gap-2">
        {(['days','back','extension','expected','possible','shortfall'] as const).map(k=><p key={k}>{t(k)} <bdi>{result[k]}</bdi></p>)}
        <details><summary data-activity="details">{t('detail')}</summary>
          {result.detail.map(r=><p key={r.day}><bdi>{r.day}</bdi> · {t(r.effect==='rest'?'off':r.effect)}</p>)}
        </details>
      </div>}
      <p className="field-hint">{t('notice')}</p>
      {receipt&&<p role="status" className="feedback feedback-success">{t('saved')} · <bdi>{receipt}</bdi></p>}
      {permissions.includes('leave.requests.read')&&<Requests key={[employeeId,start,end,b.revision].join('/')}
        {...{employeeId,start,end,language,permissions,accessHandlers,foregroundActions}} today={b.today}
        onSaved={number=>{confirmNumber(number);setBalance(undefined);void run(load)}}/>}
    </>}
    </fieldset>
  </section>
}
