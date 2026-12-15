import { date, foreignKey, index, int, mysqlTable, primaryKey, smallint, uniqueIndex } from 'drizzle-orm/mysql-core';
import type { TimeVersion } from '../../shared/time-settings/contracts.ts';
import { users } from './auth.ts';
import { asciiKey, identifier, unicodeText, utcTimestamp } from './columns.ts';

export const operationalDayVersions = mysqlTable('operational_day_versions', {
  id: identifier('id').notNull(),
  revision: int('revision', { unsigned: true }).notNull(),
  effectiveDate: date('effective_date', { mode: 'string' }).notNull(),
  startMinute: smallint('start_minute', { unsigned: true }).notNull(),
  timeZone: asciiKey('time_zone', { length: 32 }).$type<TimeVersion['timeZone']>().notNull(),
  calendarKind: asciiKey('calendar_kind', { length: 16 }).$type<TimeVersion['calendarKind']>().notNull(),
  inputCalendar: asciiKey('input_calendar', { length: 16 }).$type<TimeVersion['inputCalendar']>().notNull(),
  inputDate: asciiKey('input_date', { length: 10 }).notNull(),
  conversionVersion: asciiKey('conversion_version', { length: 96 }).notNull(),
  basisRef: unicodeText('basis_ref', { length: 160 }),
  supersedesId: identifier('supersedes_id'),
  createdAt: utcTimestamp('created_at').notNull(),
  createdBy: identifier('created_by').notNull(),
  // NULL preserves the implicit next-day boundary of versions written before 0008.
  endMinute: smallint('end_minute', { unsigned: true }),
}, table => [
  primaryKey({ name: 'pk_operational_day_versions', columns: [table.id] }),
  // Appending expectedRevision + 1 serializes the entire organization's timeline, including its first save.
  uniqueIndex('uq_operational_day_versions_revision').on(table.revision),
  // One immediate successor per corrected version, also supporting the self-referencing FK.
  uniqueIndex('uq_operational_day_versions_supersedes').on(table.supersedesId),
  index('ix_operational_day_versions_effective').on(table.effectiveDate, table.revision),
  index('ix_operational_day_versions_creator').on(table.createdBy),
  foreignKey({ name: 'fk_operational_day_versions_creator', columns: [table.createdBy], foreignColumns: [users.id] })
    .onDelete('restrict').onUpdate('restrict'),
  foreignKey({ name: 'fk_operational_day_versions_previous', columns: [table.supersedesId], foreignColumns: [table.id] })
    .onDelete('restrict').onUpdate('restrict'),
]);
