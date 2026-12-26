import { isRequestId } from '../../../shared/errors/contracts.ts';
import { countModes, evidenceModes, routingKeys } from '../../../shared/leave-configuration/contracts.ts';
import type { Command, Problem, PreviewInput, Query, SaveInput } from '../../../shared/leave-configuration/contracts.ts';
import { minEffectiveDate, maxEffectiveDate } from '../../core/operational-day/index.ts';

export class InvalidConfiguration extends Error {
  readonly problem:Problem;
  constructor(problem:Problem) {super(problem);this.problem=problem;}
}
export function fail(problem:Problem='invalid'):never {throw new InvalidConfiguration(problem)}
function object(raw:unknown,keys:string) {
  if(!raw || typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!keys.split(' ').includes(k))) fail();
  return raw as Record<string,unknown>;
}
function text(v:unknown,n=300,optional=false) {
  if(typeof v!=='string'||v.length>n||(!optional&&!v.trim())||/[\x00-\x1f\x7f]/.test(v)) fail();
  return v.trim();
}
const integer=(v:unknown,min=1)=>typeof v==='number' && Number.isSafeInteger(v)&&v>=min&&v<=4294967295?v:fail();
const uuid=(v:unknown)=>typeof v==='string'&&isRequestId(v)?v.toLowerCase():fail();
const bool=(v:unknown)=>typeof v==='boolean'?v:fail();
const id=(v:unknown)=>v===null?null:uuid(v);
function choice<const T extends readonly string[]>(v:unknown,allowed:T):T[number]{
  if(typeof v!=='string'||!allowed.includes(v))fail();
  return v;
}
function date(v:unknown){
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d$/.test(v)||v<minEffectiveDate||v>maxEffectiveDate
    || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10)!==v)fail();
  return v;
}
export function queryInput(raw:unknown):Query{
  const q=object(raw,'section userId employeeId search before');
  const section=choice(q.section,['link','annual','routing','holidays']);
  if((section==='link')!==(q.userId!==undefined)|| (q.employeeId!==undefined&&section!=='holidays')||
    (q.search!==undefined&&section!=='link'&&section!=='holidays'))fail();
  return {section,userId:q.userId===undefined?undefined:uuid(q.userId),
    employeeId:q.employeeId===undefined?undefined:uuid(q.employeeId),search:q.search===undefined?undefined:text(q.search,100,true),
    before:q.before===undefined?undefined:integer(q.before)};
}
export function commandInput(raw:unknown):Command {
  const kind=(raw as {kind?:unknown}|null)?.kind;
  switch(kind){
    case 'link':{
      const c=object(raw,'kind userId employeeId reason');
      return {kind,userId:uuid(c.userId),employeeId:id(c.employeeId),reason:text(c.reason)};
    }
    case 'prepare':{
      const c=object(raw,'kind id definitionId rules'),r=object(c.rules,'count divisor evidence');
      return {kind,id:id(c.id),definitionId:uuid(c.definitionId),rules:{count:choice(r.count,countModes),
        divisor:choice(r.divisor,['actual','fixed30']),evidence:choice(r.evidence,evidenceModes)}};
    }
    case 'activate':{
      const c=object(raw,'kind id effective reason');
      return {kind,id:uuid(c.id),effective:date(c.effective),reason:text(c.reason,300,true)};
    }
    case 'cancel':{
      const c=object(raw,'kind id reason');
      return {kind,id:uuid(c.id),reason:text(c.reason)};
    }
    case 'routing':{
      const c=object(raw,'kind group routing');
      const group=choice(c.group,['approvals','changes','retroactive','followUp']);
      const r=object(c.routing,routingKeys[group].join(' '));
      switch(group){
        case 'approvals':return {kind,group,routing:{approverRole:uuid(r.approverRole),reviewerRole:uuid(r.reviewerRole),
          approverBackup:id(r.approverBackup),reviewerBackup:id(r.reviewerBackup),scope:choice(r.scope,['new','pending'])}};
        case 'changes':return {kind,group,routing:{allowChange:bool(r.allowChange),allowCancellation:bool(r.allowCancellation)}};
        case 'retroactive':{
          const retro=choice(r.retro,['never','limited','unlimited']);
          if(retro!=='limited'&&(r.retroDays!==null||r.retroCount!=='calendar'))fail();
          return {kind,group,routing:{retro,retroDays:retro==='limited'?integer(r.retroDays):null,retroCount:choice(r.retroCount,countModes)}};
        }
        case 'followUp':{
          const completionDays=integer(r.completionDays),reminderDays=integer(r.reminderDays);
          if(reminderDays>=completionDays)fail();
          return {kind,group,routing:{completionDays,reminderDays}};
        }
      }
    }
    case 'holiday':{
      const c=object(raw,'kind id holiday'),h=object(c.holiday,'name nameEn start end branchId');
      const start=date(h.start),end=date(h.end);
      if(start>end)fail();
      return {kind,id:id(c.id),holiday:{name:text(h.name,150),nameEn:text(h.nameEn,150),branchId:id(h.branchId),start,end}};
    }
    case 'exception':{
      const c=object(raw,'kind id exception'),e=object(c.exception,'employeeId holidayId original replacement start end reason');
      const start=date(e.start),end=e.end===null?null:date(e.end),original=date(e.original),replacement=date(e.replacement);
      if(original<start || (end&&original>end) || replacement===original)fail();
      return {kind,id:id(c.id),exception:{employeeId:uuid(e.employeeId),holidayId:uuid(e.holidayId),original,replacement,start,end,reason:text(e.reason)}};
    }
    default:return fail();
  }
}
export function previewInput(raw:unknown):PreviewInput{
  const data=object(raw,'command revision');
  return {command:commandInput(data.command),revision:integer(data.revision,0)};
}
export function saveInput(raw:unknown):SaveInput{
  const v=object(raw,'command revision token operationId currentPassword');
  const command=commandInput(v.command);
  if(typeof v.token!=='string'||!/^[a-f0-9]{64}$/.test(v.token))fail();
  if(command.kind==='link'?(typeof v.currentPassword!=='string'||!v.currentPassword||v.currentPassword.length>256):v.currentPassword!==undefined)fail();
  return {command,revision:integer(v.revision,0),token:v.token,operationId:uuid(v.operationId),currentPassword:v.currentPassword as string|undefined};
}
