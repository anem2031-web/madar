import {mysqlTable,index,json,primaryKey,date,uniqueIndex} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,unicodeText,utcTimestamp,version} from './columns.ts';
import {users} from './auth.ts';
import {employees} from './employees.ts';
import {numberingIssuances} from './numbering.ts';
import type {Kind,Stage,Details} from '../../shared/personnel.ts';

const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
export const personnel=mysqlTable('personnel_cases',{
 id:identifier('id').notNull(),
 issuance:identifier('issuance_id').notNull().references(()=>numberingIssuances.id,restrict),
 kind:asciiKey('kind',{length:20}).$type<Kind>().notNull(),
 employee:identifier('employee_id').references(()=>employees.id,restrict),
 related:identifier('related_employee_id').references(()=>employees.id,restrict),
 title:unicodeText('title',{length:150}).notNull(),
 start:date('starts_on',{mode:'string'}).notNull(),
 due:date('due_on',{mode:'string'}).notNull(),
 stage:asciiKey('stage',{length:20}).$type<Stage>().notNull(),
 details:json('details').$type<Details>().notNull(),
 version:version('version'),
 created:utcTimestamp('created_at').notNull()
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_personnel_number').on(t.issuance),
 index('ix_personnel_employee').on(t.employee,t.kind,t.start),index('ix_personnel_related').on(t.related),
 index('ix_personnel_due').on(t.kind,t.stage,t.due,t.id)]);
export const personnelHistory=mysqlTable('personnel_history',{
 caseId:identifier('case_id').notNull().references(()=>personnel.id,restrict),
 revision:version('revision'),actor:identifier('actor_id').notNull().references(()=>users.id,restrict),
 employee:identifier('employee_id').references(()=>employees.id,restrict),
 stage:asciiKey('stage',{length:20}).$type<Stage>().notNull(),
 note:unicodeText('note',{length:1000}).notNull(),
 at:utcTimestamp('occurred_at').notNull(),
},t=>[primaryKey({columns:[t.caseId,t.revision]}),index('ix_personnel_history_actor').on(t.actor,t.at),
 index('ix_personnel_history_employee').on(t.employee,t.at)]);
