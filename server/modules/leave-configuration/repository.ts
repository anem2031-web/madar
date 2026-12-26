import { asc, count, eq, inArray, like, or, sql } from 'drizzle-orm';
import { users, roles, employees, branches, leaveTypeDefinitions, restSchedules, employeeLinks,
  leaveRouting, holidayExceptions } from '../../../database/schema/index.ts';
import type { Command, Query } from '../../../shared/leave-configuration/contracts.ts';
import type { DatabaseTransaction as Tx } from '../../core/database/connection.ts';
import { guardRevision } from './revision.ts';
import { configurationSnapshot, definitionFields, projectDefinition } from './snapshot.ts';
import { hasPermission } from '../../core/permissions/guard.ts';
import type { AuthUser } from '../auth/store.ts';
import { timeSettingsTransaction } from '../time-settings/repository.ts';
import { canExcept, type Sources } from './policy.ts';
import { fail } from './validation.ts';

const links={userId:users.id,username:users.username,employeeId:employeeLinks.employeeId,authVersion:users.authVersion};
async function people(tx:Tx,search?:string,ids:string[]=[]){
  const term='%'+(search??'').toLowerCase().replace(/[\\%_]/g,'\\$&')+'%';
  return tx.select({id:employees.id,number:employees.employeeNumber,name:employees.fullName,nameEn:employees.fullNameEn,
    branch:branches.name,branchEn:branches.nameEn,branchId:employees.branchId,joined:employees.joinedOn})
    .from(employees).innerJoin(branches,eq(branches.id,employees.branchId))
    .where(ids.length?inArray(employees.id,ids):search?or(like(employees.employeeNumberKey,term),like(employees.fullName,term),like(sql`lower(${employees.fullNameEn})`,term)):undefined)
    .orderBy(asc(employees.employeeNumberKey)).limit(25);
}
export async function load(tx:Tx,actor:AuthUser,q:Query,now:Date,c?:Command,writing=false,expected?:number):Promise<Sources>{
  const reader=timeSettingsTransaction(tx);
  const s:Sources={...await configurationSnapshot(tx,q,now,canExcept(actor),c,writing),rest:[]};
  const v=s.view;
  await guardRevision(tx,v.revision,expected,writing);
  if(q.section==='link'){
    const uid=q.userId!;
    const query=tx.select(links).from(users).leftJoin(employeeLinks,eq(users.id,employeeLinks.userId)).where(eq(users.id,uid));
    v.links=await (writing?query.for('update'):query);
    const target=v.links[0];
    if(!target || (c && target.authVersion>=4294967295))fail('stale');
    const selected=c?.kind==='link'?c.employeeId:null;
    const ids=[...new Set([target.employeeId,selected].filter((id):id is string=>!!id))];
    const fixed=ids.length?await people(tx,undefined,ids):[];
    v.people=c?fixed:fixed.concat((await people(tx,q.search)).filter(p=>!ids.includes(p.id)));
    if(ids.length){
      v.candidates=await tx.select({id:users.id,username:users.username,roleId:users.roleId,employeeId:employeeLinks.employeeId,state:users.accountStatus})
        .from(employeeLinks).innerJoin(users,eq(employeeLinks.userId,users.id)).where(inArray(employeeLinks.employeeId,ids))
        .orderBy(users.id).then(rows=>rows.map(({state,...row})=>({...row,active:state==='active'})));
    }
    if(c?.kind==='link'&&!c.employeeId){
      const user=await reader.getUser(uid);
      if(!user)fail('stale');
      s.hasDecision=['leave.annual.approve','leave.sick.verify'].some(k=>hasPermission(user,k));
    }
  }else if(q.section==='annual'){
    if(writing){
      const defs=await tx.select(definitionFields).from(leaveTypeDefinitions).orderBy(leaveTypeDefinitions.id).for('update');
      v.definitions=defs.filter(d=>d.policyJson.balanceEffect==='annual').map(projectDefinition);
    }
    if(c?.kind==='activate'||c?.kind==='cancel'){
      const row=v.annual.find(a=>a.id===c.id);
      const date=c.kind==='activate'?c.effective:row?.effective;
      s.covered=!!date&&!!await reader.getEffectiveVersion(date,v.clockRevision);
      const [total]=await tx.select({n:count()}).from(employees);
      s.affected=total.n;
    }
  }else if(q.section==='routing'){
    const [r]=await tx.select().from(leaveRouting).where(eq(leaveRouting.scope,'annual'));
    if(r){
      v.routing={...r.options};
      if(r.approverRole&&r.reviewerRole)Object.assign(v.routing,{approverRole:r.approverRole,reviewerRole:r.reviewerRole,
        approverBackup:r.approverBackup,reviewerBackup:r.reviewerBackup});
    }
    if(!c||(c.kind==='routing'&&c.group==='approvals')){
      v.roles=await tx.select({id:roles.id,code:roles.code}).from(roles).orderBy(roles.id);
      const selectCandidates=tx.select({id:users.id,username:users.username,roleId:users.roleId,employeeId:employeeLinks.employeeId,
        state:users.accountStatus,temporary:users.mustChangePassword}).from(users).leftJoin(employeeLinks,eq(users.id,employeeLinks.userId)).orderBy(users.id);
      const candidates=await (writing?selectCandidates.for('update'):selectCandidates);
      v.candidates=candidates.map(({state,temporary,...row})=>({...row,active:state==='active'&&!temporary}));
    }
  }else{
    if(canExcept(actor)&&c?.kind!=='holiday'){
      const id=q.employeeId;
      v.people=await people(tx,q.search,id?[id]:[]);
      if(id){
        v.exceptions=await tx.select().from(holidayExceptions).where(eq(holidayExceptions.employeeId,id)).orderBy(holidayExceptions.id);
        if(c?.kind==='exception'){
          const query=tx.select({version:employees.version}).from(employees).where(eq(employees.id,id));
          const [e]=await (writing?query.for('update'):query);
          if(!e)fail('stale');
          s.targetVersion=e.version;
          s.rest=await tx.select().from(restSchedules).where(eq(restSchedules.employeeId,id))
            .orderBy(restSchedules.temporary,restSchedules.start);
          const x=c.exception;
          s.covered=!!await reader.getEffectiveVersion(x.original<x.replacement?x.original:x.replacement,v.clockRevision);
          s.affected=1;
        }
      }
    }
  }
  return s;
}
