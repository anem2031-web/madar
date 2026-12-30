import {maxFiles} from '../../../shared/annual-leave/files.ts';
import {Days,zero} from '../annual-leave/math.ts';
import {openingEntries,type Entry} from '../annual-leave/ledger.ts';
import {opening,valid,type Inputs} from '../annual-leave/engine.ts';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import type {Input,Operation,Failure} from '../../../shared/annual-leave/workflow.ts';
import type {Portion} from '../../../database/schema/request-workflow.ts';

export class WorkflowError extends Error{
  readonly issue:Failure;
  constructor(issue:Failure){super(issue);this.issue=issue}
}
export function fail(issue:Failure):never{throw new WorkflowError(issue)}
export const destination={submit:'pending',approve:'approved',reject:'rejected',return:'returned',
  resubmit:'pending',withdraw:'withdrawn'} as const;
export function allowed(state:string,action:Operation){
  if(state==='pending')return ['approve','reject','return','withdraw'].includes(action);
  return state==='returned'&&(action==='resubmit'||action==='withdraw');
}
export function validate(c:Input){
  if(!c||typeof c!=='object'||Array.isArray(c)||!isRequestId(c.employeeId))fail('invalid');
  const keys=['kind','employeeId'];
  if(c.kind!=='list'){
    if((c.kind!=='review'&&c.kind!=='commit')||typeof c.action!=='string'||!Object.hasOwn(destination,c.action))fail('invalid');
    keys.push('action','note');
    if(typeof c.note!=='string'||c.note.length>500||/[\x00-\x1f\x7f]/.test(c.note))fail('invalid');
    if(['return','reject','withdraw','resubmit'].includes(c.action)&&!c.note.trim())fail('noteRequired');
    if(c.action==='submit'){
      keys.push('start','end','fileIds');
      if(c.fileIds!==undefined&&(!Array.isArray(c.fileIds)||c.fileIds.length>maxFiles||
        new Set(c.fileIds).size!==c.fileIds.length||!c.fileIds.every(id=>isRequestId(id))))fail('invalid');
      if(!c.start||!c.end||!valid(c.start)||!valid(c.end)||c.end<c.start)fail('dates');
    }else{
      keys.push('id');if(!isRequestId(c.id))fail('invalid');
    }
    if(c.kind==='commit'){
      keys.push('operationId','token');
      if(!isRequestId(c.operationId)||typeof c.token!=='string'||!/^[a-f0-9]{64}$/.test(c.token))fail('invalid');
    }
  }
  if(Object.keys(c).some(k=>!keys.includes(k)))fail('invalid');
}

export function total(parts:Portion[]){
  return parts.reduce((v,p)=>v.add(new Days(BigInt(p.n),BigInt(p.d))),zero);
}
// Each hold keeps its source, so a later approval cannot spend someone else's allocation.
export function allocate(s:Inputs,entries:Entry[],others:Portion[],amount:Days):Portion[]{
  if(amount.n===0n)return [];
  const buckets=new Map<string,Days>();
  const add=(k:string,v:Days)=>buckets.set(k,(buckets.get(k)??zero).add(v));
  const initial=openingEntries(s);
  for(const e of initial)add(e.year,e.amount);
  for(const e of entries)if(e.kind!=='opening'&&e.effective<=s.today)add(e.year,e.amount);
  for(const p of others)add(p.year,new Days(-BigInt(p.n),BigInt(p.d)));
  const o=opening(s);
  let skip=o.initial.add(o.net.scale(-1));
  for(const value of buckets.values())if(value.n<0n)skip=skip.add(value.scale(-1));
  const result:Portion[]=[];
  const order=[...buckets.keys()].sort((a,b)=>a===b?0:a==='opening'?-1:b==='opening'?1:a.localeCompare(b));
  let left=amount;
  for(const year of order){
    let free=buckets.get(year)!;
    if(free.n<=0n)continue;
    if(skip.n>0n){
      free=free.add(skip.scale(-1));skip=free.n<0n?free.scale(-1):zero;
      if(free.n<=0n)continue;
    }
    const part=free.add(left.scale(-1)).n<0n?free:left;
    result.push({year,n:String(part.n),d:String(part.d)});
    left=left.add(part.scale(-1));if(!left.n)break;
  }
  if(left.n)fail('stale');
  return result;
}
