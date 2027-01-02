import {useEffect,useRef,useState,type ReactNode} from 'react';
import {type Command,type Overview} from '../../../../shared/workspace.ts';
import {getAllowedLandingPages,type PagePath} from '../../../../shared/permissions/pages.ts';
import {trpc} from '../../lib/trpc.ts';
import type {NavigationItem} from './WorkspaceNavigation.tsx';
import {ShellIcon} from './ShellIcon.tsx';
import type {Language} from '../../i18n/locale.ts';
import type {EmployeeSummary} from '../../../../shared/employees/contracts.ts';
import {Dashboard} from './Dashboard.tsx';
import {Destination,today,type Target} from './destination.ts';
import '../../styles/dashboard.css';

type Props={language:Language;permissions:readonly string[];items:NavigationItem[];pathname:string;blocked:boolean;
 onNavigate:(path:PagePath)=>void;username:string;children:(home:ReactNode,target:Target)=>ReactNode;context:ReactNode;actions:ReactNode};
export function WorkspaceBody({language,permissions,items,pathname,blocked,onNavigate,username,children,context,actions}:Props){
 const ar=language==='ar',t=(a:string,b:string)=>ar?a:b;
 const permission=getAllowedLandingPages(permissions)[0]?.requiredPermissions[0];
 const [target,setTarget]=useState<Target>({}),[mode,setMode]=useState<'favorites'|'search'|'alerts'>();
 const [info,set]=useState<Overview>(),[message,say]=useState(''),[busy,wait]=useState(false);
 const [term,search]=useState(''),[people,results]=useState<EmployeeSummary[]>([]),[searching,looking]=useState(false);
 const [month,selectMonth]=useState(()=>today().slice(0,7)),[refresh,reload]=useState(0);
 const dialog=useRef<HTMLDialogElement>(null),drag=useRef(''),generation=useRef(0);
 const failed=t('تعذّر إكمال العملية. حدّث البيانات وأعد المحاولة.','Could not complete the action. Refresh and try again.');
 const change=()=>{say('');reload(x=>x+1)};
 const paths=info?.paths??[],list=paths.flatMap(p=>items.filter(i=>i.path===p));
 const current=items.find(i=>i.path===pathname&&i.path!=='/');
 const has=paths.includes(pathname);
 const manage=t('إدارة المفضلة','Manage favorites');
 const limit=t('لديك 8 اختصارات. أزل أحدها قبل إضافة صفحة أخرى.','All 8 slots are full. Remove a favorite first.');
 function go(path:PagePath,next:Target={}){
   if(blocked||busy)return;
   if(path==='/employees'&&pathname===path){
     if(!Object.keys(next).length){setMode(undefined);return}
     if(!window.confirm(t('ستفقد التعديلات غير المحفوظة عند فتح النتيجة. هل تريد المتابعة؟','Opening this result discards unsaved changes. Continue?')))return;
   }
   setMode(undefined);setTarget(next);onNavigate(path);
 }
 useEffect(()=>{if(pathname!=='/employees')setTarget({});setMode(undefined)},[pathname]);
 useEffect(()=>{
   if(!permission||busy||blocked)return;
   const n=++generation.current,ctrl=new AbortController();
   const load=async()=>{
     try{
       const r=await trpc.leaveConfig.workspace.mutate(pathname==='/'?{op:'home',month,permission}:{op:'header',permission},{signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(15000)])});
       if(!r.ok)throw Error();
       if(!ctrl.signal.aborted&&generation.current===n){set(r.value);say(prev=>prev===failed?'':prev)}
     }catch{if(!ctrl.signal.aborted&&generation.current===n){set(undefined);say(failed)}}
   };
   void load();const timer=setInterval(()=>{if(!document.hidden)void load()},60000);
   return ()=>{ctrl.abort();clearInterval(timer)};
 },[permission,pathname,month,refresh,busy,blocked,language]);
 useEffect(()=>{
   const onKey=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!blocked&&!document.querySelector('dialog[open]')){e.preventDefault();setMode('search')}};
   window.addEventListener('keydown',onKey);return ()=>window.removeEventListener('keydown',onKey);
 },[blocked]);
 useEffect(()=>{
   if(blocked)setMode(undefined);
   if(mode&&!blocked){dialog.current?.showModal();dialog.current?.querySelector('input')?.focus()}
   else{dialog.current?.close();search('');results([])}
 },[mode,blocked]);
 useEffect(()=>{
   const q=term.trim();results([]);looking(false);
   if(blocked||mode!=='search'||!q||!permissions.includes('employees.read'))return;
   const ctrl=new AbortController();looking(true);
   const timer=setTimeout(()=>{void trpc.employees.list.query({q},{signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(12000)])})
    .then(r=>{if(!ctrl.signal.aborted)results(r.employees.slice(0,8))})
    .catch(()=>{if(!ctrl.signal.aborted)say(failed)}).finally(()=>{if(!ctrl.signal.aborted)looking(false)})},300);
   return ()=>{clearTimeout(timer);ctrl.abort()};
 },[term,mode,blocked,permissions.includes('employees.read')]);
 async function write(command:Command){
   if(busy||blocked)return false;
   generation.current++;wait(true);say('');
   try{
     const r=await trpc.leaveConfig.workspace.mutate(command,{signal:AbortSignal.timeout(15000)});
     if(!r.ok)throw Error();
     set(old=>({...old,...r.value}));
     if(r.value.conflict){say(t('تغيّرت المفضلة من جهاز آخر. راجع الترتيب وأعد المحاولة.','Favorites changed on another device. Review and retry.'));return false}
     return true;
   }catch{say(failed);return false}finally{wait(false)}
 }
 function save(next:string[]){
   if(!info||!permission)return;
   if(next.length>8){setMode('favorites');return}
   void write({op:'favorites',version:info.version,paths:next,permission});
 }
 const toggle=(p:string)=>save(paths.includes(p)?paths.filter(x=>x!==p):[...paths,p]);
 function move(p:string,i:number){
   if(i<0||i>=paths.length||!paths.includes(p)||paths[i]===p)return;
   const next=paths.filter(x=>x!==p);next.splice(i,0,p);save(next);
 }
 const find=t('بحث','Search'),bell=t('التنبيهات','Notifications');
 const pending=t('الطلبات المعلقة','Pending requests');
 const status=message&&<button data-activity="retry" type="button" className="m8-error" onClick={change}>{message}</button>;
 const shortcuts=<>{info?.pending!==undefined&&<>
   <button data-activity="filter" onClick={()=>go('/employees',{inbox:'pending'})}>{pending} · {info.pending}</button>
   <button data-activity="filter" onClick={()=>go('/employees',{inbox:'due'})}>{t('تذكيرات السنوية','Annual reminders')} · {info.alerts}</button>
   {!!info.other&&<button data-activity="details" onClick={()=>go('/employees',{inbox:'other'})}>{t('تنبيهات الطلبات الأخرى','Other reminders')} · {info.other}</button>}
 </>}</>;
 const matches=items.filter(i=>i.label.toLowerCase().includes(term.trim().toLowerCase()));
 const title=mode==='favorites'?manage:mode==='alerts'?bell:find;
 const star=t(has?'إزالة من المفضلة':'إضافة إلى المفضلة',has?'Remove favorite':'Add favorite');
 return <>
 <header className="workspace-header m8-head">
   {context}
   <div className="m8-tools">
   {current&&<button data-activity={has?'remove':'add'} disabled={!info||blocked||busy} title={star} aria-label={star} aria-pressed={has} onClick={()=>toggle(pathname)}>{has?'★':'☆'}</button>}
   <nav className="m8-strip" aria-label={manage}>
    {list.map(item=><button data-activity="link" key={item.id} aria-current={item.path===pathname?'page':undefined} title={item.label} disabled={blocked} onClick={()=>go(item.path)}><ShellIcon name={item.id}/><span>{item.label}</span></button>)}
   </nav>
   <button data-activity="add" disabled={blocked} title={manage} aria-label={manage} onClick={()=>setMode('favorites')}>＋</button>
   <button data-activity="search" disabled={blocked} title={find+' Ctrl+K'} aria-label={find} onClick={()=>setMode('search')}><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><kbd>Ctrl K</kbd></button>
   {info?.pending!==undefined&&<button data-activity="details" disabled={blocked} title={bell} aria-label={bell} onClick={()=>setMode('alerts')}><svg viewBox="0 0 24 24"><path d="M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zm6 3h4M12 1v2"/></svg><small>{info.pending+(info.alerts??0)+(info.other??0)}</small></button>}
   </div>{actions}
 </header>
 <dialog className="m8-dialog" aria-label={title} ref={dialog} onCancel={()=>setMode(undefined)}>
  <div className="m8-line"><strong>{title}</strong><button data-activity="close" aria-label={t('إغلاق','Close')} onClick={()=>setMode(undefined)}>×</button></div>
  {status}
  {mode==='alerts'&&shortcuts}
  {mode==='favorites'&&<>
   <p>{paths.length}/8 · {paths.length===8?limit:t('اختر صفحة أو اسحب لترتيب المفضلة.','Select a page or drag to reorder.')}</p>
   {list.map((item,i)=><div key={item.id} className="m8-line" draggable={!busy} onDragStart={()=>{drag.current=item.path}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(drag.current,i)}} onDragEnd={()=>{drag.current=''}}>
     <span>★ {item.label}</span>
     <button data-activity="previous" aria-label={t('تقديم ','Move up ')+item.label} disabled={!i||busy} onClick={()=>move(item.path,i-1)}>↑</button>
     <button data-activity="next" aria-label={t('تأخير ','Move down ')+item.label} disabled={i===list.length-1||busy} onClick={()=>move(item.path,i+1)}>↓</button>
     <button data-activity="remove" disabled={busy} onClick={()=>toggle(item.path)}>{t('إزالة','Remove')}</button></div>)}
   {items.filter(i=>i.path!=='/'&&!paths.includes(i.path)).map(item=><button data-activity="add" key={item.id} disabled={!info||busy||paths.length>=8} onClick={()=>toggle(item.path)}>☆ {item.label}</button>)}
  </>}
  {mode==='search'&&<>
    <input type="search" maxLength={200} className="control w-full" aria-label={find} placeholder={t('صفحة أو اسم موظف أو رقمه أو مسماه','Page, name, employee number or job title')} value={term} onChange={e=>{results([]);search(e.target.value)}}/>
    {matches.map(item=><button data-activity="link" key={item.id} onClick={()=>go(item.path)}>{item.label}</button>)}
    {people.map(e=><button data-activity="details" key={e.id} onClick={()=>go('/employees',{employee:e.id})}>{ar?e.fullName:e.fullNameEn||e.fullName} · <bdi>{e.employeeNumber}</bdi></button>)}
    {!matches.length&&!people.length&&!searching&&<p>{t('لا توجد نتائج','No matches')}</p>}
  </>}
 </dialog>
 {!mode&&status}
 <Destination.Provider value={target}>
 {children(pathname==='/'&&permission&&<Dashboard {...{info,month,language,username,permissions,permission,go,write,shortcuts}} busy={busy||blocked} onMonth={v=>{if(v===month)return;set(prev=>prev&&({...prev,birthdays:undefined,posts:prev.posts?.filter(p=>p.kind!=='event'),more:false}));selectMonth(v)}}/>,target)}
 </Destination.Provider>
 </>;
}
