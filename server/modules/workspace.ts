import {randomUUID} from 'node:crypto';
import {and,or,eq,desc,lt,lte,gte,count,sql} from 'drizzle-orm';
import {personnel,favorites,posts,employeeLinks,employees,branches,departments,leaveRequests as r,requestSteps as s,cases} from '../../database/schema/index.ts';
import {validDay,validFavorites,type Command,type Overview} from '../../shared/workspace.ts';
import {getAllowedLandingPages} from '../../shared/permissions/pages.ts';
import {permissionCodes,isPermissionCode} from '../../shared/permissions/catalog.ts';
import type {Result} from '../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection} from '../core/database/connection.ts';
import {effectivePermissions} from '../core/permissions/guard.ts';
import {authTransaction,permissionSetReader,sqlUtc} from './auth/repository.ts';
import {AuthFault} from './auth/errors.ts';
import type {AuthRequest,AuthService} from './auth/service.ts';
import type {AuthAudit} from './auth/store.ts';
import {required} from './leave-requests/routing.ts';
import {caseDue} from './leave-requests/cases.ts';
import {leaveTransaction,statusAt} from './employees/leave-repository.ts';

const deny=()=>{throw new AuthFault('AUTH_FORBIDDEN')};
export function createWorkspace(db:DatabaseConnection,auth:AuthService){
 return async(request:AuthRequest,c:Command):Promise<Result<Overview>>=>{
  await auth.checkMutation(request);
  const now=new Date(),write=c?.op==='favorites'||c?.op==='publish';
  const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:now,
   module:'leave_config',action:'leave_config.'+(write?c.op:'workspace'),actorUserId:null,
   actorRoleId:null,actorRoleCode:null,entityId:null,result:'success',reasonCode:null};
  try{
   const value=await db.transaction(async tx=>{
    if(!c||typeof c.permission!=='string'||!isPermissionCode(c.permission))return deny();
    const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
    const {user}=await auth.authorizeInTransaction(access,request,c.permission,now,u=>{
      event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
    },write?'write':'read');
    const permissions=effectivePermissions(user),can=(p:string)=>permissions.some(a=>a===p);
    const allowed:string[]=getAllowedLandingPages(permissions).map(p=>p.path);
    if(!allowed.length)return deny();
    const match=eq(favorites.userId,user.id);
    const q=tx.select().from(favorites).where(match);
    const [row]=await (write?q.for('update'):q);
    const data:Overview={paths:(row?.paths??[]).filter(p=>allowed.includes(p)),version:row?.version??0};
    if(c.op==='favorites'){
      if(!validFavorites(c.paths,allowed)||!Number.isSafeInteger(c.version))return deny();
      if(data.version!==c.version){
        data.conflict=true;event.result='denied';event.reasonCode='stale';
      }else{
        data.paths=c.paths;data.version++;
        const change={paths:data.paths,version:data.version};
        if(row)await tx.update(favorites).set(change).where(match);
        else await tx.insert(favorites).values({...change,userId:user.id});
        event.metadata={count:c.paths.length};
      }
    }else if(c.op==='publish'){
      if(!can('workspace.read')||!can('workspace.publish')||!['event','announcement'].includes(c.kind)
       ||typeof c.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(c.id)
       ||!validDay(c.day)||typeof c.title!=='string'||!c.title.trim()||c.title.length>120
       ||typeof c.body!=='string'||!c.body.trim()||c.body.length>1500)return deny();
      event.entityId=c.id;
      const [prior]=await tx.select().from(posts).where(eq(posts.id,c.id)).for('update');
      if(prior){
        if(prior.author!==user.id||prior.title!==c.title||prior.body!==c.body||prior.day!==c.day||prior.kind!==c.kind)return deny();
      }else await tx.insert(posts).values({id:c.id,author:user.id,kind:c.kind,day:c.day,title:c.title,body:c.body,createdAt:sqlUtc(now)});
    }else if(c.op==='header'||c.op==='home'){
      const showReminders=required.every(can);
      const clock=showReminders||(c.op==='home'&&can('employees.read'))?await leaveTransaction(tx).leaveClock(now):null;
      if(showReminders){
        const today=clock?.day??null;
        const due=today?and(eq(r.state,'returned'),or(and(eq(r.submittedBy,user.id),lte(s.reminder,today),gte(s.deadline,today)),
          user.roleCode==='hr'?lt(s.deadline,today):undefined)):sql`false`;
        const [counts]=await tx.select({pending:count(sql`case when ${r.state}='pending' then 1 end`),alerts:count(sql`case when ${due} then 1 end`)})
          .from(r).innerJoin(s,and(eq(r.id,s.requestId),eq(r.revision,s.revision))).where(or(eq(r.state,'pending'),eq(r.state,'returned')));
        const [other]=await tx.select({n:count()}).from(cases).where(caseDue(user,today));
        Object.assign(data,counts,{other:other.n});
      }
      if(c.op==='home'){
        if(typeof c.month!=='string'||!validDay(c.month+'-01'))return deny();
        if(['employees.read','leave.balance.read','leave.annual.read'].every(can)){
          const [link]=await tx.select().from(employeeLinks).where(eq(employeeLinks.userId,user.id));
          data.linked=link?.employeeId??null;
        }
        const asOf=can('employees.read')?clock?.asOf??null:null;
        const status=statusAt(asOf);
        if(can('employees.read')&&can('personnel.vacancy.read')){
          const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Riyadh'}).format(now);
          data.vacancies=await tx.select({id:personnel.id,title:personnel.title,due:personnel.due}).from(personnel)
            .where(and(eq(personnel.kind,'vacancy'),eq(personnel.stage,'open'),lte(personnel.start,date),gte(personnel.due,date))).orderBy(personnel.due);
        }
        if(can('employees.read')&&can('personnel.birthdays')){
          const day=sql<string>`date_format(${employees.birthDate},'%m-%d')`;
          data.birthdays=await tx.select({name:employees.fullName,en:employees.fullNameEn,day}).from(employees)
           .where(and(sql`${status}='active'`,eq(sql`date_format(${employees.birthDate},'%m')`,c.month.slice(5)))).orderBy(day);
        }
        if(can('employees.read')&&can('organization.read')){
          data.groups=await tx.select({branchId:branches.id,departmentId:departments.id,name:departments.name,nameEn:departments.nameEn,
            branch:branches.name,branchEn:branches.nameEn,total:count(),active:count(sql`case when ${status}='active' then 1 end`)})
            .from(employees).innerJoin(branches,eq(branches.id,employees.branchId)).innerJoin(departments,eq(departments.id,employees.departmentId))
            .groupBy(branches.id,departments.id,departments.name,departments.nameEn,branches.name,branches.nameEn).orderBy(branches.name,departments.name);
        }
        if(can('workspace.read')){
          const fields={id:posts.id,kind:posts.kind,title:posts.title,day:posts.day,body:posts.body};
          const last=new Date(Date.parse(c.month+'-01'));last.setUTCMonth(last.getUTCMonth()+1,0);
          const events=await tx.select(fields).from(posts).where(and(eq(posts.kind,'event'),gte(posts.day,c.month+'-01'),lte(posts.day,last.toISOString().slice(0,10))))
            .orderBy(posts.day,posts.createdAt,posts.id).limit(201);
          const news=await tx.select(fields).from(posts).where(eq(posts.kind,'announcement')).orderBy(desc(posts.day),desc(posts.createdAt),desc(posts.id)).limit(10);
          data.more=events.length>200;data.posts=[...news,...events.slice(0,200)];
        }
      }
    }else return deny();
    await access.appendAudit(event);return data;
   });
   return {ok:true,value};
  }catch(error){
    await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',reasonCode:error instanceof AuthFault?error.reason:'failed'}));
    throw error;
  }
 };
}
