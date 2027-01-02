import {useEffect,useRef,useState} from 'react';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import type {Language} from '../../i18n/locale.ts';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import {Attachments} from './Attachments.tsx';
import {approverLabel} from './labels.ts';
import {rights,type Row} from '../../../../shared/annual-leave/workflow.ts';
import {permits,types,isAbsence,gross,showMoney,money,type Command,type Data,type CaseRow,type WageRow,type Setup,type Write,
  type Kind,type Category,type MoneyItem,type Treatment,type Mode,type Decision,type Read} from '../../../../shared/annual-leave/operations.ts';
import ar from '../../../../shared/i18n/ar/operations.ts';
import en from '../../../../shared/i18n/en/operations.ts';
import aar from '../../../../shared/i18n/ar/annual-leave.ts';
import aen from '../../../../shared/i18n/en/annual-leave.ts';
type Props={openDue?:boolean;alerts?:number;employeeId?:string;language:Language;permissions:readonly string[];disabled:boolean;
  accessHandlers:AccessFailureHandlers;foregroundActions:{begin:()=>boolean;end:()=>void};annual?:Row};
type WithoutId<T>=T extends unknown?Omit<T,'operationId'>:never;
type FormProps={t:typeof ar;save:(w:WithoutId<Write>)=>void};
const grid='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3';
const card='grid min-w-0 gap-3 rounded-xl border border-line p-3 break-words';
const buttons='flex flex-wrap items-center gap-2';
const control='control min-w-0 w-full';
function Field({label,value,change,type='text'}:{label:string;value:string;change:(s:string)=>void;type?:string}){
  return <label className="grid min-w-0 gap-1">{label}<input type={type} className={control} maxLength={500}
    value={value} onChange={e=>change(e.target.value)}/></label>;
}
function Select({label,value,change,values}:{label:string;value:string;change:(s:string)=>void;values:string[][]}){
  return <label className="grid min-w-0 gap-1">{label}<select className={control} value={value}
    onChange={e=>change(e.target.value)}>{values.map(([key,text])=><option key={key} value={key}>{text}</option>)}</select></label>;
}
function Wages({t,save,rows,employeeId,manage}:FormProps&{rows:WageRow[];employeeId:string;manage:boolean}){
  const [month,setMonth]=useState('');
  const [w,set]=useState({basic:rows[0]?.basic??'',housing:rows[0]?.housing??'0',transport:rows[0]?.transport??'0',extras:rows[0]?.extras??[]});
  const n=gross(w);
  return <div className={card}>
    {manage&&<>
      <p>{t.wageHint}</p><div className={grid}>
      <Field label={t.month} value={month} type="month" change={setMonth}/>
      {(['basic','housing','transport'] as const).map(k=><Field key={k} label={t[k]} value={w[k]} change={v=>set({...w,[k]:v})}/>)}</div>
      {w.extras.map((x,i)=><div key={i} className={grid}>
        {(['name','amount'] as const).map(k=><Field key={k} label={t[k]} value={x[k]}
          change={v=>set({...w,extras:w.extras.map((a,j)=>i===j?{...a,[k]:v}:a)})}/>)}
        <button data-activity="remove" type="button" className="control self-end" onClick={()=>set({...w,extras:w.extras.filter((_,j)=>j!==i)})}>{t.remove}</button>
      </div>)}
      <div className={buttons}><button data-activity="add" type="button" disabled={w.extras.length>=30} className="control"
        onClick={()=>set({...w,extras:[...w.extras,{name:'',amount:''}]})}>+ {t.extra}</button>
        {Number.isFinite(n)&&<strong>{t.gross} {showMoney(n)} · {t.daily} {showMoney(Math.round(n/30))}</strong>}
        <button data-activity="save" className="control" type="button" onClick={()=>save({op:'salary',employeeId,wage:w,month,revision:rows[0]?.revision??0})}>{t.save}</button>
      </div>
    </>}
    <strong>{t.history}</strong>
    {!rows.length&&t.empty}
    {rows.map(r=><details key={r.revision}><summary data-activity="details"><bdi>{r.month}</bdi> · {t.gross} {r.gross} · {t.daily} {r.daily}</summary>
      <p>{t.basic} {r.basic} · {t.housing} {r.housing} · {t.transport} {r.transport}</p>
      {r.extras.map(x=><p key={x.name}>{x.name} {x.amount}</p>)}</details>)}
  </div>;
}
function SetupForm({t,save,setup,kind}:FormProps&{setup:Setup;kind:Kind}){
  const s=setup.settings.find(o=>o.kind===kind),permit=kind==='permit';
  const [def,choose]=useState(s?.definitionId??''),[roleId,role]=useState(s?.roleId??''),[enabled,toggle]=useState(s?.enabled??false);
  const [mode,select]=useState<Mode>(s?.mode??'refer');
  const [limits,set]=useState({times:String(s?.times??''),perRequest:String(s?.perRequest??''),perMonth:String(s?.perMonth??'')});
  const values=setup.types.filter(d=>d.pay===(isAbsence(kind)?'deduction':kind));
  return <details className={card}><summary data-activity="details">{t[kind]}{s?.name&&' · '+(t===ar?s.name:s.nameEn||s.name)} {s?.enabled?'✓':''}</summary>
    <div className={grid}>
    {!permit&&<Select label={t.definition} value={def} change={choose} values={[['',t.choose],...values.map(d=>[d.id,(t===ar?d.name:d.nameEn)+' · v'+d.version])]}/>}
    <Select label={t.role} value={roleId} change={role} values={[['',t.choose],...setup.roles.map(r=>[r.id,approverLabel(t===ar?'ar':'en',r.code,r.name)])]}/>
    {permit&&<>
      {(['times','perRequest','perMonth'] as const).map(k=><Field key={k} label={t[k]} type="number" value={limits[k]} change={v=>set({...limits,[k]:v})}/>)}
      <Select label={t.mode} value={mode} change={v=>select(v as Mode)} values={(['refer','block','warn'] as const).map(k=>[k,t[k]])}/>
      <p>{t.hint}</p>
    </>}
    </div><div className={buttons}>
    <label><input type="checkbox" checked={enabled} onChange={e=>toggle(e.target.checked)}/> {t.enabled}</label>
    <button data-activity="save" type="button" className="control" onClick={()=>save({op:'configure',revision:s?.revision??0,
      version:values.find(d=>d.id===def)?.version??0,options:{kind,roleId,definitionId:def||null,enabled,mode,
        times:limits.times?Number(limits.times):null,perMonth:limits.perMonth?Number(limits.perMonth):null,
        perRequest:limits.perRequest?Number(limits.perRequest):null}})}>{t.save}</button></div>
  </details>;
}
function FilingForm({t,save,employeeId,kind,revision,parent,permissions,files}:FormProps&{files?:string[];employeeId:string;kind:Category;revision:number;
  parent?:Row|CaseRow;permissions:readonly string[]}){
  const actions=parent?(['amend','cancel'] as const).filter(a=>permissions.includes(permits[a])):['new' as const];
  const [action,set]=useState<'new'|'amend'|'cancel'>(actions[0]);
  const [fields,update]=useState({start:parent?.start??'',end:parent?.end??'',from:'',to:'',reason:'',reference:''});
  if(!actions.length)return null;
  return <div className={card}>
    <p>{t.dateHint}</p>
    <div className={grid}>
      {parent&&<Select label={t.decision} value={action} change={v=>set(v as typeof action)} values={actions.map(k=>[k,t[k]])}/>}
      {(['start','end','from','to','reason','reference'] as const).map(k=>{
        const time=k==='from'||k==='to',date=k==='start'||k==='end';
        if((time&&kind!=='permit')||(kind==='permit'&&k==='end')||(action==='cancel'&&(time||date)))return null;
        return <Field key={k} label={t[k]} type={time?'time':date?'date':'text'} value={fields[k]} change={v=>update({...fields,[k]:v})}/>;
      })}
    </div>
    <button data-activity="annual_submit" className="control" type="button" onClick={()=>save({op:'file',input:{...fields,fileIds:files,employeeId,kind,action,
      end:kind==='permit'?fields.start:fields.end,parent:parent?.id??null,revision:parent?.revision??0,settingRevision:revision}})}>{t.submit} · {t[action]}</button>
  </div>;
}
export function Review({t,save,item:r,permissions}:FormProps&{item:MoneyItem;permissions:readonly string[]}){
  const p=r.proposal;
  const [treatment,set]=useState<Treatment|''>(p?.treatment??'');
  const [fields,update]=useState({reason:p?.reason??'',reference:p?.reference??'',amount:p?.amount??(r.unit==='sar'?Math.abs(Number(r.amount)).toFixed(2):''),month:p?.month??''});
  const paid=treatment==='deduct'||treatment==='credit';
  const hint=!treatment?'':!fields.reason.trim()||!fields.reference.trim()?t.agreement:
    paid&&(!(money(fields.amount)>0)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(fields.month))?t.paymentRequired:'';
  return <article className={card}>
    <strong><bdi>{r.number}</bdi> · {r.employee} · {r.state==='resolved'?t.resolved:r.state==='closed'?t.closed:t.pending}</strong>
    <p><bdi>{r.source}</bdi> · <bdi>{r.start} – {r.end}</bdi> · {r.unit==='sar'?Math.abs(Number(r.amount)).toFixed(2):r.amount} {r.unit==='sar'?'SAR':r.unit==='days'?t.days:t.minutes}</p>
    {r.suggested&&<p>{t.suggested} {r.suggested}</p>}
    {p&&<div className={card}><strong>{t[p.treatment]}
      {p.treatment==='nextYear'&&<> · <bdi>{p.targetYear}</bdi></>}
      {(p.treatment==='deduct'||p.treatment==='credit')&&<> · <bdi>{p.amount}</bdi> · <bdi>{p.month}</bdi></>}
      </strong><p>{p.reason} · {p.reference}</p>
      {r.state==='pending'&&permissions.includes(permits.approveMoney)&&<button data-activity="apply" type="button" className="control"
        onClick={()=>save({op:'approveMoney',id:r.id,revision:r.revision})}>{t.confirm}</button>}</div>}
    {r.state==='pending'&&permissions.includes(permits.reviewMoney)&&<details><summary data-activity="details">{t.openReview}</summary>
      <div className={grid}><Select label={t.treatment} value={treatment} change={v=>set(v as Treatment)}
        values={[['',t.choose],...(r.unit==='sar'?[]:[['waive',t.waive],['gift',t.gift]] as [string,string][]),...(r.targetYear?[['nextYear',t.nextYear]]:[]),Number(r.amount)<0?['credit',t.credit]:['deduct',t.deduct]]}/>
      {treatment==='nextYear'&&<p role="status">{t.advanceHint} <bdi>{r.targetYear}</bdi> · {r.amount} {t.days}</p>}
      {(['amount','month','reason','reference'] as const).map(k=>(!paid&&(k==='month'||k==='amount')||r.unit==='sar'&&k==='amount')?null:<Field key={k}
        label={t[k]} type={k==='month'?'month':'text'} value={fields[k]} change={v=>update({...fields,[k]:v})}/>)}</div>
      {hint&&<p role="status">{hint}</p>}
      <button data-activity="save" className="control" type="button" disabled={!treatment||!!hint} onClick={()=>treatment&&save({op:'reviewMoney',
        id:r.id,revision:r.revision,proposal:{...fields,treatment,month:paid?fields.month:'',amount:paid?fields.amount:'0',
          ...(treatment==='nextYear'?{targetYear:r.targetYear}:{})}})}>{t.review}</button>
    </details>}
  </article>;
}
function CaseCard({t,save,row:r,p,lock}:FormProps&{row:CaseRow;p:Props;lock:(b:boolean)=>void}){
  const [files,set]=useState(r.files),[decision,select]=useState<Decision|''>(''),[reason,note]=useState(''),[deadline,date]=useState('');
  const file=r.kind==='annual'?rights.submit:r.kind==='permit'?permits.filePermit:isAbsence(r.kind)?permits.fileAbsence:permits.fileLeave;
  return <article className={card}>
    <strong><bdi>{r.number}</bdi> · {r.employee} · {t[r.kind]} · {t[r.action]} · {t[r.state]}</strong>
    <p><bdi>{r.start} – {r.end}</bdi> {r.from&&<bdi>{r.from} – {r.to}</bdi>} · {r.quantity} {r.kind==='permit'?t.minutes:t.days}</p>
    {r.excess>0&&<strong>{t.excess} {r.excess}</strong>}
    {r.charge>0&&<p>{t.charge} {r.charge}</p>}
    <p>{r.reason} {r.reference} {r.note}</p>
    {r.deadline&&<p>{r.reminder&&t[r.reminder]} · {t.deadline} {r.deadline}</p>}
    {r.proof&&!files.length&&r.action!=='cancel'&&['pending','returned'].includes(r.state)&&<p>{t.proof}</p>}
    <Attachments other employeeId={r.employeeId} requestId={r.id} language={p.language} permissions={p.permissions}
      accessHandlers={p.accessHandlers} files={files} append={r.append} update={set} lock={lock}/>
    {r.actions.length>0&&<div className={grid}>
      <Select label={t.decision} value={decision} change={v=>select(v as Decision)} values={[['',t.choose],...r.actions.map(k=>[k,t[k]])]}/>
      {decision&&<>
        <Field label={t.reason} value={reason} change={note}/>
        {decision==='extend'&&<Field label={t.deadline} type="date" value={deadline} change={date}/>}
        <button data-activity="apply" type="button" className="control self-end"
          onClick={()=>save({op:'decide',id:r.id,revision:r.revision,decision,reason,deadline})}>{t[decision]}</button>
      </>}
    </div>}
    {r.action==='new'&&r.state==='approved'&&p.permissions.includes(file)&&[permits.amend,permits.cancel].some(k=>p.permissions.includes(k))&&
      <details><summary data-activity="details">{t.amend} / {t.cancel}</summary>
      <FilingForm {...{t,save}} employeeId={r.employeeId} kind={r.kind} revision={r.settingRevision} parent={r} permissions={p.permissions}/></details>}
  </article>;
}
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
export function Operations(p:Props){
  const {employeeId,permissions,language,accessHandlers,foregroundActions,annual}=p;
  const t=language==='ar'?ar:en,base=language==='ar'?aar:aen;
  const [data,show]=useState<Data>(),[query,change]=useState<Read>(),[message,msg]=useState(''),[error,fail]=useState('');
  const [kind,select]=useState<Kind>(),[retry,again]=useState<Write>(),[busy,lock]=useState(false),[done,finish]=useState(false);
  const [attached,setFiles]=useState<import('../../../../shared/annual-leave/files.ts').FileInfo[]>([]);
  const active=useRef<AbortController|null>(null);
  const started=useRef(false);
  useEffect(()=>()=>{active.current?.abort();active.current=null;started.current=false},[]);
  const can=(code:string)=>permissions.includes(code);
  const read=[rights.list,'leave.annual.read','leave.balance.read'].every(can);
  useEffect(()=>{
    if(!started.current&&p.openDue&&p.alerts&&read&&!p.disabled){
      started.current=true;void run({op:'cases',due:true,page:0});
    }
  },[p.openDue,p.alerts,read,p.disabled]);
  async function run(c:Command){
    const write='operationId' in c;
    if(active.current||p.disabled||(write&&!foregroundActions.begin()))return;
    const ctrl=new AbortController();active.current=ctrl;lock(true);again(undefined);fail('');msg('');
    const timer=setTimeout(()=>ctrl.abort(),30000);
    try{
      if(!write){show(undefined);change(c)}
      const result=await trpc.leaveConfig.operations.mutate(c,{signal:ctrl.signal});
      if(active.current!==ctrl)return;
      if(!result.ok){fail(t.invalid);return}
      const d=result.value;
      if(d.op==='problem'){
        const texts:Record<string,string>={...base,...t};
        fail(Object.hasOwn(texts,d.code)?texts[d.code]:base.failed);return;
      }
      if(d.op==='saved'){
        msg(t.saved+' '+d.number);show(undefined);change(undefined);finish(!!annual);select(undefined);
      }else show(d);
    }catch(e){
      if(active.current!==ctrl)return;
      const f=readRequestFailure(e,known,'failed',write);
      if(known.has(f.code)){
        show(undefined);if(f.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();else accessHandlers.onSessionInvalid();
      }else{fail(write?t.retry:base.failed);if(write)again(c)}
    }finally{
      clearTimeout(timer);if(write)foregroundActions.end();if(active.current===ctrl){active.current=null;lock(false)}
    }
  }
  const save:FormProps['save']=cmd=>void run({...cmd,operationId:crypto.randomUUID()});
  const tabs:Read[]=[];
  if(p.alerts)tabs.push({op:'cases',due:true,page:0});
  else if(annual){
    if(!can(rights.submit)||(!can(permits.amend)&&!can(permits.cancel)))return null;
  }else{
    if(employeeId&&can(permits.wages))tabs.push({op:'wages',employeeId});
    if(employeeId&&read&&[permits.fileLeave,permits.fileAbsence,permits.filePermit].some(can))tabs.push({op:'choices'});
    if(read)tabs.push({op:'cases',employeeId,page:0});
    if(!employeeId&&can(rights.settlement))tabs.push({op:'money',page:0});
    if(!employeeId&&can(permits.configure)&&can('leave.types.read'))tabs.push({op:'settings'});
    if(!tabs.length)return null;
  }
  const setting=data?.op==='choices'?data.setup.settings.find(v=>v.kind===kind):undefined;
  return <fieldset className={card} disabled={busy||p.disabled}>
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}{busy&&<p role="status">{t.loading}</p>}
    {retry&&<button data-activity="retry" type="button" className="control" onClick={()=>run(retry)}>{t.retry}</button>}
    <fieldset className="grid min-w-0 gap-3" disabled={!!retry}>
    {annual&&employeeId&&!done&&<details><summary data-activity="details">{t.amend} / {t.cancel}</summary>
      <Attachments {...{employeeId,permissions,language,accessHandlers,lock}} append files={attached} update={setFiles}/>
      <FilingForm files={attached.map(x=>x.id)} {...{t,save,employeeId,permissions}} kind="annual" revision={0} parent={annual}/></details>}
    <div className={buttons}>{tabs.map(q=><button data-activity="tab" key={q.op} aria-pressed={query?.op===q.op} type="button"
      className="control h-auto whitespace-normal" onClick={()=>{select(undefined);void run(q)}}>{p.alerts?base.due+' · '+t.cases+' ('+p.alerts+')':t[q.op]}</button>)}
      {query&&<button data-activity="refresh" className="control" type="button" onClick={()=>run(query)}>{t.refresh}</button>}</div>
    {data?.op==='settings'&&<><p>{t.policyHint}</p>{types.map(k=><SetupForm key={k} kind={k} setup={data.setup} {...{t,save}}/>)}</>}
    {data?.op==='wages'&&employeeId&&<Wages {...{t,save,employeeId}} rows={data.rows} manage={can(permits.salary)}/>}
    {data?.op==='choices'&&employeeId&&(data.setup.settings.length?<><Select label={t.choices} value={kind??''} change={v=>select(v as Kind)}
      values={[['',t.choose],...data.setup.settings.map(o=>[o.kind,(language==='ar'?o.name:o.nameEn)||t[o.kind]])]}/>
      {setting&&<>{setting.proof&&<p>{t.proof}</p>}<FilingForm key={setting.kind} {...{t,save,employeeId,permissions}} kind={setting.kind} revision={setting.revision}/></>}
    </>:<p>{t.setup}</p>)}
    {data?.op==='cases'&&data.rows.map(r=><CaseCard key={r.id+r.revision} row={r} {...{p,t,save,lock}}/>)}
    {data?.op==='money'&&<><p>{t.notice}</p>{data.rows.map(item=><Review key={item.id+item.revision} {...{item,t,save,permissions}}/>)}</>}
    {(data?.op==='cases'||data?.op==='money')&&query&&'page'in query&&<div className={buttons}>
      {!data.rows.length&&t.empty}
      <button data-activity="previous" type="button" className="control" disabled={!query.page} onClick={()=>run({...query,page:query.page-1})}>{t.previous}</button>
      <button data-activity="next" type="button" className="control" disabled={!data.more} onClick={()=>run({...query,page:query.page+1})}>{t.next}</button>
    </div>}
    </fieldset>
  </fieldset>;
}
