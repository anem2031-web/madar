import {eq,and,inArray} from 'drizzle-orm';
import {users,employeeLinks,rolePermissions,userPermissionOverrides} from '../../../database/schema/index.ts';
import {rights,type Operation} from '../../../shared/annual-leave/workflow.ts';
import type {DatabaseTransaction as Tx} from '../../core/database/connection.ts';
import type {AuthUser} from '../auth/store.ts';
import {hasPermission} from '../../core/permissions/guard.ts';
import {isOwner} from '../../core/permissions/owner.ts';
import type {RecordRow} from './records.ts';
import {allowed} from './policy.ts';

export const required=['employees.read','leave.annual.read','leave.balance.read',rights.list] as const;
export type Route={roleId:string;backupId:string|null};
export type Candidate={id:string;roleId:string;employeeId:string;canApprove:boolean};
export async function candidates(tx:Tx,lock:boolean,codes:import('../../../shared/permissions/catalog.ts').PermissionCode[]=[...required,rights.approve]){
  const q=tx.select({id:users.id,roleId:users.roleId,employeeId:employeeLinks.employeeId})
    .from(employeeLinks).innerJoin(users,eq(users.id,employeeLinks.userId))
    .where(and(eq(users.accountStatus,'active'),eq(users.mustChangePassword,false))).orderBy(users.id);
  const people=await (lock?q.for('update'):q);
  if(!people.length)return [];

  const grants=await tx.select().from(rolePermissions).where(inArray(rolePermissions.permissionCode,codes));
  const overrides=await tx.select().from(userPermissionOverrides).where(inArray(userPermissionOverrides.permissionCode,codes));
  return people.map(p=>({...p,canApprove:isOwner(p.id)||codes.every(code=>{
    const custom=overrides.find(o=>o.userId===p.id&&o.permissionCode===code);
    return custom?custom.effect==='grant':grants.some(g=>g.roleId===p.roleId&&g.permissionCode===code);
  })}));
}
export function eligible(people:Candidate[],route:Route,employeeId:string){
  const pool=people.filter(p=>p.employeeId!==employeeId&&p.canApprove);
  const primary=pool.filter(p=>p.roleId===route.roleId);
  return primary.length?primary:pool.filter(p=>p.id===route.backupId);
}
export function canAct(user:AuthUser,row:RecordRow,action:Operation,people:Candidate[],route:Route){
  if(!allowed(row.request.state,action)||!hasPermission(user,rights[action]))return false;
  if(action==='withdraw'||action==='resubmit')return row.request.submittedBy===user.id||user.roleCode==='hr';
  return eligible(people,route,row.request.employeeId).some(p=>p.id===user.id);
}
