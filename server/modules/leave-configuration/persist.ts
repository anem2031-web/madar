import { randomUUID } from 'node:crypto';
import { and,eq } from 'drizzle-orm';
import { users, employeeLinks, annualPolicies, leaveRouting, holidays, holidayExceptions, configHistory, authThrottles } from '../../../database/schema/index.ts';
import { routingPart } from '../../../shared/leave-configuration/contracts.ts';
import type { Command, ConfigView, Receipt } from '../../../shared/leave-configuration/contracts.ts';
import type { DatabaseTransaction } from '../../core/database/connection.ts';
import { authTransaction, sqlUtc } from '../auth/repository.ts';
import { fail } from './validation.ts';

// Domain errors are raised before applying mutations. Any subsequent failure rolls the transaction back.
export async function persist(tx:DatabaseTransaction,v:ConfigView,c:Command,actorId:string,now:Date,throttle:Buffer):Promise<Receipt>{
  const revision=v.revision+1;
  let id:string=randomUUID(),before:unknown=null,after:unknown=null;
  let reason='reason' in c?c.reason:'';
  if(c.kind==='link'){
    const target=v.links[0];
    const identity=(employeeId:string|null)=>employeeId?{employeeId,label:v.people.find(p=>p.id===employeeId)?.number}:null;
    id=c.userId;before=identity(target.employeeId);after=identity(c.employeeId);
    const [result]=await tx.update(users).set({authVersion:target.authVersion+1,updatedAt:sqlUtc(now)})
      .where(and(eq(users.id,id),eq(users.authVersion,target.authVersion)));
    if(result.affectedRows!==1)fail('stale');
    if(!c.employeeId)await tx.delete(employeeLinks).where(eq(employeeLinks.userId,id));
    else if(target.employeeId)await tx.update(employeeLinks).set({employeeId:c.employeeId}).where(eq(employeeLinks.userId,id));
    else await tx.insert(employeeLinks).values({userId:id,employeeId:c.employeeId});
    await authTransaction(tx).revokeUserSessions(id,now);
    await tx.delete(authThrottles).where(eq(authThrottles.counterKey,throttle));
  }else if(c.kind==='prepare'||c.kind==='activate'||c.kind==='cancel'){
    const current=v.annual.find(r=>r.id===c.id);
    id=c.id??id;before=current??null;
    const row=c.kind==='prepare'?{id,definitionId:c.definitionId,definition:v.definitions.find(d=>d.id===c.definitionId)!,
      rules:c.rules,effective:null,cancelled:false,version:revision}
      :{...current!,effective:c.kind==='activate'?c.effective:null,cancelled:c.kind==='cancel',version:revision};
    after=row;
    if(current)await tx.update(annualPolicies).set(row).where(eq(annualPolicies.id,id));
    else await tx.insert(annualPolicies).values(row);
  }else if(c.kind==='routing'){
    const {approverRole,reviewerRole,approverBackup,reviewerBackup,...options}={...v.routing,...c.routing};
    const [existing]=await tx.select({id:leaveRouting.id}).from(leaveRouting).where(eq(leaveRouting.scope,'annual'));
    if(existing)id=existing.id;
    const assignments=c.group==='approvals'?{approverRole,reviewerRole,approverBackup,reviewerBackup}:{};
    const row={...assignments,options,version:revision};
    before=routingPart(v.routing,c.group);after=c.routing;
    if(existing)await tx.update(leaveRouting).set(row).where(eq(leaveRouting.id,id));
    else await tx.insert(leaveRouting).values({id,scope:'annual',...row});
  }else if(c.kind==='holiday'){
    id=c.id??id;
    before=v.holidays.find(r=>r.id===id)??null;
    const row={...c.holiday,version:revision};
    after=row;
    if(c.id)await tx.update(holidays).set(row).where(eq(holidays.id,id));
    else await tx.insert(holidays).values({id,...row});
  }else{
    id=c.id??id;
    before=v.exceptions.find(r=>r.id===id)??null;
    const row={...c.exception,version:revision};
    reason=row.reason;after=row;
    if(c.id)await tx.update(holidayExceptions).set(row).where(eq(holidayExceptions.id,id));
    else await tx.insert(holidayExceptions).values({id,...row});
  }
  await tx.insert(configHistory).values({revision,section:v.section,kind:c.kind,entityId:id,actorId,at:sqlUtc(now),reason,before,after});
  return {id,revision};
}
