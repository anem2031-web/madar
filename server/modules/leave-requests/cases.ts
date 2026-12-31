import {randomUUID} from 'node:crypto';
import {isRequestId} from '../../../shared/errors/contracts.ts';
import {claimFiles} from './files.ts';
import {eq,and,desc,inArray,sql,or,lte,gte,lt} from 'drizzle-orm';
import {cases,caseLog,leaveFiles,settlements,operationalDayVersions as time,employees} from '../../../database/schema/index.ts';
import {permits,decisions,types,isAbsence,type Data,type Write,type Decision,type CaseData,type CaseRow} from '../../../shared/annual-leave/operations.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import {fileRights,maxFiles,type Format} from '../../../shared/annual-leave/files.ts';
import {activePolicy} from '../../../shared/leave-configuration/contracts.ts';
import {issueNumber} from '../../core/numbering/issue.ts';
import {writeInputHash} from '../../core/write-operations/service.ts';
import {dayWindow,shiftDate,monthBounds} from '../../core/operational-day/index.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import {hasPermission as can} from '../../core/permissions/guard.ts';
import type {AuthUser} from '../auth/store.ts';
import {sqlUtc} from '../auth/repository.ts';
import {snapshot} from '../annual-leave/repository.ts';
import {valid,dayInfo} from '../annual-leave/engine.ts';
import {leaveTransaction} from '../employees/leave-repository.ts';
import {adjust} from './adjustment.ts';
import {approval,check,fileRight,note,overage,settings} from './operation-rules.ts';
import {eligible,candidates,required} from './routing.ts';
import {reminder} from './follow-up.ts';
type Row=typeof cases.$inferSelect;
type Context=Awaited<ReturnType<typeof snapshot>>;
import {active,editable} from './follow-up.ts';
export function allowed(u:AuthUser,r:Row,d:Decision,today:string|null){
  if(!active(r))return false;
  if(d==='withdraw')return editable(u,r)&&can(u,permits.withdrawCase);
  if(d==='resubmit')return editable(u,r)&&r.state==='returned'&&!!today&&!!r.deadline&&today<=r.deadline;
  if(r.data.setting&&r.data.setting.roleId!==u.roleId)return false;
  if(d==='extend')return r.state==='returned'&&can(u,permits.extend)&&can(u,approval(r.data.kind));
  if(r.state!=='pending'||!can(u,approval(r.data.kind)))return false;
  return d==='approve'||(d==='return'?can(u,permits.returnCase):can(u,permits.refuse));
}
async function route(tx:Tx,r:Row,x:Context,u:AuthUser,decision:boolean){
  const original=x.requests.find(a=>a.request.id===r.annualId);
  const pinned=original&&x.routing?.options.scope!=='pending'?original.step:null;
  const roleId=r.data.setting?.roleId??pinned?.roleId??x.routing?.approverRole;
  check(roleId,'routing');
  const people=await candidates(tx,true,[...required,approval(r.data.kind)]);
  const pool=eligible(people,{roleId,backupId:r.data.setting?null:pinned?pinned.backupId:x.routing?.approverBackup??null},r.employeeId);
  check(pool.length,'noApprover');
  if(decision)check(pool.some(p=>p.id===u.id),'blocked');
}
export function interval(start:string,from:string,to:string,window:{start:string;end:string}){
  const stamp=(v:string)=>{
    check(typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v));
    const at=Date.parse(start+'T'+v+':00+03:00');
    return at<Date.parse(window.start)?at+86400000:at;
  };
  // Only the end can refer to the following day's matching boundary.
  const a=stamp(from),end=stamp(to);
  const b=end===Date.parse(window.start)&&a>end?end+86400000:end;
  check(b>a&&b<=Date.parse(window.end),'gap');return {a,b};
}
async function calculate(tx:Tx,r:Row,x:Context,all:Row[],u:AuthUser,now:Date,operationId:string,approve:boolean,filing:boolean){
  const {s}=x,{start,data:d}=r,end=d.end;
  if(r.annualId)r.end=end;
  check(valid(start)&&valid(end)&&start<=end&&start>=s.joined&&(Date.parse(end)-Date.parse(start))/86400000<366,'dates');
  if(r.action!=='new'){
    check(r.action==='cancel'?s.routing?.allowCancellation:s.routing?.allowChange,'routing');
    const original=all.find(a=>a.id===r.parentId);
    if(!r.annualId)check(original?.state==='approved'&&original.revision===r.base,'stale');
  }
  if(filing&&start<s.today){
    check(can(u,rights.retroactive)&&s.routing?.retro&&s.routing.retro!=='never','retro');
    if(s.routing.retro==='limited'){
      check(s.routing.retroDays&&s.routing.retroCount,'routing');
      let count=0;
      for(let day=shiftDate(end,1);day<=s.today;day=shiftDate(day,1)){
        if(s.routing.retroCount==='working'){const v=dayInfo(s,day,false);if(v.rest||v.holiday)continue}
        check(++count<=s.routing.retroDays,'retro');
      }
    }
  }
  if(r.annualId){
    const calc=await adjust(tx,x,r,u,now,operationId,approve);
    d.quantity=calc.days;d.extension=calc.extension;
  }
  if(r.action==='cancel')return;
  const through=shiftDate(end,d.extension);
  check(!x.requests.some(({request:a,step})=>a.id!==r.annualId&&a.start<=through&&shiftDate(a.end,step.calculation.extension)>=start),'overlap');
  const others=all.filter(a=>a.id!==r.id&&a.id!==r.parentId&&(active(a)||(a.action==='new'&&a.state==='approved')));
  const overlaps=others.filter(a=>a.start<=through&&a.end>=start);
  if(d.kind!=='permit')check(!overlaps.length,'overlap');
  if(r.annualId)return;
  const o=d.setting;check(o,'policy');
  d.dates=[];
  for(let day=start;day<=end;day=shiftDate(day,1)){
    const v=dayInfo(s,day);
    if((!isAbsence(d.kind)&&d.kind!=='permit')||(!v.rest&&!v.holiday))d.dates.push(day);
  }
  check(d.dates.length,'restDay');
  if(d.kind==='permit'){
    check(start===end,'dates');
    const clocks=await tx.select().from(time).orderBy(desc(time.effectiveDate),desc(time.revision));
    const clock=clocks.find(v=>v.effectiveDate<=start);check(clock,'clock');
    const previous=clocks.find(v=>v.effectiveDate<start);
    const window=dayWindow(start,previous?.startMinute??null,clock.startMinute,clock.endMinute);
    const {a,b}=interval(start,d.from,d.to,window);
    for(const row of overlaps){
      check(row.data.kind==='permit','overlap');
      const old=interval(start,row.data.from,row.data.to,window);
      check(b<=old.a||a>=old.b,'overlap');
    }
    const {first,last}=monthBounds(clock.calendarKind,start);
    const used=others.filter(v=>v.data.kind==='permit'&&v.start>=first&&v.start<=last);
    d.month=first;d.quantity=(b-a)/60000;
    d.excess=overage(o,d.quantity,used.reduce((n,v)=>n+v.data.quantity,0),used.length);
    check(!d.excess||o.mode!=='block','limit');
    d.charge=o.mode==='refer'?d.excess:0;
  }else{
    d.quantity=d.dates.length;
    check(!o.maximum||d.quantity<=o.maximum,'limit');
    if(d.kind==='unpaid'||d.kind==='partial')check(note(d.reference),'agreement');
    d.charge=Math.round(d.quantity*(100-Number(o.percent))*100)/10000;
  }
}
async function refer(tx:Tx,r:Row,prior:Row|undefined,u:AuthUser,now:Date,operationId:string){
  const oldId=prior?.settlementId;
  const amount=r.action==='cancel'?0:r.data.charge;
  let n=Math.round(amount*10000);
  if(oldId){
    const [old]=await tx.select().from(settlements).where(eq(settlements.id,oldId)).for('update');
    check(old&&old.employeeId===r.employeeId,'stale');
    n-=Math.round(prior!.data.charge*10000);
    if(old.state==='pending'){
      n+=Number(old.numerator);
      await tx.update(settlements).set({numerator:String(n),state:n?'pending':'closed',revision:old.revision+1,
        start:r.start,end:r.end}).where(eq(settlements.id,old.id));
      return old.id;
    }
    if(!n)return old.id;
  }
  if(!n)return null;
  const id=randomUUID(),actorId=u.id;
  const issue=await issueNumber(tx,{prefix:'Set',actorId,operationId,now,targetId:id,
    payloadHash:writeInputHash('settlements.issue',{caseId:r.id,n})});
  await tx.insert(settlements).values({id,employeeId:r.employeeId,issuanceId:issue.id,start:r.start,end:r.end,
    unit:r.data.kind==='permit'?'minutes':'days',state:'pending',createdAt:sqlUtc(now),numerator:String(n),denominator:'10000'});
  return id;
}
export async function writeCase(tx:Tx,u:AuthUser,c:Extract<Write,{op:'file'|'decide'}>,now:Date,secret:string){
  const actorId=u.id,at=sqlUtc(now);
  const employeeId=c.op==='file'?c.input.employeeId:(await tx.select({id:cases.employeeId}).from(cases).where(eq(cases.id,c.id)))[0]?.id;
  check(employeeId,'stale');
  const x=await snapshot(tx,employeeId,now,secret,true),today=x.clock.day;
  check(today,'gap');
  const all=await tx.select().from(cases).where(eq(cases.employeeId,employeeId)).for('update');
  const log=async(r:Row,action:string,message:string)=>tx.insert(caseLog).values({caseId:r.id,revision:r.revision,actorId,at,
    action,detail:{state:r.state,note:message,data:r.data,deadline:r.deadline}});
  if(c.op==='file'){
    const f=c.input,{kind,action}=f;
    check(['new','amend','cancel'].includes(action)&&note(f.reason)&&(f.reference===''||note(f.reference)));
    check(kind==='annual'||types.includes(kind));
    check(can(u,fileRight(kind))&&(action==='new'||can(u,permits[action])),'blocked');
    const annual=kind==='annual',child=action!=='new';
    check(!annual||child);
    const original=annual?x.requests.find(a=>a.request.id===f.parent):undefined;
    const parent=child&&!annual?all.find(a=>a.id===f.parent&&a.action==='new'&&a.data.kind===kind):undefined;
    const old=original?.request??parent;
    const siblings=child?all.filter(a=>a.parentId===f.parent||a.annualId===f.parent):[];
    if(child){
      check(isRequestId(f.parent));
      check(f.parent&&old?.state==='approved'&&old.revision===f.revision,'stale');
      check(!siblings.some(active),'pendingChild');
    }else check(f.parent===null);
    const setting=annual?null:parent?.data.setting??(await settings(tx,true)).find(o=>o.kind===kind&&o.enabled);
    check(annual||setting&&setting.revision===f.settingRevision,'stale');
    const start=action==='cancel'?old!.start:f.start,end=action==='cancel'?old!.end:f.end;
    const data:CaseData={kind,setting:setting??null,start,end,reason:f.reason.trim(),reference:f.reference.trim(),
      from:kind==='permit'?f.from:'',to:kind==='permit'?f.to:'',quantity:0,excess:0,charge:0,extension:0,month:'',dates:[]};
    const id=randomUUID();
    const row:Row={id,actorId,employeeId,at,annualId:original?.request.id??null,parentId:parent?.id??null,action,revision:1,
      base:old?.revision??0,state:'pending',data,deadline:null,reminder:null,start,end,settlementId:null,issuanceId:null,number:''};
    const ids=f.fileIds??[];
    check(Array.isArray(ids)&&ids.length<=maxFiles&&ids.every(isRequestId)&&new Set(ids).size===ids.length);
    if(annual&&action==='amend'){
      const mode=activePolicy(x.s.policies,start)?.rules.evidence;
      check(mode!=='submission'||ids.length,'evidence');
      check(mode!=='none'||!ids.length,'noFiles');
    }
    await route(tx,row,x,u,false);
    await calculate(tx,row,x,all,u,now,c.operationId,false,true);
    if(row.annualId&&row.data.extension)row.end=shiftDate(row.end,row.data.extension);
    if(child)row.number=(original?.number??parent!.number)+'-'+String(siblings.length+1).padStart(2,'0');
    else{
      const issuance=await issueNumber(tx,{prefix:'Lev',actorId,operationId:c.operationId,now,targetId:id,
        payloadHash:writeInputHash('leave_requests.issue',{id,employeeId,start,end})});
      row.issuanceId=issuance.id;row.number=issuance.formattedNumber;
    }
    await tx.insert(cases).values(row);
    await claimFiles(tx,u,employeeId,ids,now,id,true);
    await log(row,action,'');
    return {id,number:row.number};
  }
  const r=all.find(a=>a.id===c.id),action=c.decision;
  check(r&&r.revision===c.revision,'stale');
  check(allowed(u,r,action,today),'blocked');
  check((c.reason===''&&['approve','resubmit'].includes(action))||note(c.reason),'noteRequired');
  if(['approve','reject','return','extend'].includes(action))await route(tx,r,x,u,true);
  if(action==='approve'||action==='resubmit'){
    const previous=JSON.stringify([r.data.quantity,r.data.charge,r.data.excess,r.data.dates]);
    if(action==='approve'&&r.action!=='cancel'&&(r.data.setting?.proof||
      (r.annualId&&['approval','submission'].includes(activePolicy(x.s.policies,r.start)?.rules.evidence??'')))){
      check(can(u,fileRights.view),'blocked');
      check((await tx.select({id:leaveFiles.id}).from(leaveFiles).where(eq(leaveFiles.caseId,r.id)).for('update')).length,'evidence');
    }
    await calculate(tx,r,x,all,u,now,c.operationId,action==='approve',false);
    if(r.annualId)r.end=shiftDate(r.data.end,r.data.extension);
    if(action==='approve'){
      check(previous===JSON.stringify([r.data.quantity,r.data.charge,r.data.excess,r.data.dates]),'stale');
      const parent=all.find(a=>a.id===r.parentId);
      if(!r.annualId)r.settlementId=await refer(tx,r,parent,u,now,c.operationId);
      if(parent){
        parent.revision++;
        if(r.action==='cancel')parent.state='cancelled';
        else Object.assign(parent,{data:r.data,start:r.start,end:r.end});
        parent.settlementId=r.settlementId;
        await tx.update(cases).set({revision:parent.revision,state:parent.state,start:parent.start,end:parent.end,
          data:parent.data,settlementId:r.settlementId}).where(eq(cases.id,parent.id));
        await log(parent,r.action,r.number);
      }
    }
  }
  if(action==='extend'||action==='return'){
    const cfg=x.s.routing;check(cfg?.completionDays&&cfg.reminderDays!==undefined,'followUp');
    const deadline=action==='extend'?c.deadline:shiftDate(today,cfg.completionDays);
    check(valid(deadline)&&deadline>today&&(!r.deadline||deadline>r.deadline),'dates');
    r.deadline=deadline;r.reminder=shiftDate(deadline,-cfg.reminderDays);
  }else r.reminder=r.deadline=null;
  r.state=({approve:'approved',reject:'rejected',return:'returned',extend:'returned',withdraw:'withdrawn',resubmit:'pending'} as const)[action];
  r.revision++;
  await tx.update(cases).set({data:r.data,end:r.end,revision:r.revision,state:r.state,deadline:r.deadline,reminder:r.reminder,settlementId:r.settlementId}).where(eq(cases.id,r.id));
  await log(r,action,c.reason.trim());return {id:r.id,number:r.number};
}
export function caseDue(u:AuthUser,today:string|null){
  return today?and(eq(cases.state,'returned'),or(and(eq(cases.actorId,u.id),lte(cases.reminder,today),gte(cases.deadline,today)),
    u.roleCode==='hr'?lt(cases.deadline,today):undefined)):sql`false`;
}
export async function readCases(tx:Tx,u:AuthUser,page:number,employeeId?:string,dueOnly=false):Promise<Data>{
  const today=(await leaveTransaction(tx).leaveClock(new Date())).day;
  const rows=await tx.select({r:cases,name:employees.fullName,detail:caseLog.detail}).from(cases)
    .innerJoin(employees,eq(employees.id,cases.employeeId)).innerJoin(caseLog,and(eq(caseLog.caseId,cases.id),eq(caseLog.revision,cases.revision)))
    .where(and(employeeId?eq(cases.employeeId,employeeId):undefined,dueOnly?caseDue(u,today):undefined)).orderBy(desc(cases.at),desc(cases.id)).limit(26).offset(page*25);
  const items=rows.slice(0,25);
  const files=items.length&&(can(u,fileRights.view)||can(u,fileRights.download))?await tx.select({id:leaveFiles.id,caseId:leaveFiles.caseId,
    size:leaveFiles.size,format:leaveFiles.format}).from(leaveFiles).where(inArray(leaveFiles.caseId,items.map(i=>i.r.id))):[];
  const result:CaseRow[]=items.map(({r,name,detail})=>({
    proof:!!r.data.setting?.proof,id:r.id,number:r.number,employeeId:r.employeeId,employee:name,action:r.action,state:r.state,revision:r.revision,
    kind:r.data.kind,start:r.start,end:r.end,from:r.data.from,to:r.data.to,quantity:r.data.quantity,excess:r.data.excess,charge:r.data.charge,
    reason:r.data.reason,reference:r.data.reference,note:detail.note,deadline:r.deadline,settingRevision:r.data.setting?.revision??0,
    reminder:reminder({...r,submittedBy:r.actorId},today,u.id,u.roleCode==='hr'),
    actions:decisions.filter(a=>allowed(u,r,a,today)),
    files:files.filter(f=>f.caseId===r.id).map(f=>({id:f.id,size:f.size,format:f.format as Format})),
    append:editable(u,r)&&can(u,fileRights.upload)&&files.filter(f=>f.caseId===r.id).length<maxFiles
  }));
  return {op:'cases',rows:result,more:rows.length>25};
}
