import { boolean,date,index,int,json,mysqlTable,primaryKey,uniqueIndex } from 'drizzle-orm/mysql-core';
import type { AnnualRules, Definition, Routing } from '../../shared/leave-configuration/contracts.ts';
import { users } from './auth.ts';
import { employees } from './employees.ts';
import { branches } from './organization.ts';
import { roles } from './permissions.ts';
import { leaveTypeDefinitions } from './leave-center.ts';
import { asciiKey, identifier, unicodeText, utcTimestamp, version } from './columns.ts';

const restrict = { onUpdate:'restrict',onDelete:'restrict' } as const;
const day = (key:string)=>date(key,{mode:'string'});
const number = (key:string)=>int(key,{unsigned:true}).notNull();

export const employeeLinks = mysqlTable('user_employee_links',{
  userId:identifier('user_id').notNull().references(()=>users.id,restrict),
  employeeId:identifier('employee_id').notNull().references(()=>employees.id,restrict),
},t=>[primaryKey({columns:[t.userId]}),index('ix_links_employee_user').on(t.employeeId,t.userId)]);

// Only published slots have a date. A cancelled slot remains available in the change history.
export const annualPolicies = mysqlTable('annual_policies',{
  id:identifier('id').notNull(), definitionId:identifier('definition_id').notNull().references(()=>leaveTypeDefinitions.id,restrict),
  definition:json('definition_json').$type<Definition>().notNull(), rules:json('rules_json').$type<AnnualRules>().notNull(),
  effective:day('effective_on'), cancelled:boolean('cancelled').notNull(),version:version('version'),
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_annual_effective').on(t.effective),
  index('ix_annual_definition').on(t.definitionId)]);

export const leaveRouting = mysqlTable('leave_routing',{
  id:identifier('id').notNull(), scope:asciiKey('scope_code',{length:16}).notNull(),
  approverRole:identifier('approver_role').notNull().references(()=>roles.id,restrict),
  reviewerRole:identifier('reviewer_role').notNull().references(()=>roles.id,restrict),
  approverBackup:identifier('approver_backup').references(()=>users.id,restrict),
  reviewerBackup:identifier('reviewer_backup').references(()=>users.id,restrict),
  options:json('options_json').$type<Omit<Routing,'approverRole'|'reviewerRole'|'approverBackup'|'reviewerBackup'>>().notNull(),
  version:version('version'),
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_leave_routing_scope').on(t.scope),
  index('ix_routing_approver').on(t.approverRole),index('ix_routing_reviewer').on(t.reviewerRole),
  index('ix_routing_alt_approval').on(t.approverBackup),index('ix_routing_alt_review').on(t.reviewerBackup)]);

export const holidays = mysqlTable('leave_holidays',{
  id:identifier('id').notNull(), branchId:identifier('branch_id').references(()=>branches.id,restrict),
  name:unicodeText('name',{length:150}).notNull(),nameEn:unicodeText('name_en',{length:150}).notNull(),
  start:day('starts_on').notNull(),end:day('ends_on').notNull(),version:version('version'),
},t=>[primaryKey({columns:[t.id]}),index('ix_holidays_branch_period').on(t.branchId,t.start,t.end)]);

export const holidayExceptions = mysqlTable('holiday_exceptions',{
  id:identifier('id').notNull(), employeeId:identifier('employee_id').notNull().references(()=>employees.id,restrict),
  holidayId:identifier('holiday_id').notNull().references(()=>holidays.id,restrict),
  original:day('original_day').notNull(),replacement:day('replacement_day').notNull(),
  start:day('starts_on').notNull(), end:day('ends_on'),
  reason:unicodeText('reason',{length:300}).notNull(), version:version('version'),
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_exception_source').on(t.employeeId,t.holidayId,t.original),
  uniqueIndex('uq_exception_replacement').on(t.employeeId,t.replacement),
  index('ix_exception_period').on(t.employeeId,t.start,t.end),index('ix_exception_holiday').on(t.holidayId)]);

// A single monotonically increasing revision fences simultaneous changes, including first inserts.
export const configHistory = mysqlTable('leave_config_history',{
  revision:number('revision'), section:asciiKey('section',{length:16}).notNull(),
  kind:asciiKey('action',{length:16}).notNull(),entityId:identifier('entity_id').notNull(),
  actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),at:utcTimestamp('created_at').notNull(),
  reason:unicodeText('reason',{length:300}).notNull(),before:json('before_json'),after:json('after_json'),
},t=>[primaryKey({columns:[t.revision]}),index('ix_config_history_actor').on(t.actorId),
  index('ix_config_history_section').on(t.section,t.revision),index('ix_config_history_entity').on(t.entityId,t.revision)]);
