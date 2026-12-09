import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import type { DatabaseConnection } from '../../../core/database/connection.ts';
import { buildEmployeeListQuery, createEmployeesStore } from '../repository.ts';
import { employeeFields } from './fields.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
function recording(answer: (call: Call) => unknown = call => call.sql.startsWith('select') ? [] : write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) {
    const call = { sql: query.sql, params }; calls.push(call); return [answer(call), []];
  } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { db, store: createEmployeesStore(connection), calls };
}
const { employmentStatus: _status, ...editable } = employeeFields('branch-id', 'department-id');

test('directory SQL binds its scope, text cursor and literal LIKE escapes, and uses TiDB LOWER on number search', async () => {
  const { db, store, calls } = recording();
  const input = { branchId: 'branch-id', departmentId: 'department-id', employmentStatus: 'inactive' as const, cursor: '00İ', q: 'İ%_!' };
  await store.transaction(tx => tx.listEmployees(input, 26));
  const query = calls.find(call => call.sql.startsWith('select'))!;
  expect(query.sql).toContain('`employees`.`branch_id` = ?'); expect(query.sql).toContain('`employees`.`department_id` = ?');
  expect(query.sql).toContain('`employees`.`employment_status` = ?'); expect(query.sql).toContain('`employees`.`employee_number_key` > ?');
  expect(query.sql).toContain("LIKE LOWER(?) ESCAPE '!'"); expect(query.sql).toContain("`employees`.`full_name` LIKE ? ESCAPE '!'");
  expect(query.sql).toContain('order by `employees`.`employee_number_key` asc limit ?');
  expect(query.sql).toContain("`employees`.`full_name_en` LIKE ? ESCAPE '!'");
  expect(query.params).toEqual(['branch-id', 'department-id', 'inactive', '00İ', 'İ!%!_!!%', '%İ!%!_!!%', '%İ!%!_!!%', 26]);
  expect(query.sql).not.toMatch(/passport_number|residency_number|biometric_number|offset|select \*/i);
  expect(buildEmployeeListQuery(db, input, 26).toSQL()).toEqual({ sql: query.sql, params: query.params });
});

test('detail reads the approved fields only and locks employee plus matching department/branch relation', async () => {
  const { store, calls } = recording(); await store.transaction(tx => tx.getEmployee('employee-id'));
  const query = calls.find(call => call.sql.startsWith('select'))!;
  expect(query.sql).toContain('`departments`.`branch_id` = `employees`.`branch_id`');
  expect(query.sql).toContain('`employees`.`id` = ?'); expect(query.sql).toContain('for update');
  expect(query.sql).toContain('`employees`.`passport_number`'); expect(query.sql).not.toContain('employee_number_key');
  expect(query.sql).not.toMatch(/created_at|updated_at/); expect(query.params).toEqual(['employee-id', 1]);
  for (const column of ['medical_insurance_annual_cost', 'end_of_service_annual_cost', 'residency_annual_cost', 'housing_daily_cost', 'social_insurance_daily_cost']) {
    expect(query.sql).toContain('`employees`.`' + column + '`');
  }
});

test('general update and status use independent compare-and-swap statements and never modify generated keys', async () => {
  const { store, calls } = recording(); const now = new Date('2026-11-30T10:00:00Z');
  expect(await store.transaction(tx => tx.updateEmployee('employee-id', 4, editable, now))).toBe(true);
  expect(await store.transaction(tx => tx.changeEmployeeStatus('employee-id', 5, 'inactive', now))).toBe(true);
  const updates = calls.filter(call => call.sql.startsWith('update'));
  expect(updates[0].sql.split(' where ')[0]).not.toContain('employment_status');
  expect(updates[0].sql).not.toMatch(/employee_number_key|biometric_number_key|created_at/);
  expect(updates[1].sql.split(' where ')[0]).not.toMatch(/full_name|employee_number|branch_id|department_id/);
  expect(updates.every(call => call.sql.includes('`employees`.`version` = ?') && call.sql.includes('`employees`.`id` = ?'))).toBe(true);
  expect(updates[1].params).toEqual(['inactive', '2026-11-30 10:00:00.000', 'employee-id', 5]);
  const lost = recording(call => call.sql.startsWith('update') ? { affectedRows: 0 } : write);
  expect(await lost.store.transaction(tx => tx.changeEmployeeStatus('employee-id', 1, 'inactive', now))).toBe(false);
});

test('a protected write and outbox share one transaction and fail together', async () => {
  const { store, calls } = recording(call => { if (call.sql.startsWith('insert into `audit_outbox`')) throw new Error('Synthetic outbox failure'); return write; });
  const now = new Date('2026-11-30T10:00:00Z');
  await expect(store.transaction(async tx => {
    await tx.updateEmployee('00000000-0000-4000-8000-000000000001', 1, editable, now);
    await tx.appendAudit({ eventId: '00000000-0000-4000-8000-000000000002', occurredAt: now, actorUserId: '00000000-0000-4000-8000-000000000003',
      actorRoleId: '00000000-0000-4000-8000-000000000004', actorRoleCode: 'hr', module: 'employees', action: 'employees.update',
      entityId: '00000000-0000-4000-8000-000000000001', entityVersion: 2, requestId: '00000000-0000-4000-8000-000000000005',
      result: 'success', reasonCode: null, metadata: { changedFields: ['fullName'] } });
  })).rejects.toThrow();
  expect(calls.at(-1)?.sql).toBe('rollback'); expect(calls.some(call => call.sql === 'commit')).toBe(false);
});
