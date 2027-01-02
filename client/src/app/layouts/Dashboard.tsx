import {useEffect,useState,type ReactNode} from 'react';
import type {Command,Overview,Post} from '../../../../shared/workspace.ts';
import type {PagePath} from '../../../../shared/permissions/pages.ts';
import arMessages from '../../../../shared/i18n/ar/annual-leave.ts';
import enMessages from '../../../../shared/i18n/en/annual-leave.ts';
import type {Balance} from '../../../../shared/annual-leave/contracts.ts';
import type {Language} from '../../i18n/locale.ts';
import {trpc} from '../../lib/trpc.ts';
import {today,type Target} from './destination.ts';

type Props={info?:Overview;month:string;language:Language;username:string;permissions:readonly string[];permission:string;
 go:(p:PagePath,target?:Target)=>void;write:(command:Command)=>Promise<boolean>;shortcuts:ReactNode;busy:boolean;onMonth:(month:string)=>void};
type Translate=(a:string,b:string)=>string;

function PersonalBalance({id,t,disabled}:{id:string;t:Translate;disabled:boolean}){
 const [date,pick]=useState(today),[balance,set]=useState<Balance|null>();
 useEffect(()=>{
   set(undefined);
   if(!date)return;
   const ctrl=new AbortController();
   void trpc.leaveConfig.annual.mutate({kind:'balance',employeeId:id,effective:date},
     {signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(15000)])}).then(r=>{
     if(!ctrl.signal.aborted)set(r.ok&&r.value.kind==='balance'?r.value.value:null)
   }).catch(()=>{if(!ctrl.signal.aborted)set(null)});
   return ()=>ctrl.abort();
 },[date,id]);
 return <section><h3>{t('إجازتي السنوية','My annual leave')}</h3>
 <label>{t('تاريخ الرصيد','Balance date')} <input className="control" type="date" disabled={disabled} value={date} onChange={e=>pick(e.target.value)}/></label>
 {balance?.issue&&<p role="status">{t(arMessages[balance.issue],enMessages[balance.issue])}</p>}
 {balance?.pending&&<p>{t('توجد قيود استحقاق لم تُرحّل بعد.','Some accruals have not been posted yet.')}</p>}
 {balance?<div className="m8-grid">
 <div>{t('المتاح اليوم بالأيام','Available today in days')}<strong>{balance.available??'—'}</strong></div>
 <div>{t('الرصيد المقيّد حتى التاريخ قبل الحجوزات','Posted through date before reservations')}<strong>{balance.postedAsOf??'—'}</strong></div></div>
 :<p role="status">{!date?t('اختر تاريخًا','Select a date'):balance===null?t('تعذّر عرض الرصيد. راجع ملف الموظف.','Balance unavailable. Check your employee record.'):t('جارٍ التحميل…','Loading…')}</p>}</section>
}

function Publish({permission,write,busy,onMonth,t}:{t:Translate}&Pick<Props,'permission'|'write'|'busy'|'onMonth'>){
 const [draft,edit]=useState<Post>(),[saved,notify]=useState(false);
 if(!draft)return <><button data-activity="add" disabled={busy} onClick={()=>{notify(false);edit({id:crypto.randomUUID(),kind:'announcement',day:today(),title:'',body:''})}}>＋ {t('تعميم أو حدث','Announcement or event')}</button>
 {saved&&<p role="status">{t('تم النشر','Published')}</p>}</>;
 return <form onSubmit={async e=>{
   e.preventDefault();
   const kind=draft.kind==='event'?'event':'announcement';
   if(await write({...draft,kind,op:'publish',permission})){
     if(kind==='event')onMonth(draft.day.slice(0,7));
     edit(undefined);notify(true)
   }
 }}>
 <fieldset disabled={busy}>
 <label>{t('النوع','Type')}<select className="control" value={draft.kind} onChange={e=>edit({...draft,kind:e.target.value})}>
 <option value="announcement">{t('تعميم','Announcement')}</option><option value="event">{t('حدث','Event')}</option></select></label>
 {draft.kind==='event'&&<label>{t('تاريخ الحدث','Event date')}<input className="control" type="date" required min="1900-01-01" max="2199-12-31" value={draft.day} onChange={e=>edit({...draft,day:e.target.value})}/></label>}
 <label>{t('العنوان','Title')}<input className="control" required maxLength={120} value={draft.title} onChange={e=>edit({...draft,title:e.target.value})}/></label>
 <label>{t('التفاصيل','Details')}<textarea className="control" required maxLength={1500} value={draft.body} onChange={e=>edit({...draft,body:e.target.value})}/></label>
 <button data-activity="save" disabled={!draft.title.trim()||!draft.body.trim()}>{t('نشر','Publish')}</button>
 <button data-activity="cancel" type="button" onClick={()=>edit(undefined)}>{t('إلغاء','Cancel')}</button>
 </fieldset></form>
}
function detail(p:Post){
 return <details key={p.id}><summary data-activity="details"><bdi>{p.day}</bdi> · {p.title}</summary><p dir="auto">{p.body}</p></details>
}
function Calendar({month,onMonth,language,info,t}:{t:Translate}&Pick<Props,'month'|'onMonth'|'language'|'info'>){
 const [selected,choose]=useState(today);
 const first=new Date(month+'-01T00:00:00Z');
 const shift=(n:number)=>new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+n,1)).toISOString().slice(0,7);
 const events=info?.posts?.filter(p=>p.kind==='event')??[];
 const format=(d:Date,options:Intl.DateTimeFormatOptions)=>d.toLocaleDateString(language==='ar'?'ar-SA':'en',{timeZone:'UTC',calendar:'gregory',...options});
 const last=new Date(Date.parse(shift(1)+'-01')-1).getUTCDate();
 const date=selected.startsWith(month)?selected:month+'-01';
 return <section><div className="m8-line"><h3>{format(first,{month:'long',year:'numeric'})}</h3>
 <button data-activity="previous" disabled={month==='1900-01'} onClick={()=>onMonth(shift(-1))}>{t('السابق','Previous')}</button>
 <button data-activity="refresh" onClick={()=>{choose(today());onMonth(today().slice(0,7))}}>{t('اليوم','Today')}</button>
 <button data-activity="next" disabled={month==='2199-12'} onClick={()=>onMonth(shift(1))}>{t('التالي','Next')}</button></div>
 <div className="m8-days">{Array.from({length:7},(_,i)=><span key={i}>{format(new Date(Date.UTC(2023,0,i+1)),{weekday:'short'})}</span>)}
 {Array.from({length:last},(_,i)=>{
   const d=month+'-'+String(i+1).padStart(2,'0'),has=events.some(p=>p.day===d);
   return <button data-activity="select" key={d} style={!i?{gridColumnStart:first.getUTCDay()+1}:undefined} aria-pressed={date===d}
    aria-label={d+(has?t(' فيه حدث',' with event'):'')} onClick={()=>choose(d)}>{i+1}{has?' •':''}</button>
 })}</div>
 {events.filter(p=>p.day===date).map(detail)}
 {info?.more&&<p>{t('تظهر أول 200 مناسبة لهذا الشهر.','Showing the first 200 events this month.')}</p>}
 </section>
}

export function Dashboard(props:Props){
 const {info,language,permissions,go,busy,username,shortcuts}=props;
 const ar=language==='ar',t:Translate=(a,b)=>ar?a:b;
 const [company,show]=useState(false);
 const groups=info?.groups,total=groups?.reduce((a,g)=>a+g.total,0)??0,active=groups?.reduce((a,g)=>a+g.active,0)??0;
 const board=permissions.includes('workspace.read');
 const canCompany=board||permissions.includes('personnel.vacancy.read')||permissions.includes('personnel.birthdays')||['organization.read','employees.read'].every(p=>permissions.includes(p));
 return <div className="m8-home">
 <div className="m8-line"><h2>{t('مرحبًا، ','Welcome, ')}<bdi>{username}</bdi> · <bdi>{today()}</bdi></h2>
 {canCompany&&<div className="m8-tabs"><button data-activity="tab" aria-pressed={!company} onClick={()=>show(false)}>{t('الشخصية','Personal')}</button>
 <button data-activity="tab" aria-pressed={company} onClick={()=>show(true)}>{t('الشركة','Company')}</button></div>}</div>
 {!company?<div className="m8-panels"><section><h3>{t('وصول سريع','Quick access')}</h3>
 {shortcuts}
 {info?.linked===null&&<p>{t('اطلب من مدير النظام ربط حسابك بملفك الوظيفي لعرض رصيدك.','Ask an administrator to link your employee record to view your balance.')}</p>}
 {info?.linked&&permissions.includes('leave.requests.submit')&&permissions.includes('leave.requests.read')&&<button data-activity="annual_requests" onClick={()=>go('/employees',{employee:info.linked!})}>{t('طلب إجازة من ملفي','Request leave from my record')}</button>}
 {info?.pending===undefined&&<p>{t('استخدم زر + في الأعلى لتثبيت صفحاتك المفضلة.','Use + above to pin your favorite pages.')}</p>}
 </section>
 {info?.linked&&<PersonalBalance key={info.linked} id={info.linked} disabled={busy} t={t}/>}</div>
 :<>
 {groups&&<section><div className="m8-grid">
 {([['',total,t('جميع الموظفين','Employees')],['active',active,t('نشط','Active')],['inactive',total-active,t('غير نشط','Inactive')]] as const).map(([state,count,label])=>
 <button data-activity="filter" key={label} disabled={busy} onClick={()=>go('/employees',{filters:state?{employmentStatus:state}:{}})}>{label}<strong>{count}</strong></button>)}</div>
 {!!total&&<h3>{t('توزيع الموظفين حسب القسم','Employees by department')}</h3>}
 {groups.map(g=><button data-activity="filter" className="m8-group" key={g.departmentId} onClick={()=>go('/employees',{filters:{branchId:g.branchId,departmentId:g.departmentId}})}>
 {ar?g.branch:g.branchEn||g.branch} · {ar?g.name:g.nameEn||g.name}<progress max={total} value={g.total}/>{g.total}</button>)}</section>}
 {!!info?.vacancies?.length&&<section><h3>{t('الشواغر الداخلية','Internal vacancies')}</h3>
 {info.vacancies.map(v=><button data-activity="details" key={v.id} onClick={()=>go('/employees',{vacancy:v.id})}>{v.title} · {t('الإقفال','Closes')} {v.due}</button>)}</section>}
 {!!info?.birthdays?.length&&<section><h3>{t('مناسبات الميلاد','Birthdays')} · {props.month}</h3>
 {info.birthdays.map((p,i)=><p key={i}><bdi>{p.day}</bdi> · {ar?p.name:p.en||p.name}</p>)}</section>}
 {board&&<div className="m8-panels"><section><h3>{t('تعاميم الشركة','Company announcements')}</h3>
 {permissions.includes('workspace.publish')&&<Publish {...props} t={t}/>}
 {info?.posts?.filter(p=>p.kind==='announcement').map(detail)}</section>
 <Calendar {...props} t={t}/></div>}
 </>}
 </div>
}
