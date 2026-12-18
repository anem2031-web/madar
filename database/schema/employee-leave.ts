import { boolean, date, decimal, foreignKey, index, int, json, mysqlTable, primaryKey } from 'drizzle-orm/mysql-core';
import type { Opening, Revision, Source } from '../../shared/employees/leave-data.ts';
import type { EmployeeStatus } from '../../shared/employees/contracts.ts';
import { users } from './auth.ts';
import { employees } from './employees.ts';
import { identifier, unicodeText, asciiKey, utcTimestamp } from './columns.ts';

const employee = () => identifier('employee_id').notNull().references(() => employees.id, { onDelete: 'restrict', onUpdate: 'restrict' });
const start = () => date('starts_on', { mode: 'string' }).notNull();
const end = () => date('ends_on', { mode: 'string' });
const reference = () => unicodeText('source_ref', { length: 160 }).notNull();
export const statusChanges = mysqlTable('employee_status_changes', {
  employeeId: employee(), start: start(), status: asciiKey('status', { length: 8 }).$type<EmployeeStatus>().notNull(), reference: reference(),
}, t => [primaryKey({ name: 'pk_employee_status_changes', columns: [t.employeeId, t.start] })]);
export const servicePeriods = mysqlTable('employee_service_periods', {
  employeeId: employee(), start: start(), end: end(), reference: reference(),
}, t => [primaryKey({ name: 'pk_employee_service_periods', columns: [t.employeeId, t.start] })]);
export const restSchedules = mysqlTable('employee_rest_schedules', {
  employeeId: employee(), temporary: boolean('temporary').notNull(), start: start(), end: end(),
  days: json('weekdays').$type<number[]>().notNull(), reason: unicodeText('reason', { length: 300 }).notNull(),
}, t => [primaryKey({ name: 'pk_employee_rest_schedules', columns: [t.employeeId, t.temporary, t.start] })]);
export const leaveOpenings = mysqlTable('employee_leave_openings', {
  employeeId: employee(), mode: asciiKey('mode', { length: 12 }).$type<Opening['mode']>().notNull(),
  through: date('covered_through', { mode: 'string' }), reference: reference(), matched: boolean('matched').notNull(),
  sources: json('sources').$type<Source[]>().notNull(),
}, t => [primaryKey({ name: 'pk_employee_leave_openings', columns: [t.employeeId] })]);
export const priorBookings = mysqlTable('employee_prior_bookings', {
  employeeId: employee(), referenceKey: unicodeText('reference_key', { length: 160 }).notNull(),
  reference: reference(), start: start(), end: end().notNull(),
  days: decimal('days', { precision: 8, scale: 2 }).notNull(), included: boolean('included').notNull(),
}, t => [primaryKey({ name: 'pk_employee_prior_bookings', columns: [t.employeeId, t.referenceKey] })]);
export const leaveHistory = mysqlTable('employee_leave_data_history', {
  employeeId: employee(), version: int('employee_version', { unsigned: true }).notNull(),
  section: asciiKey('section', { length: 12 }).$type<Revision['section']>().notNull(),
  actorId: identifier('actor_id').notNull(), createdAt: utcTimestamp('created_at').notNull(),
  reason: unicodeText('reason', { length: 300 }).notNull(),
  before: json('before_json').$type<Revision['before']>(), after: json('after_json').$type<Revision['after']>().notNull(),
}, t => [primaryKey({ name: 'pk_employee_leave_data_history', columns: [t.employeeId, t.version, t.section] }), index('ix_leave_history_actor').on(t.actorId),
  foreignKey({ name: 'fk_leave_history_actor', columns: [t.actorId], foreignColumns: [users.id] }).onDelete('restrict').onUpdate('restrict')]);
