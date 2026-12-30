import type {InboxItem} from '../../../shared/annual-leave/inbox.ts';
import {fileRight} from './operation-rules.ts';
import {hasPermission as can} from '../../core/permissions/guard.ts';
import type {AuthUser} from '../auth/store.ts';
import type {cases} from '../../../database/schema/index.ts';
type Row=typeof cases.$inferSelect;
export const active=(r:Row)=>r.state==='pending'||r.state==='returned';
export function editable(u:AuthUser,r:Row){
  return active(r)&&(u.id===r.actorId||u.roleCode==='hr')&&can(u,fileRight(r.data.kind));
}
export function reminder(row:{state:string;reminder:string|null;deadline:string|null;submittedBy:string},
  today:string|null,id:string,hr:boolean):InboxItem['alert']{
  if(!today||row.state!=='returned'||!row.deadline)return null;
  if(today>row.deadline)return hr?'expired':null;
  return row.submittedBy===id&&row.reminder&&row.reminder<=today?'due':null;
}
