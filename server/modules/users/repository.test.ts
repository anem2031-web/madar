import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import type { DatabaseConnection } from '../../core/database/connection.ts';
import { createUsersStore } from './repository.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
// Recording driver only: verifies SQL contracts, not TiDB execution or lock semantics.
function recording(answer: (call: Call) => unknown = () => write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) {
    const call = { sql: query.sql, params }; calls.push(call); return [answer(call), []];
  } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { store: createUsersStore(connection), calls };
}

test('management list uses bounded primary-key pagination and never selects credential columns', async () => {
  const user = { id: 'user-id', username: 'HR-USER', roleId: 'role-id', roleCode: 'hr', accountStatus: 'disabled', mustChangePassword: 1, authVersion: 3 };
  const hr = { id: 'role-id', code: 'hr', name: 'HR' }, admin = { id: 'second', code: 'admin', name: 'مدير' };
  const { store, calls } = recording(({ sql }) => sql.startsWith('select')
    ? [['role', JSON.stringify(hr)], ['user', JSON.stringify(user)], ['role', JSON.stringify(admin)],
      ['user', JSON.stringify({ ...user, id: 'first', mustChangePassword: 0 })]] : write);
  const result = await store.transaction(tx => tx.listUsers('cursor-id', 26));
  expect(result).toEqual({ users: [{ ...user, id: 'first', mustChangePassword: false }, { ...user, mustChangePassword: true }], roles: [admin, hr] });
  const query = calls.find(call => call.sql.startsWith('select'))!;
  expect(query.sql).not.toMatch(/password_hash|token_hash|username_normalized/);
  expect(query.sql).toContain('`users`.`id` > ?');
  expect(query.sql).toContain('ORDER BY `users`.`id` ASC LIMIT ?');
  expect(query.sql).toMatch(/UNION ALL.*ORDER BY `roles`\.`code` ASC LIMIT 100/s);
  expect(query.params).toEqual(expect.arrayContaining(['cursor-id', 26]));
  expect(calls).toHaveLength(3);
});

test('role choices survive the end of the account directory', async () => {
  const role = { id: 'role-id', code: 'hr', name: 'HR' };
  const { store } = recording(({ sql }) => sql.startsWith('select') ? [['role', JSON.stringify(role)]] : write);
  expect(await store.transaction(tx => tx.listUsers('last', 26))).toEqual({ users: [], roles: [role] });
});

test('role assignment uses expected auth-version and does not activate or reset the account', async () => {
  const { store, calls } = recording();
  expect(await store.transaction(tx => tx.assignRole('target', 4, 'new-role', new Date('2026-11-23T10:00:00Z')))).toBe(true);
  const query = calls.find(call => call.sql.startsWith('update'))!;
  expect(query.sql).toContain('`users`.`auth_version` = ?');
  expect(query.sql).not.toMatch(/account_status|password_hash|must_change_password/);
  expect(query.params.slice(-2)).toEqual(['target', 4]);
});

test('reset does not activate a disabled account and exposes conflict through affected-row result', async () => {
  const { store, calls } = recording(({ sql }) => sql.startsWith('update') ? { affectedRows: 0, insertId: 0 } : write);
  const fixtureHash = 'fixture-only-not-a-password';
  expect(await store.transaction(tx => tx.resetPassword('target', 9, fixtureHash, new Date('2026-11-23T10:00:00Z')))).toBe(false);
  const query = calls.find(call => call.sql.startsWith('update'))!;
  expect(query.sql).not.toContain('account_status');
  expect(query.sql).not.toContain(fixtureHash);
  expect(query.params).toContain(fixtureHash);
  expect(query.params.slice(-2)).toEqual(['target', 9]);
});

test('account mutation transaction rolls back when its outbox write fails', async () => {
  const { store, calls } = recording(({ sql }) => {
    if (sql.startsWith('insert into `audit_outbox`')) throw new Error('Synthetic outbox failure');
    return write;
  });
  await expect(store.transaction(async tx => {
    await tx.disableUser('00000000-0000-4000-8000-000000000004', 1, new Date('2026-11-23T10:00:00Z'));
    await tx.appendAudit({ eventId: '00000000-0000-4000-8000-000000000001', occurredAt: new Date('2026-11-23T10:00:00Z'),
      actorUserId: '00000000-0000-4000-8000-000000000002', actorRoleId: '00000000-0000-4000-8000-000000000003', actorRoleCode: 'system_admin', module: 'users',
      action: 'users.disable', entityId: '00000000-0000-4000-8000-000000000004', requestId: '00000000-0000-4000-8000-000000000005', result: 'success', reasonCode: null });
  })).rejects.toThrow();
  expect(calls.at(-1)?.sql).toBe('rollback');
  expect(calls.some(call => call.sql.startsWith('insert into `audit_outbox`'))).toBe(true);
  expect(calls.some(call => call.sql === 'commit')).toBe(false);
});
