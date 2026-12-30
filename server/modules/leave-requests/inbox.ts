import {caseDue} from './cases.ts';
import {cases} from '../../../database/schema/index.ts';
import {randomUUID} from 'node:crypto';
import {and,or,eq,desc,lt,lte,gte,count,sql} from 'drizzle-orm';
import {employees as e,leaveRequests as r,requestSteps as s,numberingIssuances as n} from '../../../database/schema/index.ts';
import {inboxFilters,type InboxPage,type InboxQuery,type InboxItem} from '../../../shared/annual-leave/inbox.ts';
import {rights} from '../../../shared/annual-leave/workflow.ts';
import {permissionCodes} from '../../../shared/permissions/catalog.ts';
import type {Result} from '../../../shared/leave-configuration/contracts.ts';
import type {DatabaseConnection} from '../../core/database/connection.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {authTransaction,permissionSetReader} from '../auth/repository.ts';
import {AuthFault} from '../auth/errors.ts';
import type {AuthRequest,AuthService} from '../auth/service.ts';
import type {AuthAudit} from '../auth/store.ts';
import {leaveTransaction} from '../employees/leave-repository.ts';
import {required} from './routing.ts';

export function validInbox(c:InboxQuery){
  return !!c&&Object.keys(c).length===3&&inboxFilters.includes(c.filter)&&Number.isSafeInteger(c.page)
    &&c.page>=0&&c.page<=100000&&typeof c.search==='string'&&c.search.length<=100;
}
export {reminder} from './follow-up.ts';
import {reminder} from './follow-up.ts';
export function createInbox(db:DatabaseConnection,auth:AuthService){
  return async(request:AuthRequest,c:InboxQuery):Promise<Result<InboxPage>>=>{
    await auth.checkMutation(request);
    const event:AuthAudit={eventId:randomUUID(),requestId:request.requestId,occurredAt:new Date(),
      module:'leave_config',action:'leave_config.inbox',actorUserId:null,actorRoleId:null,
      actorRoleCode:null,entityId:null,result:'success',reasonCode:null};
    try{
      const value=await db.transaction(async tx=>{
        const access={...authTransaction(tx),readAuthorization:permissionSetReader(tx,permissionCodes)};
        const {user}=await auth.authorizeInTransaction(access,request,rights.list,new Date(),u=>{
          event.actorRoleId=u.roleId;event.actorUserId=u.id;event.actorRoleCode=u.roleCode;
        },'read');
        if(!required.every(k=>hasPermission(user,k))||!validInbox(c))throw new AuthFault('AUTH_FORBIDDEN');
        const today=(await leaveTransaction(tx).leaveClock(new Date())).day;
        const hr=user.roleCode==='hr';
        const current=and(eq(r.id,s.requestId),eq(r.revision,s.revision));
        const due=today?and(eq(r.state,'returned'),or(
          and(eq(r.submittedBy,user.id),lte(s.reminder,today),gte(s.deadline,today)),
          hr?lt(s.deadline,today):undefined)):sql`false`;
        const [{alerts}]=await tx.select({alerts:count()}).from(r).innerJoin(s,current).where(due);
        const [{otherAlerts}]=await tx.select({otherAlerts:count()}).from(cases).where(caseDue(user,today));
        const term=c.search.trim().toLowerCase();
        const filter=c.filter==='all'?undefined:c.filter==='due'?due:eq(r.state,c.filter);
        const matches=term?or(...[e.fullName,e.fullNameEn,e.employeeNumber,n.formattedNumber].map(col=>
          sql`locate(${term},lower(${col}))>0`)):undefined;
        const rows=await tx.select({id:r.id,employeeId:r.employeeId,employeeNumber:e.employeeNumber,
          name:e.fullName,nameEn:e.fullNameEn,number:n.formattedNumber,state:r.state,start:r.start,end:r.end,
          deadline:s.deadline,reminder:s.reminder,submittedBy:r.submittedBy}).from(r).innerJoin(s,current)
          .innerJoin(n,eq(n.id,r.issuanceId)).innerJoin(e,eq(e.id,r.employeeId)).where(and(filter,matches))
          .orderBy(desc(r.submittedAt),desc(r.id)).limit(26).offset(c.page*25);
        const items=rows.slice(0,25).map(row=>{
          const {submittedBy,reminder:at,...item}=row;
          return {...item,state:item.state as InboxItem['state'],alert:reminder(row,today,user.id,hr)};
        });
        event.metadata={count:items.length};
        await access.appendAudit(event);
        return {items,more:rows.length>25,alerts,today,otherAlerts};
      });
      return {ok:true,value};
    }catch(error){
      await db.transaction(tx=>authTransaction(tx).appendAudit({...event,result:'denied',
        reasonCode:error instanceof AuthFault?error.reason:'failed'}));
      throw error;
    }
  };
}
