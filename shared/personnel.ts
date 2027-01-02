import {validDay} from './workspace.ts';
export const labels={
 "bulk": [
  "الحركات الجماعية",
  "Bulk changes"
 ],
 "join": [
  "إجراءات المباشرة",
  "Onboarding"
 ],
 "exit": [
  "إجراءات المغادرة",
  "Offboarding"
 ],
 "confirm": [
  "بانتظار التأكيد",
  "Pending confirmation"
 ],
 "suspend": [
  "الإيقاف والاستئناف",
  "Suspensions"
 ],
 "successor": [
  "التعاقب الوظيفي",
  "Succession"
 ],
 "insurance": [
  "التأمينات الاجتماعية",
  "Social insurance"
 ],
 "residence": [
  "معاملات مقيم",
  "Residency"
 ],
 "form": [
  "نماذج الطلبات المتفرقة",
  "Request templates"
 ],
 "request": [
  "الطلبات المتفرقة",
  "Other requests"
 ],
 "discipline": [
  "الإجراءات التأديبية",
  "Disciplinary actions"
 ],
 "vacancy": [
  "الشواغر الداخلية",
  "Internal vacancies"
 ]
} as const;
export type Kind=keyof typeof labels;
export const kinds=Object.keys(labels) as Kind[];
export const stages={
 open:['مفتوح','Open'],progress:['قيد التنفيذ','In progress'],done:['مكتمل','Completed'],
 approved:['معتمد','Approved'],rejected:['مرفوض','Rejected'],closed:['مغلق','Closed'],
 resumed:['استئناف العمل','Resumed'],ready:['جاهز','Ready'],developing:['قيد التأهيل','Developing']
} as const;
export type Stage=keyof typeof stages;
export type Details={completed?:number[];owner:string;english:string;note:string;items:string[];template:string;ready:boolean};
export type Person={id:string;name:string;en:string|null;number:string;version:number;job:string;jobEn:string|null;
 branch:string;branchEn:string|null;department:string;departmentEn:string|null;status:string;joined:string;probation:number|null};
export type RecordData={id:string;kind:Kind;employee:string|null;related:string|null;title:string;start:string;due:string;
 stage:Stage;details:Details;version:number;number:string};
export type Change={id:string;version:number};
export type Entry={employee:string;related:string;title:string;start:string;due:string;details:Details;selection:Change[]};
export type Command=
 |{op:'directory'}
 |{op:'list';kind:Kind;employee?:string}
 |{op:'history';kind:Kind;id:string}
 |{op:'create';kind:Kind;operationId:string;entry:Entry}
 |{op:'decide';kind:Kind;operationId:string;id:string;version:number;stage:Stage;completed?:number[];note:string};
export type Response={people?:Person[];rows?:RecordData[];history?:{at:string;actor:string;employee:string|null;stage:Stage;note:string}[];
 number?:string;replayed?:boolean;issue?:'invalid'|'stale'|'duplicate'|'series'|'denied'|'failed'};
export function nextStages(k:Kind,s:Stage):Stage[]{
 if(s!=='open'&&s!=='progress'&&s!=='developing'&&s!=='ready')return [];
 if(k==='bulk')return [];
 if(k==='join'||k==='exit')return ['progress','done'];
 if(k==='suspend')return ['resumed'];
 if(k==='vacancy'||k==='form')return ['closed'];
 if(k==='successor')return s==='ready'?['developing','closed']:['ready','closed'];
 if(k==='confirm'||k==='discipline'||k==='request')return ['approved','rejected'];
 return s==='open'?['progress','done']:['done'];
}
export const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
export const textOk=(s:unknown,n:number)=>typeof s==='string'&&s.trim().length>0&&s.length<=n&&!/[\x00-\x08\x0b-\x1f]/.test(s);
export const needsPerson=(k:Kind)=>!['bulk','vacancy','form'].includes(k);
export function validEntry(k:Kind,e:Entry){
 if(!e||!kinds.includes(k)||!validDay(e.start)||!validDay(e.due)||e.start>e.due||!textOk(e.title,150)||!Array.isArray(e.selection))return false;
 if(needsPerson(k)?!uuid(e.employee):e.employee!=='')return false;
 if(k==='successor'?(!uuid(e.related)||e.related===e.employee):e.related!=='')return false;
 if(k==='bulk'){
   if(!e.selection.length||e.selection.length>100||e.selection.some(x=>!uuid(x?.id)||!Number.isSafeInteger(x.version)||x.version<1)
     ||new Set(e.selection.map(x=>x.id)).size!==e.selection.length)return false;
 }else if(e.selection.length)return false;
 const d=e.details;
 if(!d||!textOk(d.owner,120)||!textOk(d.note,1000)||typeof d.ready!=='boolean'||!Array.isArray(d.items)||d.items.length>20||
 d.items.some(x=>!textOk(x,150))||Object.keys(d).some(key=>!['owner','english','note','ready','items','template'].includes(key)))return false;
 if(k==='bulk'?!textOk(d.english,150):d.english!=='')return false;
 if(k==='form'&&(!['hr','system_admin'].includes(d.owner)||new Set(d.items.map(x=>x.trim())).size!==d.items.length))return false;
 if(k==='request'?!uuid(d.template):d.template!=='')return false;
 return ['form','join','exit','request'].includes(k)?d.items.length>0:!d.items.length;
}
export function validProgress(d:Details,stage:Stage,done?:number[]){
 return Array.isArray(done)&&new Set(done).size===done.length&&done.every(x=>Number.isInteger(x)&&x>=0&&x<d.items.length)&&
  (d.completed??[]).every(i=>done.includes(i))&&(stage==='done'?done.length===d.items.length:done.length<d.items.length);
}
export function overlaps(start:string,end:string,existing:{start:string;due:string}){
 return start<=existing.due&&end>=existing.start;
}
export function probationEnd(p:Pick<Person,'joined'|'probation'>){
 if(!p.probation)return '';
 const d=new Date(p.joined+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+p.probation-1);
 return Number.isNaN(d.valueOf())?'':d.toISOString().slice(0,10);
}
