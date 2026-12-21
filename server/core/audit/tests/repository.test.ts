import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { DatabaseConnection } from '../../database/connection.ts';
import { createAuditStore } from '../repository.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
function recording(answer: (call: Call) => unknown = ({ sql }) => sql.startsWith('select') ? [] : write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) { const call = { sql: query.sql, params }; calls.push(call); return [answer(call), []]; } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { store: createAuditStore(connection), calls };
}
test('timeline SQL uses a bounded descending two-column cursor and residual typed filters with a restricted trace and actor name', async () => {
  const { store, calls } = recording();
  const actorId = randomUUID(); const eventId = randomUUID();
  await store.transaction(tx => tx.listEvents({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-24T00:00:00.000Z',
    actorUserId: actorId, module: 'organization', result: 'success', cursor: { occurredAt: '2026-11-20T00:00:00.000Z', eventId } }, 26));
  const query = calls.find(call => call.sql.startsWith('select'))!;
  expect(query.sql).toContain('`audit_events`.`actor_user_id` = ?');
  expect(query.sql).toContain('`audit_events`.`occurred_at` < ?');
  expect(query.sql).toContain('`audit_events`.`event_id` < ?');
  expect(query.sql).toContain('order by `audit_events`.`occurred_at` desc, `audit_events`.`event_id` desc limit ?');
  expect(query.sql).toContain("json_extract(`audit_events`.`metadata`, '$.trace')");
  expect(query.sql).toContain('left join `users`');
  expect(query.sql).toContain("<> 'activity'");
  expect(query.sql).not.toMatch(/before_values|after_values|password_hash|token_hash|offset|like|count\(/i);
  expect(query.params).toEqual(['2026-11-01 00:00:00.000', '2026-11-24 00:00:00.000', actorId, 'organization', 'success', '2026-11-20 00:00:00.000', '2026-11-20 00:00:00.000', eventId, 26]);
});
test('session, page, user, latency, action and control filters apply in SQL before pagination', async () => {
  const { store, calls } = recording();
  const session = 'c'.repeat(32);
  await store.transaction(tx => tx.listEvents({ from:'2026-11-01T00:00:00.000Z', to:'2026-11-24T00:00:00.000Z',
    session, username:'admin', page:'employees', action:'activity.click', control:'save', slow:true }, 26));
  const query = calls.find(c => c.sql.startsWith('select'))!;
  expect(query.sql).toContain('`users`.`username_normalized` = ?');
  for (const field of ['page','control','session','durationMs']) expect(query.sql).toContain('$.trace.'+field);
  expect(query.params).toEqual(expect.arrayContaining(['admin',session,'employees','activity.click','save',1000]));
  expect(query.sql).not.toContain(session);
  expect(query.params.at(-1)).toBe(26);
});
test('detail reads only delivered events by primary key and status accesses state prefixes with a bounded safe failure projection', async () => {
  const { store, calls } = recording(); const eventId = randomUUID();
  expect(await store.transaction(tx => tx.getEvent(eventId))).toBeNull();
  const detail = calls.find(call => call.sql.startsWith('select'))!;
  expect(detail.sql).toContain('from `audit_events` where `audit_events`.`event_id` = ? limit ?');
  expect(detail.sql).not.toContain('audit_outbox');
  expect(await store.transaction(tx => tx.deliveryStatus())).toEqual({
    pending: 0, leased: 0, failed: 0, oldestPendingAt: null, failures: [],
  });
  const status = calls.filter(call => call.sql.startsWith('select') && call.sql.includes('audit_outbox'));
  expect(status).toHaveLength(1);
  expect(status[0].sql).toContain('min(');
  expect(status[0].sql).toContain('`audit_outbox`.`delivery_state` in (?, ?, ?)');
  expect(status[0].params).toEqual(['pending', 'leased', 'failed']);
});
test('oldest pending ignores older failed deliveries and the failure sample stays bounded', async () => {
  const oldest = '2026-11-21 10:00:00.000';
  const { store, calls } = recording(({ sql }) => sql.includes('count(*)')
    ? [['failed', '15', '2026-11-01 00:00:00.000'], ['pending', '3', oldest], ['leased', 2, oldest]]
    : sql.startsWith('select') ? [] : write);
  expect(await store.transaction(tx => tx.deliveryStatus())).toMatchObject({
    pending: 3, leased: 2, failed: 15, oldestPendingAt: oldest,
  });
  const status = calls.filter(call => call.sql.startsWith('select'));
  expect(status).toHaveLength(2);
  expect(status[1].params).toEqual(['failed', 10]);
  expect(status[1].sql).not.toMatch(/before_values|after_values|metadata|lease_token/);
});
