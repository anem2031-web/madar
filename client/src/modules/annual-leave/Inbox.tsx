import {useContext} from 'react';
import {Destination} from '../../app/layouts/destination.ts';
import {Operations} from './Operations.tsx';
import {useEffect,useState} from 'react';
import {inboxFilters,type Filter,type InboxQuery,type InboxPage} from '../../../../shared/annual-leave/inbox.ts';
import type {Language} from '../../i18n/locale.ts';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import type {EmployeeForeground} from '../employees/useEmployees.ts';
import {Requests} from './Requests.tsx';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import ar from '../../../../shared/i18n/ar/annual-leave.ts';
import en from '../../../../shared/i18n/en/annual-leave.ts';

const initial:InboxQuery={page:0,search:'',filter:'all'};
const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
type Props={language:Language;permissions:readonly string[];accessHandlers:AccessFailureHandlers;
  foregroundActions:EmployeeForeground;disabled:boolean};
export function Inbox({language,permissions,accessHandlers,foregroundActions,disabled}:Props){
  const t=language==='ar'?ar:en;
  const target=useContext(Destination);
  const [query,setQuery]=useState<InboxQuery>(()=>({...initial,filter:target.inbox==='other'?'all':target.inbox??'all'})),[search,setSearch]=useState('');
  const [page,setPage]=useState<InboxPage>(),[opened,open]=useState(!!target.inbox&&target.inbox!=='other'),[id,focus]=useState('');
  const [failed,fail]=useState(false),[saved,save]=useState('');
  useEffect(()=>{
    const ctrl=new AbortController();
    const load=async()=>{
      try{
        const response=await trpc.leaveConfig.inbox.mutate(query,{signal:ctrl.signal});
        if(ctrl.signal.aborted)return;
        if(!response.ok){fail(true);return}
        setPage(response.value);fail(false);
      }catch(error){
        if(ctrl.signal.aborted)return;
        setPage(undefined);fail(true);
        const f=readRequestFailure(error,known,'failed',false);
        if(f.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();
        else if(known.has(f.code))accessHandlers.onSessionInvalid();
      }
    };
    void load();
    const timer=setInterval(()=>{if(!document.hidden&&!id&&!disabled)void load()},60000);
    return ()=>{ctrl.abort();clearInterval(timer)};
  },[query,id,disabled]);
  function change(filter:Filter,page=0,term=search){
    focus('');fail(false);setPage(undefined);setQuery({filter,page,search:term});
  }
  return <fieldset disabled={disabled} className="my-4 grid min-w-0 gap-3 rounded-xl border border-line p-4">
    <div className="flex flex-wrap gap-2">
      <button data-activity="annual_requests" type="button" className="control font-bold" aria-expanded={opened}
        onClick={()=>{open(!opened);focus('')}}>{t.inbox}</button>
      {!!page?.alerts&&<button data-activity="filter" type="button" className="control" onClick={()=>{
        open(true);setSearch('');change('due',0,'')}}>{t.due} ({page.alerts})</button>}
    </div>
    {!!page?.otherAlerts&&<Operations openDue={target.inbox==='other'} alerts={page.otherAlerts} {...{language,permissions,accessHandlers,foregroundActions,disabled}}/>}
    {opened&&<>
      <form className="flex min-w-0 flex-wrap gap-2" onSubmit={e=>{e.preventDefault();change(query.filter)}}>
        <input className="control min-w-0 flex-1" maxLength={100} aria-label={t.queueSearch} placeholder={t.queueSearch}
          value={search} onChange={e=>setSearch(e.target.value)}/>
        <select className="control max-w-full" aria-label={t.inbox} value={query.filter}
          onChange={e=>change(e.target.value as Filter)}>
          {inboxFilters.map(f=><option key={f} value={f}>{t[f==='pending'?'waiting':f]}</option>)}
        </select>
        <button data-activity="search" type="submit" className="control">{t.find}</button>
      </form>
      {failed&&<p role="alert">{t.failed}</p>}
      {saved&&<p role="status">{t.saved} <bdi>{saved}</bdi></p>}
      {page&&!page.items.length&&<p>{t.noneFound}</p>}
      {page?.items.map(r=><article key={r.id} className="grid min-w-0 gap-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="break-words">{language==='en'&&r.nameEn||r.name} · <bdi>{r.employeeNumber}</bdi></strong>
          <bdi>{r.number}</bdi><span>{t[r.state==='pending'?'waiting':r.state]}</span>
          <bdi>{r.start} – {r.end}</bdi>
          <button data-activity="details" type="button" className="control" aria-expanded={id===r.id}
            onClick={()=>focus(id===r.id?'':r.id)}>{id===r.id?t.cancel:t.openItem}</button>
        </div>
        {r.alert&&<p role="status">{r.alert==='due'?t.dueNow:t.expired} · <bdi>{r.deadline}</bdi></p>}
        {id===r.id&&<Requests focusId={id} employeeId={r.employeeId} start={r.start} end={r.end} today={page.today??''}
          {...{language,permissions,accessHandlers,foregroundActions}} onSaved={n=>{save(n);change(query.filter,0,query.search)}}/>}
      </article>)}
      <div className="flex flex-wrap gap-2">
        <button data-activity="previous" type="button" className="control" disabled={!query.page}
          onClick={()=>change(query.filter,query.page-1,query.search)}>{t.previous}</button>
        <button data-activity="next" type="button" className="control" disabled={!page?.more}
          onClick={()=>change(query.filter,query.page+1,query.search)}>{t.next}</button>
      </div>
    </>}
  </fieldset>;
}
