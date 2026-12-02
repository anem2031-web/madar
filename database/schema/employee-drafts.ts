import { foreignKey, index, int, json, mysqlTable, primaryKey, tinyint } from 'drizzle-orm/mysql-core';
import type { EmployeeDraftFields } from '../../shared/employees/drafts.ts';
import { users } from './auth.ts';
import { employees } from './employees.ts';
import { identifier, utcTimestamp, version } from './columns.ts';

export const employeeDrafts = mysqlTable('employee_drafts', {
  id: identifier('id').notNull(), ownerUserId: identifier('owner_user_id').notNull(),
  employeeId: identifier('employee_id'), baseEmployeeVersion: int('base_employee_version', { unsigned: true }),
  step: tinyint('step', { unsigned: true }).notNull(), fields: json('fields_json').$type<EmployeeDraftFields>().notNull(),
  version: version('version'), createdAt: utcTimestamp('created_at').notNull(), updatedAt: utcTimestamp('updated_at').notNull(),
}, table => [
  primaryKey({ name: 'pk_employee_drafts', columns: [table.id] }),
  // Own drafts: WHERE owner_user_id=? AND id>? ORDER BY id LIMIT 26. Also supports owner FK.
  index('ix_employee_drafts_owner_id').on(table.ownerUserId, table.id),
  // Support employee FK; no unscoped draft search or JSON indexes.
  index('ix_employee_drafts_employee').on(table.employeeId),
  foreignKey({ name: 'fk_employee_drafts_owner', columns: [table.ownerUserId], foreignColumns: [users.id] }).onDelete('restrict').onUpdate('restrict'),
  foreignKey({ name: 'fk_employee_drafts_employee', columns: [table.employeeId], foreignColumns: [employees.id] }).onDelete('restrict').onUpdate('restrict'),
]);
