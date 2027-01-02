import {useEffect,useState,useRef} from 'react';
import {trpc} from '../../lib/trpc.ts';
import {today} from '../../app/layouts/destination.ts';
import type {Language} from '../../i18n/locale.ts';
import type {EmployeeForeground} from './useEmployees.ts';
import {validProgress,kinds,labels,stages,nextStages,validEntry,needsPerson,probationEnd,type Entry,type Command,type Response,type Kind,type Person,type RecordData} from '../../../../shared/personnel.ts';
import '../../styles/personnel.css';

type Props={language:Language;permissions:readonly string[];disabled:boolean;selected?:string;vacancy?:string;
 foregroundActions:EmployeeForeground;refresh:()=>Promise<void>;select:(id:string)=>void;role:string};
type Tab=Kind|'directory'|'structure';
const api=(command:Command,signal:AbortSignal)=>trpc.leaveConfig.personnel.mutate(command,{signal});
const empty=(selected?:string):Entry=>({employee:selected??'',related:'',title:'',start:today(),due:today(),selection:[],
 details:{note:'',english:'',owner:'',ready:false,items:[],template:''}});
export function Personnel(props:Props){
 const {permissions,language,disabled,vacancy,selected}=props;
 const ar=language==='ar',t=(a:string,b:string)=>ar?a:b,idx=ar?0:1;
 const can=(p:string)=>permissions.includes(p);
 const tabs=kinds.filter(k=>can('personnel.'+k+'.read'));
 const [tab,choose]=useState<Tab>(vacancy&&tabs.includes('vacancy')?'vacancy':'directory');
 if(!tabs.length&&!can('organization.read'))return null;
 return <section className="staff">
 <label>{t('خدمات الموظفين','Employee services')}
 <select className="control" disabled={disabled} value={tab} onChange={e=>choose(e.target.value as Tab)}>
 <option value="directory">{t('دليل الموظفين','Directory')}</option>
 {can('organization.read')&&<option value="structure">{t('الهيكل التنظيمي','Organization chart')}</option>}
 {tabs.map(k=><option key={k} value={k}>{labels[k][idx]}</option>)}</select></label>
 {tab!=='directory'&&<Panel key={tab+selected} {...props} kind={tab} close={()=>choose('directory')}/>}
 </section>
}
type PanelProps=Props&{kind:Exclude<Tab,'directory'>;close:()=>void};
function Panel({language,kind,selected,permissions,disabled,foregroundActions,refresh,select,close,vacancy,role}:PanelProps){
 const ar=language==='ar',t=(a:string,b:string)=>ar?a:b,idx=ar?0:1;
 const can=(k:string)=>permissions.includes(k);
 const permission='personnel.'+kind+'.';
 const [people,setPeople]=useState<Person[]>([]),[rows,setRows]=useState<RecordData[]>([]),[forms,setForms]=useState<RecordData[]>([]);
 const [done,tick]=useState<number[]>([]);
 const [opened,open]=useState(''),[history,setHistory]=useState<Response['history']>(),[note,reason]=useState('');
 const [loading,load]=useState(true),[saving,save]=useState(false),[message,say]=useState(''),[retry,again]=useState<Command>();
 const [results,report]=useState<string[]>([]);
 const [editing,edit]=useState(false),[draft,set]=useState(()=>empty(selected)),[preview,review]=useState(false);
 const [query,search]=useState(''),[revision,reload]=useState(0);
 const [filter,mine]=useState(!!selected&&kind!=='vacancy'&&kind!=='form');
 const [focus,focusOn]=useState(kind==='vacancy'?vacancy:undefined);
 const active=useRef(false);
 const problems={
 failed:t('تعذّر إتمام العملية. أعد المحاولة.','Unable to complete. Retry.'),
 stale:t('تغيرت البيانات. حدّث القائمة وراجع القيم قبل إعادة المحاولة.','Data changed. Refresh and check the values.'),
 duplicate:t('توجد حركة مكررة أو فترة متداخلة أو قيمة لم تتغير. راجع السجل.','Duplicate, overlapping dates or unchanged value. Review the records.'),
 invalid:t('راجع الحقول المطلوبة والتواريخ وحالة الإجراء.','Review required fields, dates and status.'),
 denied:t('لا تملك صلاحية هذا الإجراء.','You lack permission for this action.'),
 series:t('اطلب من مسؤول الترقيم تفعيل سلسلة Hrm لشؤون الموظفين.','Ask the numbering administrator to enable the Hrm series.')
 };
 const person=(p:Person)=>p.number+' · '+(ar?p.name:p.en||p.name);
 const name=(id:string|null)=>{const p=people.find(x=>x.id===id);return p?person(p):''};

 const update=(v:Partial<Entry>)=>set(d=>({...d,...v}));
 const detail=(v:Partial<Entry['details']>)=>update({details:{...draft.details,...v}});
 const data=draft.details;
 const change=()=>{open('');reason('');edit(false);review(false);search('');set(empty(selected));reload(x=>x+1)};
 useEffect(()=>{
  const ctrl=new AbortController(),signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(20000)]);
  load(true);setPeople([]);setRows([]);setForms([]);
  async function read(cmd:Command){
   const result=await api(cmd,signal);
   if(!result.ok||result.value.issue)throw Error();
   return result.value;
  }
  void Promise.all([read({op:'directory'}),kind==='structure'?undefined:read({op:'list',kind,employee:filter?selected:undefined}),
    kind==='request'&&can('personnel.form.read')?read({op:'list',kind:'form'}):undefined])
    .then(([dir,records,templates])=>{
     if(ctrl.signal.aborted)return;
     setPeople(dir.people??[]);setRows(records?.rows??[]);
     setForms((templates?.rows??[]).filter(r=>r.stage==='open'&&r.start<=today()&&r.due>=today()));
    }).catch(()=>{if(!ctrl.signal.aborted)say(problems.failed)}).finally(()=>{if(!ctrl.signal.aborted)load(false)});
  return ()=>ctrl.abort();
 },[kind,filter,revision,selected]);
 async function send(cmd:Command){
  if(active.current||disabled)return;
  const write=cmd.op==='create'||cmd.op==='decide';
  if(write&&!foregroundActions.begin())return;
  active.current=true;save(true);say('');again(undefined);
  try{
   const result=await api(cmd,AbortSignal.timeout(30000));
   if(!result.ok)throw Error();
   const v=result.value;
   if(v.issue){say(problems[v.issue]);return}
   if(write){
    if(cmd.op==='create'&&kind==='bulk')report(cmd.entry.selection.map(x=>name(x.id)));
    say(t('تم الحفظ · ','Saved · ')+v.number);focusOn(undefined);change();
    if(kind==='bulk')await refresh();
   }else setHistory(v.history);
  }catch{say(problems.failed);if(write)again(cmd)}
  finally{if(write)foregroundActions.end();save(false);active.current=false}
 }
 const visible=people.filter(p=>[p.name,p.en,p.number,p.job,p.jobEn,p.branch,p.department].some(x=>x?.toLowerCase().includes(query.trim().toLowerCase())));
 const groups=new Map<string,Person[]>();
 for(const p of visible){
  const key=(ar?p.branch:p.branchEn||p.branch)+' / '+(ar?p.department:p.departmentEn||p.department);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key)!.push(p);
 }
 const selectedForm=forms.find(f=>f.id===data.template);
 const caption=t('الموظف','Employee');
 const pick=(related=false)=><label>{related?t('البديل المرشح','Candidate'):caption}
 <select className="control" value={related?draft.related:draft.employee} onChange={e=>{
  const id=e.target.value,p=people.find(x=>x.id===id);
  if(related)update({related:id});else update({employee:id,related:'',...(p&&kind==='confirm'?{start:p.joined,due:probationEnd(p)||today()}:{})})
 }}><option value="">—</option>{people.filter(p=>!related||p.id!==draft.employee).map(p=><option key={p.id} value={p.id}>{person(p)}</option>)}</select></label>;
 const finder=<input className="control" type="search" aria-label={t('بحث الموظفين','Find employees')} placeholder={t('ابحث بالاسم أو الرقم أو المسمى','Name, number or job title')} value={query} onChange={e=>search(e.target.value)}/>;
 const roleName=(r:string)=>r==='hr'?t('الموارد البشرية','HR'):t('مدير النظام','System administrator');
 const newCase=can(permission+'create')&&(kind!=='bulk'||can('employees.update'))&&(kind!=='request'||!!forms.length);
 const records=rows.filter(r=>!focus||r.id===focus);
 return <fieldset className="staff-panel" disabled={disabled||saving}>
 <div className="staff-bar">
 <button data-activity="back" className="control" onClick={close}>{t('العودة للدليل','Back to directory')}</button>
 <button data-activity="refresh" className="control" disabled={editing} onClick={()=>{say('');change()}}>{t('تحديث','Refresh')}</button>
 {kind!=='structure'&&newCase&&!loading&&!editing&&<button data-activity="add" className="control" onClick={()=>{
 const p=people.find(x=>x.id===selected);
 set({...empty(needsPerson(kind)?selected:undefined),...(p&&kind==='confirm'?{start:p.joined,due:probationEnd(p)||today()}:{})});
 report([]);say('');open('');edit(true)
 }}>＋ {t('إضافة','Add')}</button>}
 {selected&&kind!=='structure'&&kind!=='form'&&kind!=='vacancy'&&!editing&&<label><input type="checkbox" checked={filter} onChange={e=>mine(e.target.checked)}/> {t('الموظف المحدد فقط','Selected employee only')}</label>}
 </div>
 {message&&<p className="staff-message" role="status">{message}</p>}
 {!!results.length&&<details open><summary data-activity="details">{t('نتيجة آخر دفعة','Last batch results')} · {results.length}</summary>
 {results.map(p=><p key={p}>{p} · {t('تم التحديث','Updated')}</p>)}</details>}
 {retry&&<button data-activity="retry" className="control" onClick={()=>void send(retry)}>{t('إعادة المحاولة بنفس العملية','Retry the same operation')}</button>}
 {loading?<p>{t('جارٍ التحميل…','Loading…')}</p>:kind==='structure'?<>
 {finder}
 {Array.from(groups,([key,group])=><details key={key} open><summary data-activity="details">{key} · {group.length}</summary>
 {group.map(p=><button data-activity="details" className="control" key={p.id} onClick={()=>{select(p.id);close()}}>{person(p)} · {ar?p.job:p.jobEn||p.job} · {p.status==='active'?t('نشط','Active'):t('غير نشط','Inactive')}</button>)}</details>)}
 {!visible.length&&<p>{t('لا توجد نتائج','No matches')}</p>}</>:<>
 {kind==='confirm'&&!editing&&people.filter(p=>p.status==='active'&&p.probation&&(!filter||selected===p.id)&&!rows.some(r=>r.employee===p.id)).map(p=>
 <p key={p.id}>{person(p)} · {t('نهاية التجربة المحسوبة','Calculated probation end')} {probationEnd(p)}
 {newCase&&<button data-activity="add" className="control" onClick={()=>{set({...empty(p.id),title:labels.confirm[idx],start:p.joined,due:probationEnd(p)});edit(true)}}>{t('تسجيل للمتابعة','Track')}</button>}</p>)}
 {kind==='request'&&!forms.length&&can(permission+'create')&&<p>{t('يلزم نموذج سارٍ وصلاحية عرضه. راجع نماذج الطلبات المتفرقة.','An active template and read access are required. Check request templates.')}</p>}
 {kind==='suspend'&&<p>{t('يسجل الإيقاف وفترته فقط. لا يعطل الدخول ولا يغيّر الأجر أو الإجازة تلقائيًا.','Records a suspension period only. Login, pay and leave stay unchanged.')}</p>}
 {editing?<><fieldset disabled={!!retry||preview} className="staff-grid">
 {needsPerson(kind)&&pick()}
 {kind==='successor'&&<>{pick(true)}<label><input type="checkbox" checked={data.ready} onChange={e=>detail({ready:e.target.checked})}/> {t('جاهز الآن','Ready now')}</label></>}
 {kind==='request'?<><label>{t('النموذج','Template')}<select className="control" value={data.template} onChange={e=>{
 const f=forms.find(r=>r.id===e.target.value);
 update({title:f?.title??'',details:{...data,template:f?.id??'',owner:f?.details.owner??'',items:f?.details.items.map(()=>'')??[]}})
 }}><option value="">—</option>{forms.map(f=><option key={f.id} value={f.id}>{f.title} · {roleName(f.details.owner)}</option>)}</select></label>
 {selectedForm?.details.items.map((key,i)=><label key={i}>{key}<input className="control" maxLength={150} value={data.items[i]??''} onChange={e=>detail({items:data.items.map((x,j)=>j===i?e.target.value:x)})}/></label>)}</>:
 <label>{kind==='bulk'?t('المسمى الجديد بالعربية','New Arabic job title'):kind==='vacancy'||kind==='successor'?t('الوظيفة','Position'):t('عنوان الإجراء أو نوع المعاملة','Action title or transaction type')}
 <input className="control" maxLength={150} value={draft.title} onChange={e=>update({title:e.target.value})}/></label>}
 {kind==='bulk'&&<label>{t('المسمى الجديد بالإنجليزية','New English job title')}<input className="control" maxLength={150} value={data.english} onChange={e=>detail({english:e.target.value})}/></label>}
 {kind==='form'?<label>{t('جهة القرار','Decision role')}<select className="control" value={data.owner} onChange={e=>detail({owner:e.target.value})}><option value="">—</option>{['hr','system_admin'].map(r=><option key={r} value={r}>{roleName(r)}</option>)}</select></label>
 :kind!=='request'&&<label>{t('المسؤول أو الجهة','Responsible person or unit')}<input className="control" maxLength={120} value={data.owner} onChange={e=>detail({owner:e.target.value})}/></label>}
 {kind!=='bulk'&&<>
 <label>{t('البداية','Start')}<input className="control" type="date" value={draft.start} onChange={e=>update({start:e.target.value})}/></label>
 <label>{kind==='vacancy'?t('إقفال الشاغر','Closing date'):t('الاستحقاق أو النهاية','Due or end date')}<input className="control" type="date" min={draft.start} value={draft.due} onChange={e=>update({due:e.target.value})}/></label></>}
 {['join','exit','form'].includes(kind)&&<label>{kind==='form'?t('أسماء الحقول، كل حقل بسطر','Field names, one per line'):t('قائمة المهام، كل مهمة بسطر','Tasks, one per line')}
 <textarea className="control" value={data.items.join('\n')} onChange={e=>detail({items:e.target.value.split('\n')})}/></label>}
 <label>{t('التفاصيل والسبب','Details and reason')}<textarea className="control" maxLength={1000} value={data.note} onChange={e=>detail({note:e.target.value})}/></label>
 </fieldset>
 {kind==='bulk'&&<>
 <p>{t('تغيير المسمى فورًا لما يصل إلى 100 موظف. تحفظ الدفعة كاملة أو تُرفض كاملة، ولا تتغير الأجور.','Update up to 100 titles immediately, all or none. Wages remain unchanged.')} · {draft.selection.length}</p>
 {!preview&&finder}
 <div className="staff-list">{(preview?people.filter(p=>draft.selection.some(x=>x.id===p.id)):visible).map(p=>{
 const on=draft.selection.some(x=>x.id===p.id);
 return <label key={p.id}>{!preview&&<input type="checkbox" checked={on} disabled={!on&&draft.selection.length>=100}
 onChange={()=>update({selection:on?draft.selection.filter(x=>x.id!==p.id):[...draft.selection,{id:p.id,version:p.version}]})}/>}
 {person(p)} · {p.job} / {p.jobEn} {preview&&<> → {draft.title} / {data.english}</>}</label>
 })}</div></>}
 <div className="staff-bar">
 <button data-activity="cancel" className="control" onClick={()=>{again(undefined);say('');change()}}>{t('إلغاء','Cancel')}</button>
 {preview&&<button data-activity="edit" disabled={!!retry} className="control" onClick={()=>review(false)}>{t('تعديل','Edit')}</button>}
 {!retry&&<button data-activity={preview?'save':'preview'} className="control" onClick={()=>{
 if(kind==='bulk'&&people.some(p=>draft.selection.some(x=>x.id===p.id)&&p.job===draft.title.trim()&&p.jobEn===data.english.trim())){
 say(t('أزل من التحديد من يملك المسمى نفسه باللغتين. لم يتم تعديل أي سجل.','Deselect employees with identical titles in both languages. No changes made.'));return}
 if(!validEntry(kind,draft)){say(problems.invalid);return}
 if(!preview){say('');review(true);return}
 void send({op:'create',kind,entry:draft,operationId:crypto.randomUUID()})
 }}>{preview?t('تأكيد الحفظ','Confirm save'):t('معاينة','Preview')}</button>}
 </div></>:<>
 {focus&&<button data-activity="back" className="control" onClick={()=>focusOn(undefined)}>{t('كل الشواغر','All vacancies')}</button>}
 {!records.length&&<p>{t('لا توجد سجلات مطابقة.','No matching records.')}</p>}
 {records.map(r=>{
 const status=r.stage==='open'&&['vacancy','form'].includes(kind)&&r.due<today()?'closed':r.stage;
 const checklist=kind==='join'||kind==='exit';
 const allowed=can(permission+'decide')&&(kind!=='request'||role===r.details.owner);
 return <article key={r.id}>
 <button data-activity="details" className="staff-record" disabled={!!retry} onClick={()=>{
 const id=opened===r.id?'':r.id;open(id);tick(r.details.completed??[]);reason('');setHistory(undefined);
 if(id)void send({op:'history',kind,id})
 }}>
 <bdi>{r.number}</bdi><strong>{r.title}</strong><span>{name(r.employee)}</span>
 <bdi>{r.due}</bdi><span>{stages[status][idx]}</span></button>
 {opened===r.id&&<>
 <p>{['form','request'].includes(kind)?roleName(r.details.owner):r.details.owner} · <bdi>{r.start} — {r.due}</bdi> {name(r.related)}</p>
 <p>{r.details.note}</p>
 {r.details.items.map((item,i)=><p key={i}><label>{checklist&&<input type="checkbox" checked={done.includes(i)} disabled={!allowed||!!retry||status==='done'||r.details.completed?.includes(i)} onChange={()=>tick(done.includes(i)?done.filter(x=>x!==i):[...done,i])}/>} {i+1}. {item}</label></p>)}
 {history?.map((h,i)=><p key={i}><bdi>{h.at} UTC</bdi> · {h.actor} · {name(h.employee)} · {stages[h.stage][idx]} · {h.note}</p>)}
 {allowed&&!!nextStages(kind,status).length&&<div className="staff-bar">
 {checklist&&<p>{t('حدّد المهام المنجزة. يتاح الإكمال بعد تحديد جميع المهام.','Check completed tasks. Finish after all tasks are checked.')}</p>}
 <label>{t('سبب القرار أو مرجع المعاملة','Decision reason or reference')}<input disabled={!!retry} className="control" maxLength={checklist?900:1000} value={note} onChange={e=>reason(e.target.value)}/></label>
 {nextStages(kind,status).map(stage=><button data-activity="save" key={stage} disabled={!!retry||!note.trim()||(checklist&&!validProgress(r.details,stage,done))} className="control"
 onClick={()=>void send({op:'decide',id:r.id,kind,version:r.version,stage,completed:checklist?done:undefined,note,operationId:crypto.randomUUID()})}>{stages[stage][idx]}</button>)}
 </div>}
 </>}
 </article>
 })}
 </>}
 </>}
 </fieldset>
}
export function DirectoryBalance({employeeId,language,disabled}:{employeeId:string;language:Language;disabled:boolean}){
 const [value,show]=useState<string>(),[loading,wait]=useState(false);
 const ar=language==='ar',failed=ar?'تعذّر العرض. راجع ملف الموظف.':'Unavailable. Check employee record.';
 return <button data-activity="annualBalance" type="button" disabled={disabled||loading} className="control" onClick={async()=>{
  wait(true);
  try{
   const r=await trpc.leaveConfig.annual.mutate({kind:'balance',employeeId},{signal:AbortSignal.timeout(15000)});
   show(r.ok&&r.value.kind==='balance'&&r.value.value.available!==null?r.value.value.available+(ar?' يوم':' days'):failed)
  }catch{show(failed)}finally{wait(false)}
 }}>{loading?'…':value??(ar?'عرض الرصيد':'Show balance')}</button>
}
