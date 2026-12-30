import {foreignKey,date,index,int,json,mysqlTable,primaryKey,uniqueIndex} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,utcTimestamp,version} from './columns.ts';
import {employees} from './employees.ts';
import {users} from './auth.ts';
import {roles} from './permissions.ts';
import {leaveRequests,settlements} from './settlements.ts';
import {leaveTypeDefinitions} from './leave-center.ts';
import {numberingIssuances} from './numbering.ts';
import type {Setting,Wage,CaseData,Phase,Action,Resolution} from '../../shared/annual-leave/operations.ts';
const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
const actor=()=>identifier('actor_id').notNull().references(()=>users.id,restrict);
const employee=()=>identifier('employee_id').notNull().references(()=>employees.id,restrict);
const stamp=()=>utcTimestamp('recorded_at').notNull();
const rev=()=>int('revision',{unsigned:true}).notNull();
const day=(name:string)=>date(name,{mode:'string'});
export const wages=mysqlTable('employee_monthly_wages',{
  employeeId:employee(),revision:rev(),month:asciiKey('effective_month',{length:7}).notNull(),
  wage:json('wage_json').$type<Wage>().notNull(),actorId:actor(),at:stamp()
},t=>[primaryKey({columns:[t.employeeId,t.revision]}),index('ix_wages_effective').on(t.employeeId,t.month,t.revision),
  index('ix_wages_actor').on(t.actorId,t.at)]);
export const policies=mysqlTable('leave_operation_policies',{
  kind:asciiKey('kind',{length:16}).notNull(),revision:rev(),
  definitionId:identifier('definition_id'),
  roleId:identifier('role_id').notNull().references(()=>roles.id,restrict),
  config:json('config_json').$type<Setting>().notNull(),actorId:actor(),at:stamp()
},t=>[primaryKey({columns:[t.kind,t.revision]}),foreignKey({name:'fk_lop_definition',columns:[t.definitionId],foreignColumns:[leaveTypeDefinitions.id]}).onDelete('restrict').onUpdate('restrict'),index('ix_lop_definition').on(t.definitionId),
  index('ix_lop_role').on(t.roleId),index('ix_lop_actor').on(t.actorId,t.at)]);
export const cases=mysqlTable('leave_cases',{
  id:identifier('id').notNull(),employeeId:employee(),actorId:actor(),at:stamp(),
  issuanceId:identifier('issuance_id').references(()=>numberingIssuances.id,restrict),
  number:asciiKey('document_number',{length:80}).notNull(),
  annualId:identifier('annual_id').references(()=>leaveRequests.id,restrict),
  parentId:identifier('parent_id'),base:int('base_revision',{unsigned:true}).notNull(),
  action:asciiKey('action',{length:12}).$type<Action>().notNull(),state:asciiKey('state',{length:16}).$type<Phase>().notNull(),
  start:day('starts_on').notNull(),end:day('ends_on').notNull(),revision:version('revision'),
  data:json('details').$type<CaseData>().notNull(),deadline:day('deadline'),reminder:day('reminder'),
  settlementId:identifier('settlement_id').references(()=>settlements.id,restrict)
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_lc_number').on(t.number),uniqueIndex('uq_lc_issuance').on(t.issuanceId),
  index('ix_lc_employee_period').on(t.employeeId,t.start,t.end),index('ix_lc_queue').on(t.state,t.at,t.id),
  index('ix_lc_annual').on(t.annualId,t.state),foreignKey({name:'fk_lc_parent',columns:[t.parentId],foreignColumns:[t.id]}).onDelete('restrict').onUpdate('restrict'),index('ix_lc_parent').on(t.parentId,t.state),
  index('ix_lc_actor').on(t.actorId,t.reminder),index('ix_lc_money').on(t.settlementId)]);
export const caseLog=mysqlTable('leave_case_history',{
  caseId:identifier('case_id').notNull().references(()=>cases.id,restrict),revision:rev(),actorId:actor(),at:stamp(),
  action:asciiKey('action',{length:16}).notNull(),detail:json('detail').$type<{note:string;data:CaseData;state:Phase;deadline:string|null}>().notNull()
},t=>[primaryKey({columns:[t.caseId,t.revision]}),index('ix_lch_actor').on(t.actorId,t.at)]);
export const resolutions=mysqlTable('settlement_reviews',{
  settlementId:identifier('settlement_id').notNull().references(()=>settlements.id,restrict),
  revision:rev(),actorId:actor(),at:stamp(),decision:asciiKey('decision',{length:12}).notNull(),
  proposal:json('proposal').$type<Resolution>().notNull()
},t=>[primaryKey({columns:[t.settlementId,t.revision]}),index('ix_sr_actor').on(t.actorId,t.at)]);
