import {date,index,int,mysqlTable,primaryKey,uniqueIndex} from 'drizzle-orm/mysql-core';
import {identifier,asciiKey,utcTimestamp,version} from './columns.ts';
import {employees} from './employees.ts';
import {annualPolicies} from './leave-configuration.ts';
import {users} from './auth.ts';
import {numberingIssuances} from './numbering.ts';

const restrict={onDelete:'restrict',onUpdate:'restrict'} as const;
const employee=()=>identifier('employee_id').notNull().references(()=>employees.id,restrict);
const issuance=()=>identifier('issuance_id').notNull().references(()=>numberingIssuances.id,restrict);
const period=()=>({start:date('starts_on',{mode:'string'}).notNull(),end:date('ends_on',{mode:'string'}).notNull()});
const state=()=>asciiKey('state',{length:24}).notNull();
const amount=(prefix:string)=>({
  numerator:asciiKey(prefix+'_numerator',{length:96}).notNull(),
  denominator:asciiKey(prefix+'_denominator',{length:96}).notNull()
});

// Source identity and approved duration. The request workflow owns changes to these rows.
export const leaveRequests=mysqlTable('leave_requests',{
  evidence:asciiKey('evidence_mode',{length:12}),
  id:identifier('id').notNull(),employeeId:employee(),issuanceId:issuance(),
  policyId:identifier('policy_id').notNull().references(()=>annualPolicies.id,restrict),
  submittedBy:identifier('submitted_by').notNull().references(()=>users.id,restrict),
  submittedAt:utcTimestamp('submitted_at').notNull(),...period(),
  days:int('days',{unsigned:true}).notNull(),state:state(),revision:version('revision')
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_request_number').on(t.issuanceId),
  index('ix_request_overlap').on(t.employeeId,t.state,t.start),index('ix_request_policy').on(t.policyId),
  index('ix_request_submitter').on(t.submittedBy,t.submittedAt)]);

const value=amount('amount');
export const settlements=mysqlTable('settlements',{
  id:identifier('id').notNull(),employeeId:employee(),issuanceId:issuance(),...period(),
  unit:asciiKey('unit',{length:12}).notNull(),state:state(),...value,
  createdAt:utcTimestamp('created_at').notNull(),revision:version('revision')
},t=>[primaryKey({columns:[t.id]}),uniqueIndex('uq_settlement_number').on(t.issuanceId),
  index('ix_settlement_queue').on(t.state,t.createdAt,t.id),index('ix_settlement_employee').on(t.employeeId,t.start,t.end)]);

const covered=amount('covered'),shortfall=amount('shortfall');
export const annualReferrals=mysqlTable('annual_referrals',{
  requestId:identifier('request_id').notNull().references(()=>leaveRequests.id,restrict),
  decisionRevision:int('decision_revision',{unsigned:true}).notNull(),
  settlementId:identifier('settlement_id').notNull().references(()=>settlements.id,restrict),
  actorId:identifier('actor_id').notNull().references(()=>users.id,restrict),
  at:utcTimestamp('recorded_at').notNull(),
  coveredN:covered.numerator,coveredD:covered.denominator,shortfallN:shortfall.numerator,shortfallD:shortfall.denominator
},t=>[primaryKey({columns:[t.requestId,t.decisionRevision]}),index('ix_referral_settlement').on(t.settlementId),
  index('ix_referral_actor').on(t.actorId,t.at)]);
