import {createHash,randomUUID} from 'node:crypto';
import {and,eq,inArray,desc,asc,or} from 'drizzle-orm';
import {personnel as cases,personnelHistory as history,employees as emp,departments,branches,users,numberingSeries as series,numberingIssuances as numbers} from '../../database/schema/index.ts';
import {validProgress,kinds,nextStages,validEntry,uuid,textOk,overlaps,type Command,type Response,type Stage} from '../../shared/personnel.ts';
import {permissionCodes} from '../../shared/permissions/catalog.ts';
import type {Result} from '../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection,DatabaseTransaction as Tx} from '../core/database/connection.ts';
import {hasPermission} from '../core/permissions/guard.ts';
import {issueNumber} from '../core/numbering/issue.ts';
import {NumberingFault} from '../core/numbering/errors.ts';
import {executeWriteOperation,WriteOperationConflict} from '../core/write-operations/service.ts';
import {writeOperationsTransaction} from '../core/write-operations/repository.ts';
import {authTransaction,permissionSetReader,sqlUtc} from './auth/repository.ts';
import {AuthFault} from './auth/errors.ts';
import type {AuthRequest,AuthService} from './auth/service.ts';
import type {AuthAudit} from './auth/store.ts';
import {leaveTransaction,statusAt} from './employees/leave-repository.ts';
import {text} from './employees/validation.ts';
import {touchSources} from './payroll/source-guard.ts';

class Problem extends Error{
 readonly code:NonNullable<Response['issue']>;
 constructor(code:NonNullable<Response['issue']>){super(code);this.code=code}
}
function check(value:unknown,code:NonNullable<Response['issue']>='invalid'):asserts value{if(!value)throw new Problem(code)}
function requireAccess(ok:boolean){if(!ok)throw new AuthFault('AUTH_FORBIDDEN')}
export function authorize(c:Command,can:(key:string)=>boolean){
 requireAccess(can('employees.read'));
 if(c?.op==='directory')return;
 check(c&&kinds.includes(c.kind)&&['create','decide','list','history'].includes(c.op));
 const key='personnel.'+c.kind+'.';
 requireAccess(can(key+'read'));
 if(c.op==='create'||c.op==='decide'){
  requireAccess(can(key+c.op));
  if(c.kind==='bulk')requireAccess(can('employees.update'));
  if(c.kind==='request'&&c.op==='create')requireAccess(can('personnel.form.read'));
  check(uuid(c.operationId));
 }
}
async function directory(tx:Tx,now:Date){
 const {asOf}=await leaveTransaction(tx).leaveClock(now);
 return tx.select({id:emp.id,name:emp.fullName,en:emp.fullNameEn,number:emp.employeeNumber,version:emp.version,
  job:emp.jobTitle,jobEn:emp.jobTitleEn,branch:branches.name,branchEn:branches.nameEn,department:departments.name,
  departmentEn:departments.nameEn,status:statusAt(asOf),joined:emp.joinedOn,probation:emp.probationDays})
  .from(emp).innerJoin(departments,eq(emp.departmentId,departments.id)).innerJoin(branches,eq(emp.branchId,branches.id))
  .orderBy(branches.name,departments.name,emp.employeeNumberKey);
}
type Write=Extract<Command,{op:'create'|'decide'}>;
async function apply(tx:Tx,c:Write,actor:string,role:string,now:Date,payloadHash:Buffer){
 const at=sqlUtc(now);
 if(c.op==='decide'){
  check(uuid(c.id)&&textOk(c.note,1000));
  const [r]=await tx.select().from(cases).where(and(eq(cases.id,c.id),eq(cases.kind,c.kind))).for('update');
  check(r&&r.version===c.version,'stale');
  if(r.kind==='request')requireAccess(role===r.details.owner);
  const checklist=r.kind==='join'||r.kind==='exit';
  if(checklist)check(c.note.length<=900&&validProgress(r.details,c.stage,c.completed));
  const details=checklist?{...r.details,completed:c.completed}:r.details;
  check(nextStages(r.kind,r.stage).includes(c.stage));
  const revision=r.version+1;
  await tx.update(cases).set({stage:c.stage,version:revision,details}).where(eq(cases.id,c.id));
  await tx.insert(history).values({caseId:r.id,revision,actor,employee:r.employee,stage:c.stage,note:checklist?c.note+" ["+c.completed!.map(i=>i+1).join(",")+"]":c.note,at});
  const [num]=await tx.select({formattedNumber:numbers.formattedNumber}).from(numbers).where(eq(numbers.id,r.issuance));
  return {id:r.id,number:num.formattedNumber};
 }
 const {kind,entry:e}=c;
 check(validEntry(kind,e));
 const {start,due}=e;
 const details={...e.details};
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Riyadh'}).format(now);
 if(kind==='bulk'){
   check(start===day&&due===day);
   try{text(e.title,150);text(details.english,150)}catch{throw new Problem('invalid')}
   await touchSources(tx);
 }
 const ids=[e.employee,e.related,...e.selection.map(x=>x.id)].filter(Boolean).sort();
 const locked=ids.length?await tx.select({id:emp.id,job:emp.jobTitle,en:emp.jobTitleEn,version:emp.version})
  .from(emp).where(inArray(emp.id,ids)).orderBy(asc(emp.id)).for('update'):[];
 check(locked.length===ids.length,'stale');
 if(kind==='form'||kind==='vacancy'){
  await tx.select({id:series.id}).from(series).where(eq(series.prefix,'Hrm')).for('update');
 }
 if(kind==='request'){
  const [form]=await tx.select().from(cases).where(and(eq(cases.id,details.template),eq(cases.kind,'form'))).for('update');
  check(form&&form.stage==='open'&&form.start<=day&&form.due>=day&&form.title===e.title&&form.details.owner===details.owner&&
    form.details.items.length===details.items.length,'stale');
  details.items=details.items.map((v,i)=>form.details.items[i]+': '+v);
 }
 const candidates=kind==='bulk'?[]:await tx.select().from(cases).where(and(eq(cases.kind,kind),e.employee?eq(cases.employee,e.employee):eq(cases.title,e.title))).for('update');
 for(const row of candidates){
   if(kind==='suspend'&&row.stage!=='resumed'&&overlaps(start,due,row))throw new Problem('duplicate');
   if(kind==='confirm'&&row.stage==='open')throw new Problem('duplicate');
   if(row.title.trim()===e.title.trim()&&row.start===start&&row.related===(e.related||null))throw new Problem('duplicate');
 }
 const id=randomUUID();
 const issue=await issueNumber(tx,{prefix:'Hrm',operationId:c.operationId,actorId:actor,targetId:id,now,payloadHash});
 const stage:Stage=kind==='bulk'?'done':kind==='successor'?(details.ready?'ready':'developing'):'open';
 await tx.insert(cases).values({id,kind,employee:e.employee||null,related:e.related||null,issuance:issue.id,
  title:e.title,start,due,details,stage,created:at});
 if(kind==='bulk'){
   let revision=0;
   for(const person of locked){
    check(e.selection.some(x=>x.id===person.id&&x.version===person.version),'stale');
    const jobTitle=e.title.trim(),jobTitleEn=details.english.trim();
    check(person.version<4294967295,'stale');
    check(person.job!==jobTitle||person.en!==jobTitleEn,'duplicate');
    await tx.update(emp).set({jobTitle,jobTitleEn,updatedAt:at,version:person.version+1}).where(eq(emp.id,person.id));
    await tx.insert(history).values({caseId:id,revision:++revision,actor,employee:person.id,stage,
      note:[person.job,person.en].join(' / ')+' → '+jobTitle+' / '+jobTitleEn,at});
   }
 }else await tx.insert(history).values({caseId:id,revision:1,actor,employee:e.employee||null,stage,note:details.note,at});
 return {id,number:issue.formattedNumber};
}

export function createPersonnel(db:DatabaseConnection,auth:AuthService){
 return async(request:AuthRequest,c:Command):Promise<Result<Response>>=>{
  await auth.checkMutation(request);
  const now=new Date(),write=c?.op==='create'||c?.op==='decide';
  const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:now,module:'leave_config',
    action:'leave_config.staff_'+(write?c.op:'read'),actorUserId:null,actorRoleId:null,actorRoleCode:null,
    entityId:null,result:'success',reasonCode:null};
  try{
   const value=await db.transaction(async(tx):Promise<Response>=>{
    const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
    const {user}=await auth.authorizeInTransaction(access,request,'employees.read',now,u=>{
     event.actorUserId=u.id;event.actorRoleId=u.roleId;event.actorRoleCode=u.roleCode;
    },write?'write':'read');
    authorize(c,p=>hasPermission(user,p));
    let result:Response;
    if(write){
     const hash=createHash('sha256').update(JSON.stringify(c)).digest();
     const receipt=await executeWriteOperation(writeOperationsTransaction(tx),{operationId:c.operationId,
      actorUserId:user.id,operationCode:event.action,input:{hash:hash.toString('hex')},now,
      readResponse(raw){const r=raw as {id:string;number:string};check(uuid(r?.id)&&typeof r.number==='string');return r},
      execute:()=>apply(tx,c,user.id,user.roleCode,now,hash)});
     event.entityId=receipt.value.id;event.metadata={operationId:c.operationId,replayed:receipt.replayed};
     result={number:receipt.value.number,replayed:receipt.replayed};
    }else if(c.op==='directory'){
     result={people:await directory(tx,now)};
    }else if(c.op==='history'){
     check(uuid(c.id));event.entityId=c.id;
     result={history:await tx.select({at:history.at,actor:users.username,note:history.note,employee:history.employee,stage:history.stage})
      .from(history).innerJoin(cases,eq(history.caseId,cases.id)).innerJoin(users,eq(users.id,history.actor))
      .where(and(eq(cases.kind,c.kind),eq(cases.id,c.id))).orderBy(history.revision)};
    }else{
     check(!c.employee||uuid(c.employee));
     const related=c.employee?or(eq(cases.employee,c.employee),eq(cases.related,c.employee),
      inArray(cases.id,tx.select({id:history.caseId}).from(history).where(eq(history.employee,c.employee)))):undefined;
     const list=await tx.select({row:cases,number:numbers.formattedNumber}).from(cases)
      .innerJoin(numbers,eq(cases.issuance,numbers.id)).where(and(eq(cases.kind,c.kind),related)).orderBy(desc(cases.created));
     result={rows:list.map(({row,number})=>({...row,number}))};
    }
    await access.appendAudit(event);return result;
   });
   return {ok:true,value};
  }catch(error){
   const code=error instanceof Problem?error.code:error instanceof NumberingFault?'series':error instanceof WriteOperationConflict?'stale':undefined;
   await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:code||error instanceof AuthFault?'denied':'failed',
     reasonCode:code??(error instanceof AuthFault?error.reason:'failed')}));
   if(code)return {ok:true,value:{issue:code}};
   throw error;
  }
 };
}
