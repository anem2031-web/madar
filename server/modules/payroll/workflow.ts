import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {and,asc,desc,eq,inArray,sql} from 'drizzle-orm';
import {reviews as r,reviewEvents as events,matches as m,entries as b,matchEvents,slips,settlements,
 payrollReservations,numberingIssuances as numbers,payrollDrafts} from '../../../database/schema/index.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {issueNumber} from '../../core/numbering/issue.ts';
import {sqlUtc} from '../auth/repository.ts';
import type {Flow,Workflow,Stage,Reply} from '../../../shared/payroll/contracts.ts';
import {assemble,current,opened,policy,sources} from './repository.ts';
import {ensure} from './calculation.ts';
import {checkPerson,movement,reason,steps,totals,transition} from './rules.ts';
import {lockSources} from './source-guard.ts';
import {renderSlip} from './pdf.ts';

type Run=typeof payrollDrafts.$inferSelect;
type Key=Pick<Run,'id'|'revision'>;
function where(t:typeof r|typeof m|typeof b|typeof slips,k:Key){
 return and(eq(t.draftId,k.id),eq(t.revision,k.revision));
}
async function number(tx:Tx,id:string|null){
 if(!id)return null;
 const [row]=await tx.select({value:numbers.formattedNumber}).from(numbers).where(eq(numbers.id,id));
 ensure(row,'series');return row.value;
}
export async function editable(tx:Tx,run:Run){
 const [row]=await tx.select().from(r).where(where(r,run)).for('update');
 ensure(!row||['returned','withdrawn'].includes(row.state),'locked');
}
export async function flow(tx:Tx,run:Run,actor:string,detail:boolean,bankAccess:boolean):Promise<Flow>{
 const [row]=await tx.select().from(r).where(where(r,run));
 const history=detail?await tx.select({action:events.action,reason:events.reason,at:events.at,revision:events.revision})
  .from(events).where(eq(events.draftId,run.id)).orderBy(asc(events.revision),asc(events.version)):[];
 const state=(row?.state??'draft') as Stage;
 const matches:Flow['matches']=[];
 if(['approved','matching','closed'].includes(state)){
  const data=await tx.select().from(m).where(where(m,run));
  const rows=await tx.select().from(b).where(where(b,run));
  const lines=new Map((await opened(tx,run)).lines.map(l=>[l.id,l]));
  for(const {employeeId,version,state} of data){
   const items=rows.filter(e=>e.employeeId===employeeId);
   const {remaining}=totals(lines.get(employeeId)!.transfer,items);
   matches.push({employeeId,version,state,remaining,entries:bankAccess?items:[]});
  }
 }
 return {state,version:row?.version??0,number:await number(tx,row?.issuanceId??null),mine:run.actorId===actor,matches,history};
}
async function verify(tx:Tx,run:Run,secret:string){
 const draft=await opened(tx,run);
 ensure(!draft.issues&&draft.lines.length,'incomplete');
 const config=await policy(tx);ensure(config,'setup');
 const inputs=Object.fromEntries(draft.lines.map(l=>[l.id,l.input]));
 const fresh=assemble(await sources(tx,run.month),config,run.month,run.revision-1,inputs,secret);
 const sorted=(lines:typeof draft.lines)=>[...lines].sort((a,b)=>a.id.localeCompare(b.id));
 ensure(fresh.digest===run.digest&&fresh.transfer===draft.transfer&&!fresh.issues&&fresh.due===run.due&&fresh.payOn===run.payOn
  &&isDeepStrictEqual(sorted(fresh.lines),sorted(draft.lines)),'stale');
 const claims=await tx.select().from(payrollReservations).where(eq(payrollReservations.draftId,run.id));
 const expected=fresh.lines.flatMap(l=>l.adjustments);
 ensure(expected.length===claims.length&&expected.every(a=>claims.some(s=>s.settlementId===a.id&&s.revision===a.revision)),'stale');
 return draft;
}
export async function readFlow(tx:Tx,c:Workflow,actor:string,bankAccess:boolean):Promise<Reply>{
 const run=await current(tx,c.month);ensure(run&&run.revision===c.revision,'stale');
 if(c.action==='review')return {op:'review',flow:await flow(tx,run,actor,true,bankAccess)};
 const employeeId=checkPerson(c);
 const [match]=await tx.select().from(m).where(and(where(m,run),eq(m.employeeId,employeeId)));
 ensure(match?.state==='matched'&&match.version===c.matchVersion,'mismatch');
 const [slip]=await tx.select().from(slips).where(and(where(slips,run),eq(slips.employeeId,employeeId))).orderBy(desc(slips.version)).limit(1);
 ensure(slip&&['ar','en'].includes(c.language??''));
 return {op:'document',number:slip.snapshot.number,pdf:await renderSlip(slip.snapshot,c.language!)};
}
export async function writeFlow(tx:Tx,c:Workflow,actorId:string,now:Date,secret:string){
 const {action,month,revision,operationId}=c;
 ensure(operationId);
 if(action==='submit'||action==='approve')await lockSources(tx);
 const run=await current(tx,month,true);ensure(run&&run.revision===revision,'stale');
 const draftId=run.id,key={draftId,revision},stamp={actorId,at:sqlUtc(now)};
 const [row]=await tx.select().from(r).where(where(r,run)).for('update');
 ensure((row?.version??0)===c.version,'stale');
 const previous=row?.state??'draft',version=c.version+1,note=reason(c);
 const issue=(prefix:'Slp'|'Pay'|'Set',targetId:string)=>issueNumber(tx,{actorId,now,operationId,prefix,targetId,
  payloadHash:createHash('sha256').update(JSON.stringify(c)).digest()});
 if(Object.hasOwn(steps,action)){
  const state=transition(previous as Stage,action as keyof typeof steps,run.actorId===actorId);
  let issuanceId=row?.issuanceId;
  if(action==='submit'){
   await verify(tx,run,secret);
   await tx.insert(r).values({...key,maker:run.actorId,digest:run.digest,policyRevision:run.policyRevision,
    due:run.due,payOn:run.payOn,summary:run.summary,state,version});
  }else{
   ensure(row&&row.maker===run.actorId&&row.digest===run.digest,'stale');
   if(action==='approve'){
    const draft=await verify(tx,run,secret);
    await tx.insert(m).values(draft.lines.map(l=>({...key,employeeId:l.id,state:'open'})));
    issuanceId=(await issue('Pay',draftId)).id;
   }
   if(action==='withdraw'){
    const prior=await tx.select().from(b).where(where(b,run)).limit(1).for('update');
    ensure(!prior.length,'locked');
   }
   if(action==='close'){
    const all=await tx.select().from(m).where(where(m,run)).for('update');
    const bank=await tx.select().from(b).where(where(b,run)).for('update');
    const draft=await opened(tx,run);
    ensure(all.length===draft.lines.length&&draft.lines.every(l=>{
      const result=totals(l.transfer,bank.filter(e=>e.employeeId===l.id));
      return !result.pending&&!result.remaining&&all.some(a=>a.employeeId===l.id&&a.state==='matched');
    })&&draft.lines.reduce((s,l)=>s+l.transfer,0)===run.summary.transfer,'mismatch');
   }
   await tx.update(r).set({state,version,issuanceId}).where(where(r,run));
  }
  await tx.insert(events).values({...key,...stamp,action,state,previous,version,reason:note});
  return draftId;
 }
 const closedReturn=row?.state==='closed'&&action==='recordReturn';
 ensure(row?.state==='matching'||closedReturn,'locked');
 if(c.batchRows!==undefined){
  ensure(action==='record'&&!closedReturn&&Array.isArray(c.batchRows)&&c.batchRows.length>0&&c.checked===true);
  const bank=c.bank;
  ensure(bank?.state==='success'&&typeof bank.batch==='string'&&bank.batch.trim(),'evidenceRequired');
  const lines=new Map((await opened(tx,run)).lines.map(l=>[l.id,l]));
  ensure(c.batchRows.length<=lines.size);
  const people=await tx.select().from(m).where(where(m,run)).orderBy(asc(m.employeeId)).for('update');
  const past=await tx.select().from(b).where(where(b,run)).for('update');
  const seen=new Set<string>(),refs=new Set<string>();
  const additions=c.batchRows.map(item=>{
   const {employeeId,matchVersion,amount,lineKey}=item;
   const match=people.find(x=>x.employeeId===employeeId);
   ensure(!seen.has(employeeId)&&match?.state==='open'&&match.version===matchVersion,'stale');
   seen.add(employeeId);
   const transfer=lines.get(employeeId)!.transfer;
   const prior=past.filter(x=>x.employeeId===employeeId);
   ensure(amount===totals(transfer,prior).remaining,'mismatch');
   const entry=movement({...c,bank:{...bank,amount,lineKey}},prior,transfer,new Date(now.getTime()+10800000).toISOString().slice(0,10));
   ensure(!refs.has(entry.lineKey),'duplicate');refs.add(entry.lineKey);
   return {...key,employeeId,...entry};
  });
  await tx.insert(b).values(additions);
  await tx.insert(matchEvents).values(additions.map(({employeeId,id})=>({...key,employeeId,...stamp,id:randomUUID(),
    entryId:id,version:people.find(x=>x.employeeId===employeeId)!.version+1,action,state:'open',previous:'open',reason:note})));
  await tx.update(m).set({version:sql`${m.version}+1`}).where(and(where(m,run),inArray(m.employeeId,[...seen])));
  return draftId;
 }
 const employeeId=checkPerson(c),person={...key,employeeId};
 const condition=and(where(m,run),eq(m.employeeId,employeeId));
 const [match]=await tx.select().from(m).where(condition).for('update');
 ensure(match&&match.version===c.matchVersion,'stale');
 ensure(match.state!=='matched'||action==='recordReturn','locked');
 const line=(await opened(tx,run)).lines.find(l=>l.id===employeeId);ensure(line);
 const rows=await tx.select().from(b).where(and(where(b,run),eq(b.employeeId,employeeId))).for('update');
 let entryId:string|null=null,state='open';
 const next=match.version+1;
 if(action==='reconcile'){
  const {paid,returned,remaining,pending}=totals(line.transfer,rows);
  ensure(!pending,'unknownBank');ensure(remaining===0,'mismatch');
  const id=randomUUID(),runNumber=await number(tx,row.issuanceId);ensure(runNumber,'series');
  const issued=await issue('Slp',id);
  await tx.insert(slips).values({...person,...stamp,id,version:next,issuanceId:issued.id,
   snapshot:{line,month,paid,returned,run:runNumber,number:issued.formattedNumber}});
  state='matched';
 }else{
  ensure(['record','confirm','recordReturn'].includes(action));
  const item=movement(c,rows,line.transfer,new Date(now.getTime()+10800000).toISOString().slice(0,10));
  entryId=item.id;
  if(action==='confirm'){
   const prior=rows.find(e=>e.id===item.id)!;
   await tx.update(b).set({state:item.state,date:item.date,version:prior.version+1}).where(eq(b.id,item.id));
  }else await tx.insert(b).values({...person,...item});
  const result=totals(line.transfer,[...rows.filter(e=>e.id!==item.id),item]);
  state=result.pending?'pending':result.remaining<0?'excess':'open';
  if(closedReturn){
   ensure(item.date&&match.state==='matched','locked');
   const settlement=await issue('Set',item.id);
   await tx.insert(settlements).values({id:item.id,employeeId,issuanceId:settlement.id,unit:'sar',state:'pending',
     numerator:String(-item.amount),denominator:'100',start:item.date,end:item.date,revision:1,createdAt:stamp.at});
   state='matched';
  }
 }
 await tx.update(m).set({state,version:next}).where(condition);
 await tx.insert(matchEvents).values({...person,...stamp,entryId,id:randomUUID(),state,version:next,previous:match.state,action,reason:note});
 return draftId;
}
