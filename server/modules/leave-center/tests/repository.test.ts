import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import type { LeaveTypeDefinition } from '../../../../shared/leave-center/contracts.ts';
import type { DatabaseConnection } from '../../../core/database/connection.ts';
import { createLeaveCenterStore } from '../repository.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
function recording(answer: (call: Call) => unknown = () => write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) {
    const call = { sql: query.sql, params }; calls.push(call); return [answer(call), []];
  } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { store: createLeaveCenterStore(connection), calls };
}
const row = (): LeaveTypeDefinition => ({ id: randomUUID(), name: 'إجازة', nameEn: 'Leave', state: 'draft', policy: emptyLeavePolicy(), version: 1 });
// mysql2 decodes JSON columns before Drizzle maps the selected row.
const driverRow = (value: LeaveTypeDefinition) => [value.id, value.name, value.nameEn, value.state, structuredClone(value.policy), value.version];

test('list and locked detail use a bounded primary key without JSON/name filters or offsets', async () => {
  const value = row(), cursor = randomUUID(), f = recording(({ sql }) => sql.startsWith('select') ? [driverRow(value)] : write);
  expect(await f.store.transaction(tx => tx.listLeaveTypes(cursor, 26))).toEqual([value]);
  expect(await f.store.transaction(tx => tx.getLeaveType(value.id))).toEqual(value);
  const [list, detail] = f.calls.filter(call => call.sql.startsWith('select'));
  expect(list!.sql).toContain('`leave_type_definitions`.`id` > ?');
  expect(list!.sql).toContain('order by `leave_type_definitions`.`id` asc limit ?');
  expect(list!.sql).not.toMatch(/offset|like|count\(|json_extract/i); expect(list!.params).toEqual([cursor, 26]);
  expect(detail!.sql).toContain('for update'); expect(detail!.params).toEqual([value.id, 1]);
});
test('repository fails closed on a corrupt stored state or noncanonical policy', async () => {
  const value = row();
  const f = recording(({ sql }) => sql.startsWith('select') ? [[value.id, value.name, value.nameEn, 'active', structuredClone(value.policy), 1]] : write);
  await expect(f.store.transaction(tx => tx.getLeaveType(value.id))).rejects.toThrow('Stored leave definition is invalid.');
  expect(f.calls.at(-1)?.sql).toBe('rollback');
});
test('creation binds policy JSON, author, timestamps and server-created draft without uniqueness probes', async () => {
  const value = row(), actor = randomUUID(), now = new Date('2026-12-09T09:00:00Z'), f = recording();
  await f.store.transaction(tx => tx.insertLeaveType(value, actor, now));
  const call = f.calls.find(call => call.sql.startsWith('insert'))!;
  expect(call.sql).not.toContain(value.name); expect(call.sql).toContain('`created_by`'); expect(call.sql).toContain('`updated_by`');
  expect(call.params).toContain(JSON.stringify(value.policy)); expect(call.params.filter(value => value === actor)).toHaveLength(2);
  expect(call.params).toContain('draft'); expect(call.params.filter(value => value === '2026-12-09 09:00:00.000')).toHaveLength(2);
  expect(f.calls.some(call => call.sql.startsWith('select'))).toBe(false);
});
test('update compare-and-swap protects version/state and leaves creation metadata untouched', async () => {
  const value = row(), actor = randomUUID(), now = new Date('2026-12-09T09:00:00Z'), f = recording();
  expect(await f.store.transaction(tx => tx.updateLeaveType(value.id, 4, { name: value.name, nameEn: value.nameEn, policy: value.policy }, actor, now))).toBe(true);
  const call = f.calls.find(call => call.sql.startsWith('update'))!, [set, where] = call.sql.split(' where ');
  expect(set).toContain('`updated_by`'); expect(set).not.toMatch(/created_by|created_at|`state`/);
  expect(where).toContain('`leave_type_definitions`.`version` = ?'); expect(where).toContain('`leave_type_definitions`.`state` = ?');
  expect(call.params.slice(-3)).toEqual([value.id, 4, 'draft']);
  const lost = recording(({ sql }) => sql.startsWith('update') ? { affectedRows: 0, insertId: 0 } : write);
  expect(await lost.store.transaction(tx => tx.updateLeaveType(value.id, 4, value, actor, now))).toBe(false);
});
test('outbox failure rolls a definition update back in the same database transaction', async () => {
  const value = row(), actor = randomUUID(), now = new Date('2026-12-09T09:00:00Z');
  const f = recording(({ sql }) => { if (sql.startsWith('insert into `audit_outbox`')) throw new Error('Synthetic outbox failure'); return write; });
  await expect(f.store.transaction(async tx => {
    await tx.updateLeaveType(value.id, 1, value, actor, now);
    await tx.appendAudit({ eventId: randomUUID(), occurredAt: now, actorUserId: actor, actorRoleId: randomUUID(), actorRoleCode: 'system_admin',
      module: 'leave_center', action: 'leave_center.update', entityId: value.id, entityVersion: 2, requestId: randomUUID(), result: 'success', reasonCode: null,
      afterValues: { name: value.name, nameEn: value.nameEn, state: 'draft', policy: value.policy, version: 2 }, metadata: { operationId: randomUUID(), changed: true } });
  })).rejects.toThrow();
  expect(f.calls.at(-1)?.sql).toBe('rollback'); expect(f.calls.some(call => call.sql === 'commit')).toBe(false);
  expect(f.calls.some(call => call.sql.startsWith('insert into `audit_outbox`'))).toBe(true);
});
