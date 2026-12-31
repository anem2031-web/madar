import {shiftDate} from '../../core/operational-day/index.ts';
import {accruals,opening,stop,type Inputs,type Portion} from './engine.ts';
import {Days,zero} from './math.ts';
export type Entry=Portion & {kind:string;part:number};
export function openingEntries(s:Inputs):Entry[]{
  const {initial,from}=opening(s);
  const sources=s.opening.sources.length?s.opening.sources:[{year:'opening',amount:initial.text()}];
  const through=s.opening.through??s.joined;
  const entries=sources.map(({year,amount},part)=>({year,amount:Days.decimal(amount),part,from:through,through,
    effective:from,kind:'opening',source:'opening'}));
  if(sum(entries).add(initial.scale(-1)).n!==0n)stop('opening');
  return entries;
}
export const sum=(entries:Portion[])=>entries.reduce((total,e)=>total.add(e.amount),zero);
// Apply scheduled advances only against credits earned in their own service year.
export function activeEntries(entries:Entry[],asOf:string){
  const active=entries.filter(e=>e.effective<=asOf&&e.kind!=='opening');
  const credits=new Map<string,Days>();
  for(const e of active)if(e.kind==='monthly')credits.set(e.year,(credits.get(e.year)??zero).add(e.amount));
  return active.map(e=>{
    if(e.kind!=='advance')return e;
    const remaining=credits.get(e.year)??zero;
    const net=remaining.add(e.amount);
    credits.set(e.year,net.n<0n?zero:net);
    return net.n<0n?{...e,amount:remaining.scale(-1)}:e;
  });
}
export function statement(s:Inputs,entries:Entry[],asOf:string,projected:Entry[]=[]){
  const o=opening(s);
  if(asOf<o.from)stop('opening');
  const recorded=entries.filter(e=>e.kind==='opening');
  if(recorded.length){
    const expected=openingEntries(s);
    if(recorded.length!==expected.length||expected.some(x=>!recorded.some(r=>r.part===x.part&&r.year===x.year&&
      r.through===x.through&&r.amount.add(x.amount.scale(-1)).n===0n)))stop('settlement');
  }
  if(!recorded.length&&entries.length)stop('settlement');
  if(!recorded.length)openingEntries(s);
  const active=activeEntries([...entries,...projected],asOf);
  return o.net.add(sum(active));
}
// The oldest unposted period is the only starting point. Existing credits
// stay with their source year when the employee anniversary passes.
export function due(s:Inputs,entries:Entry[],asOf:string):Entry[]{
  const {from}=opening(s);
  const posted=entries.filter(e=>e.kind==='monthly');
  const rows=accruals(s,from,shiftDate(asOf,-1));
  const parts=new Map<string,number>();
  const out:Entry[]=[];
  const existing=new Map(posted.map(e=>[e.source+'/'+e.part,e]));
  for(const row of rows){
    const part=parts.get(row.source)??0;
    parts.set(row.source,part+1);
    const key=row.source+'/'+part,old=existing.get(key);
    if(old){
      if(old.from!==row.from||old.through!==row.through||old.year!==row.year||old.amount.add(row.amount.scale(-1)).n)stop('settlement');
      existing.delete(key);
    }else out.push({...row,kind:'monthly',part});
  }
  if([...existing.values()].some(e=>e.effective<=asOf))stop('settlement');
  return out;
}
