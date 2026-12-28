import {date,index,int,json,mysqlTable,primaryKey} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,unicodeText,utcTimestamp} from './columns.ts';
import {leaveRequests} from './settlements.ts';
import {users} from './auth.ts';
import {roles} from './permissions.ts';
import type {Preview} from '../../shared/annual-leave/contracts.ts';
import type {Operation} from '../../shared/annual-leave/workflow.ts';

const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
export type Portion={year:string;n:string;d:string};
export const requestSteps=mysqlTable('leave_request_steps',{
  requestId:identifier('request_id').notNull().references(()=>leaveRequests.id,restrict),
  revision:int('revision',{unsigned:true}).notNull(),
  action:asciiKey('action',{length:16}).$type<Operation>().notNull(),
  actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),
  at:utcTimestamp('recorded_at').notNull(),note:unicodeText('note',{length:500}).notNull(),
  roleId:identifier('role_id').notNull().references(()=>roles.id,restrict),
  backupId:identifier('backup_id').references(()=>users.id,restrict),
  deadline:date('deadline',{mode:'string'}),reminder:date('reminder',{mode:'string'}),
  calculation:json('calculation').$type<Preview>().notNull(),
  allocations:json('allocations').$type<Portion[]>().notNull(),
  basis:asciiKey('basis',{length:64}).notNull()
},t=>[primaryKey({columns:[t.requestId,t.revision]}),index('ix_step_actor').on(t.actorId,t.at),
  index('ix_step_route').on(t.roleId,t.at),index('ix_step_backup').on(t.backupId),
  index('ix_step_reminder').on(t.reminder,t.deadline)]);
