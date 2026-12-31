import { date, index, int, json, mysqlTable, primaryKey, uniqueIndex } from 'drizzle-orm/mysql-core';
import { identifier, asciiKey, utcTimestamp } from './columns.ts';
import { employees } from './employees.ts';
import { users } from './auth.ts';
import { settlements } from './settlements.ts';
import type { Line } from '../../shared/payroll/contracts.ts';

const restrict = { onDelete:'restrict', onUpdate:'restrict' } as const;
const rev = () => int('revision',{unsigned:true}).notNull();
const stamp = () => ({
  actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),
  at:utcTimestamp('recorded_at').notNull(),
});
export const payrollPolicies = mysqlTable('payroll_policies',{
  revision:rev().primaryKey(),day:int('due_day',{unsigned:true}).notNull(),...stamp(),
},t=>[index('ix_pay_policy_actor').on(t.actorId,t.at)]);

export const payrollDrafts = mysqlTable('payroll_drafts',{
  id:identifier('id').primaryKey(),month:asciiKey('pay_month',{length:7}).notNull(),revision:rev(),
  policyRevision:int('policy_revision',{unsigned:true}).notNull().references(()=>payrollPolicies.revision,restrict),
  due:date('due_on',{mode:'string'}).notNull(),payOn:date('planned_on',{mode:'string'}).notNull(),
  digest:asciiKey('source_digest',{length:64}).notNull(),
  summary:json('summary').$type<{count:number;issues:number;transfer:number}>().notNull(),...stamp(),
},t=>[uniqueIndex('uq_pay_month').on(t.month),index('ix_pay_policy').on(t.policyRevision),index('ix_pay_actor').on(t.actorId,t.at)]);

const draftId=()=>identifier('draft_id').notNull().references(()=>payrollDrafts.id,restrict);
export const payrollLines = mysqlTable('payroll_draft_lines',{
  draftId:draftId(),employeeId:identifier('employee_id').notNull().references(()=>employees.id,restrict),
  revision:rev(),snapshot:json('snapshot').$type<Line>().notNull(),
},t=>[primaryKey({columns:[t.draftId,t.revision,t.employeeId]}),index('ix_pay_employee').on(t.employeeId,t.draftId)]);

export const payrollReservations = mysqlTable('payroll_draft_settlements',{
  settlementId:identifier('settlement_id').primaryKey().references(()=>settlements.id,restrict),
  draftId:draftId(),revision:rev(),
},t=>[index('ix_pay_reserved').on(t.draftId)]);
