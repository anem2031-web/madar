import {useEffect,useRef,useState} from 'react';
import {fileRights,fileTypes,maxBytes,maxFiles,type Format,type FileCommand,type FileInfo} from '../../../../shared/annual-leave/files.ts';
import type {Language} from '../../i18n/locale.ts';
import type {AccessFailureHandlers} from '../auth/access-failures.ts';
import {trpc} from '../../lib/trpc.ts';
import {readRequestFailure} from '../../lib/request-failure.ts';
import ar from '../../../../shared/i18n/ar/annual-leave.ts';
import en from '../../../../shared/i18n/en/annual-leave.ts';

type Props={other?:boolean;employeeId:string;requestId?:string;language:Language;permissions:readonly string[];
  accessHandlers:AccessFailureHandlers;files:FileInfo[];append:boolean;update:(items:FileInfo[])=>void;
  lock:(value:boolean)=>void};
function encode(file:File){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=reader.onabort=()=>reject(new Error('read'));
    reader.readAsDataURL(file);
  });
}
export function Attachments({other,employeeId,requestId,language,permissions,accessHandlers,files,append,update,lock}:Props){
  const t=language==='ar'?ar:en;
  const [message,setMessage]=useState<keyof typeof ar>(),[preview,setPreview]=useState<{url:string;format:Format}>();
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url)},[preview]);
  useEffect(()=>()=>{active.current?.abort()},[]);
  async function run(item:FileInfo|File,action:'upload'|'view'|'download'){
    if(active.current)return;
    const ctrl=new AbortController();
    active.current=ctrl;lock(true);setMessage('fileBusy');setPreview(undefined);
    const timer=setTimeout(()=>ctrl.abort(),90000);
    try{
      let cmd:FileCommand;
      if(item instanceof File){
        const ext=item.name.split('.').pop()?.toLowerCase();
        const format=(ext==='jpeg'?'jpg':ext) as Format;
        if(!Object.hasOwn(fileTypes,format)||item.size===0||item.size>maxBytes||
          (item.type&&fileTypes[format]!==item.type)){setMessage('badFile');return}
        cmd={other,kind:'upload',employeeId,requestId,operationId:crypto.randomUUID(),format,data:await encode(item)};
      }else{
        if(action==='upload'||!requestId)return;
        cmd={other,kind:action,employeeId,requestId,fileId:item.id};
      }
      const result=await trpc.leaveConfig.file.mutate(cmd,{signal:ctrl.signal});
      ctrl.signal.throwIfAborted();
      if(!result.ok){setMessage('fileFailed');return}
      const r=result.value;
      if(r.kind==='error'){setMessage(r.issue);return}
      if(action==='upload'){
        update([...files,r.file]);setMessage(requestId?'fileSaved':'fileReady');return;
      }
      if(!r.data)throw Error('empty');
      const bytes=Uint8Array.from(atob(r.data),x=>x.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([bytes],{type:fileTypes[r.file.format]}));
      setMessage(undefined);
      if(action==='view'){setPreview({url,format:r.file.format});return}
      const anchor=document.createElement('a');
      anchor.href=url;anchor.download='leave-'+r.file.id+'.'+r.file.format;
      anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(error){
      const known=new Set(['AUTH_REQUIRED','AUTH_FORBIDDEN','AUTH_CSRF']);
      const failure=readRequestFailure(error,known,'failed',false);
      if(failure.code==='AUTH_FORBIDDEN')accessHandlers.onActionForbidden();
      else if(known.has(failure.code))accessHandlers.onSessionInvalid();
      else setMessage('fileFailed');
    }finally{clearTimeout(timer);active.current=null;lock(false)}
  }
  const upload=append&&permissions.includes(fileRights.upload)&&files.length<maxFiles;
  if(!files.length&&!upload&&!message)return null;
  return <div className="grid min-w-0 gap-2">
    {upload&&<label className="grid min-w-0 gap-1">{t.fileAdd}
      <small>{t.fileHint}</small>
      <input type="file" className="control w-full min-w-0" data-activity="file_upload" accept=".pdf,.jpg,.jpeg,.png"
        onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void run(f,'upload')}}/>
    </label>}
    {files.map((file,i)=><div key={file.id} className="flex flex-wrap items-center gap-2">
      <bdi>{i+1} · {file.format.toUpperCase()} · {Math.ceil(file.size/1024)} KB</bdi>
      {!requestId?<button data-activity="back" type="button" className="control"
        onClick={()=>{update(files.filter(f=>f.id!==file.id));setMessage(undefined)}}>{t.fileRemove}</button>:
        (['view','download'] as const).map(action=>permissions.includes(fileRights[action])&&
          <button data-activity={action==='view'?'file_view':'file_download'} key={action} type="button" className="control"
            onClick={()=>run(file,action)}>{action==='view'?t.fileShow:t.fileGet}</button>)}
    </div>)}
    {message&&<p role="status">{t[message]}</p>}
    {preview&&<div className="grid min-w-0 gap-2">
      <button data-activity="back" type="button" className="control" onClick={()=>setPreview(undefined)}>{t.fileClose}</button>
      {preview.format==='pdf'?<iframe className="h-96 w-full" title={t.fileShow} src={preview.url+'#toolbar=0'}/>:
        <img className="max-h-96 max-w-full" alt={t.fileShow} src={preview.url}/>}
    </div>}
  </div>;
}
