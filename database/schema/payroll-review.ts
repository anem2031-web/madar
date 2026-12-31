import {bigint,date,foreignKey,index,int,json,mysqlTable,primaryKey,uniqueIndex} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,unicodeText,utcTimestamp,version} from './columns.ts';
import {users} from './auth.ts';
import {payrollDrafts,payrollLines,payrollPolicies} from './payroll.ts';
import {numberingIssuances} from './numbering.ts';
import type {Line} from '../../shared/payroll/contracts.ts';

const restrict={onUpdate:'restrict',onDelete:'restrict'} as const;
const key=()=>({draftId:identifier('draft_id').notNull(),revision:int('revision',{unsigned:true}).notNull()});
const person=()=>({...key(),employeeId:identifier('employee_id').notNull()});
const state=()=>asciiKey('state',{length:24}).notNull();
const stamp=()=>({actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),at:utcTimestamp('recorded_at').notNull()});
const event=()=>({...stamp(),action:asciiKey('action',{length:32}).notNull(),previous:asciiKey('previous',{length:24}),state:state(),reason:unicodeText('reason',{length:500})});
const ref=(name:string)=>asciiKey(name,{length:100}).notNull();
export const sourceGuard=mysqlTable('payroll_source_guard',{id:int('id').primaryKey(),version:version('version')});
export const reviews=mysqlTable('payroll_reviews',{
  ...key(),maker:identifier('maker_id').notNull().references(()=>users.id,restrict),
  digest:asciiKey('source_digest',{length:64}).notNull(),
  policyRevision:int('policy_revision',{unsigned:true}).notNull().references(()=>payrollPolicies.revision,restrict),
  due:date('due_on',{mode:'string'}).notNull(),payOn:date('planned_on',{mode:'string'}).notNull(),
  summary:json('summary').notNull(),state:state(),version:version('version'),
  issuanceId:identifier('issuance_id').references(()=>numberingIssuances.id,restrict)
},t=>[primaryKey({columns:[t.draftId,t.revision]}),
 foreignKey({name:'fk_review_run',columns:[t.draftId],foreignColumns:[payrollDrafts.id]}).onDelete('restrict').onUpdate('restrict'),
 uniqueIndex('uq_review_no').on(t.issuanceId),index('ix_review_maker').on(t.maker),index('ix_review_policy').on(t.policyRevision),
 index('ix_review_state').on(t.state,t.draftId,t.revision)]);
export const reviewEvents=mysqlTable('payroll_review_events',{...key(),version:version('version'),...event()},t=>[
 primaryKey({columns:[t.draftId,t.revision,t.version]}),index('ix_review_actor').on(t.actorId,t.at),
 foreignKey({name:'fk_review_event',columns:[t.draftId,t.revision],foreignColumns:[reviews.draftId,reviews.revision]}).onDelete('restrict').onUpdate('restrict')]);
export const matches=mysqlTable('payroll_matches',{...person(),state:state(),version:version('version')},t=>[
 primaryKey({columns:[t.draftId,t.revision,t.employeeId]}),index('ix_match_state').on(t.draftId,t.revision,t.state,t.employeeId),
 foreignKey({name:'fk_match_review',columns:[t.draftId,t.revision],foreignColumns:[reviews.draftId,reviews.revision]}).onDelete('restrict').onUpdate('restrict'),
 foreignKey({name:'fk_match_line',columns:[t.draftId,t.revision,t.employeeId],foreignColumns:[payrollLines.draftId,payrollLines.revision,payrollLines.employeeId]}).onDelete('restrict').onUpdate('restrict')]);
const matchCols=[matches.draftId,matches.revision,matches.employeeId] as const;
export const entries=mysqlTable('payroll_bank_entries',{
 id:identifier('id').primaryKey(),...person(),source:ref('source'),reference:ref('transaction_ref'),batch:ref('batch_ref'),lineKey:ref('line_key'),
 amount:bigint('amount',{mode:'number',unsigned:true}).notNull(),date:date('executed_on',{mode:'string'}),
 originalId:identifier('original_id'),state:state(),version:version('version')
},t=>[uniqueIndex('uq_bank_operation').on(t.source,t.reference,t.lineKey),index('ix_bank_original').on(t.originalId),
 index('ix_bank_match').on(t.draftId,t.revision,t.employeeId,t.state),
 foreignKey({name:'fk_bank_original',columns:[t.originalId],foreignColumns:[t.id]}).onDelete('restrict').onUpdate('restrict'),
 foreignKey({name:'fk_bank_match',columns:[t.draftId,t.revision,t.employeeId],foreignColumns:[...matchCols]}).onDelete('restrict').onUpdate('restrict')]);
export const matchEvents=mysqlTable('payroll_match_events',{
 id:identifier('id').primaryKey(),...person(),entryId:identifier('bank_entry_id').references(()=>entries.id,restrict),
 version:version('match_version'),...event()
},t=>[uniqueIndex('uq_match_event').on(t.draftId,t.revision,t.employeeId,t.version),index('ix_match_actor').on(t.actorId,t.at),
 index('ix_match_bank').on(t.entryId,t.at),
 foreignKey({name:'fk_event_match',columns:[t.draftId,t.revision,t.employeeId],foreignColumns:[...matchCols]}).onDelete('restrict').onUpdate('restrict')]);
export const slips=mysqlTable('payroll_slips',{
 id:identifier('id').primaryKey(),...person(),...stamp(),version:version('match_version'),
 issuanceId:identifier('issuance_id').notNull().references(()=>numberingIssuances.id,restrict),
 snapshot:json('snapshot').$type<{line:Line;month:string;run:string;number:string;paid:number;returned:number}>().notNull()
},t=>[uniqueIndex('uq_slip_match').on(t.draftId,t.revision,t.employeeId,t.version),
 uniqueIndex('uq_slip_issue').on(t.issuanceId),index('ix_slip_actor').on(t.actorId,t.at),index('ix_slip_employee').on(t.employeeId,t.at),
 foreignKey({name:'fk_slip_match',columns:[t.draftId,t.revision,t.employeeId],foreignColumns:[...matchCols]}).onDelete('restrict').onUpdate('restrict')]);
