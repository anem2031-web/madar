import {boolean,date,decimal,foreignKey,index,int,json,mysqlTable,primaryKey,uniqueIndex} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,unicodeText,utcTimestamp} from './columns.ts';
import {employees} from './employees.ts';
import {users} from './auth.ts';
const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
const day=(name:string)=>date(name,{mode:'string'});
const employee=()=>identifier('employee_id').notNull().references(()=>employees.id,restrict);
const actor=()=>identifier('actor_id').notNull().references(()=>users.id,restrict);
const number=(name:string)=>int(name,{unsigned:true}).notNull();

export const consentRules=mysqlTable('annual_consent_rules',{
  revision:number('revision'),required:boolean('required').notNull(),actorId:actor(),at:utcTimestamp('recorded_at').notNull()
},t=>[primaryKey({columns:[t.revision]}),index('ix_consent_actor').on(t.actorId)]);

export const agreements=mysqlTable('annual_agreements',{
  employeeId:employee(),revision:number('revision'),effective:day('effective_on').notNull(),
  days:number('days'),previous:decimal('previous_days',{precision:12,scale:2,mode:'number'}).notNull(),ruleRevision:number('rule_revision'),
  required:boolean('required').notNull(),consentDate:day('consent_date'),reference:unicodeText('consent_reference',{length:160}),
  actorId:actor(),at:utcTimestamp('recorded_at').notNull()
},t=>[primaryKey({columns:[t.employeeId,t.revision]}),index('ix_agreement_effective').on(t.employeeId,t.effective,t.revision),index('ix_agreement_actor').on(t.actorId)]);

// accrual_basis is non-monetary (0/1). Its source and part pin the annual
// policy ID and version for the employee's verified opening gap only.
export const annualEntries=mysqlTable('annual_entries',{
  id:identifier('id').notNull(),employeeId:employee(),effective:day('effective_on').notNull(),
  kind:asciiKey('kind',{length:20}).notNull(),source:asciiKey('source_key',{length:80}).notNull(),
  part:number('part'),numerator:asciiKey('numerator',{length:96}).notNull(),denominator:asciiKey('denominator',{length:96}).notNull(),
  details:json('details').$type<{year:string;from:string;through:string;revision:string}>().notNull(),
  reversalOf:identifier('reversal_of'),actorId:actor(),at:utcTimestamp('recorded_at').notNull()
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_annual_source').on(t.employeeId,t.kind,t.source,t.part),
 index('ix_annual_statement').on(t.employeeId,t.effective,t.id),index('ix_annual_actor').on(t.actorId),
 uniqueIndex('uq_annual_reversal').on(t.reversalOf),
 foreignKey({name:'fk_annual_reversal',columns:[t.reversalOf],foreignColumns:[t.id]}).onDelete('restrict').onUpdate('restrict')]);
