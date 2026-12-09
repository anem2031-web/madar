import { foreignKey, index, json, mysqlTable, primaryKey } from 'drizzle-orm/mysql-core';
import type { LeavePolicy } from '../../shared/leave-center/contracts.ts';
import { users } from './auth.ts';
import { asciiKey, identifier, unicodeText, utcTimestamp, version } from './columns.ts';

export const leaveTypeDefinitions = mysqlTable('leave_type_definitions', {
  id: identifier('id').notNull(),
  name: unicodeText('name', { length: 150 }).notNull(),
  nameEn: unicodeText('name_en', { length: 150 }).notNull(),
  state: asciiKey('state', { length: 8 }).$type<'draft'>().notNull(),
  policyJson: json('policy_json').$type<LeavePolicy>().notNull(),
  version: version('version'),
  createdAt: utcTimestamp('created_at').notNull(), updatedAt: utcTimestamp('updated_at').notNull(),
  createdBy: identifier('created_by').notNull(), updatedBy: identifier('updated_by').notNull(),
}, table => [
  primaryKey({ name: 'pk_leave_type_definitions', columns: [table.id] }),
  // Support the actor foreign keys. List/detail use the primary key; policy JSON is not searched.
  index('ix_leave_types_created_by').on(table.createdBy),
  index('ix_leave_types_updated_by').on(table.updatedBy),
  foreignKey({ name: 'fk_leave_types_created_by', columns: [table.createdBy], foreignColumns: [users.id] }).onDelete('restrict').onUpdate('restrict'),
  foreignKey({ name: 'fk_leave_types_updated_by', columns: [table.updatedBy], foreignColumns: [users.id] }).onDelete('restrict').onUpdate('restrict'),
]);
