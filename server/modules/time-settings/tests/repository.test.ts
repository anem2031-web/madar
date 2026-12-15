import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/mysql2';
import type { Pool } from 'mysql2/promise';
import { expect, test } from 'vitest';
import type { TimeVersion } from '../../../../shared/time-settings/contracts.ts';
import type { DatabaseConnection } from '../../../core/database/connection.ts';
import { conversionVersion } from '../../../core/operational-day/index.ts';
import { createAuthService } from '../../auth/service.ts';
import { createTimeSettingsStore, isTimeVersionConflict } from '../repository.ts';

type Call = { sql: string; params: unknown[] };
const write = { affectedRows: 1, insertId: 0 };
function recording(answer: (call: Call) => unknown = () => write) {
  const calls: Call[] = [];
  const client = { async query(query: { sql: string }, params: unknown[] = []) {
    const call = { sql: query.sql, params };
    calls.push(call);
    return [answer(call), []];
  } };
  const db = drizzle({ client: client as unknown as Pool });
  const connection: DatabaseConnection = { db, transaction: db.transaction.bind(db), ping: async () => {}, close: async () => {} };
  return { store: createTimeSettingsStore(connection), calls, reads: () => calls.filter(call => call.sql.startsWith('select')) };
}
function permissionFixture(grant: boolean, effect: 'deny' | 'grant' | null, revoked = false) {
  const now = new Date('2026-12-15T08:01:00Z'), stamp = '2026-12-15 08:00:00.000';
  const userId = randomUUID(), roleId = randomUUID(), token = Buffer.alloc(32, 3).toString('base64url');
  const actor = [randomUUID(), createHash('sha256').update(token).digest(), userId, 'authenticated', 1,
    stamp, '2026-12-15 16:00:00.000', stamp, stamp, '2026-12-15 08:30:00.000', revoked ? stamp : null, 1,
    userId, 'TEST', 'test', 'unused', roleId, 'active', 0, 1, stamp, stamp];
  const permission = 'settings.manage';
  const access = ['hr', grant ? permission : null, effect];
  const f = recording(({ sql }) => {
    if (!sql.startsWith('select')) return write;
    if (!sql.includes('sessions')) return [access];
    return [sql.includes('for update') ? actor : [...actor, ...access]];
  });
  const auth = createAuthService(f.store, { secret: randomUUID(), origin: 'http://localhost:3000' });
  const request = { requestId: randomUUID(), peer: '127.0.0.1', token };
  return { reads: f.reads, check: (mode: 'read' | 'write') => f.store.transaction(tx =>
    auth.authorizeInTransaction(tx, request, permission, now, undefined, mode)) };
}

test('time reads evaluate only the requested grant and override without locking shared rows', async () => {
  const f = permissionFixture(false, 'grant');
  await expect(f.check('read')).resolves.toMatchObject({ user: { roleCode: 'hr' } });
  expect(f.reads()).toHaveLength(1);
  const [{ sql, params }] = f.reads() as [Call];
  expect(sql).toContain('role_permissions');
  expect(sql).toContain('user_permission_overrides');
  expect(sql).not.toContain('for update');
  expect(params.filter(value => value === 'settings.manage')).toHaveLength(2);
  await expect(permissionFixture(true, 'deny').check('read')).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(permissionFixture(false, null).check('read')).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
});

test('a fresh time write locks only the session and user, and checks revocation and denial', async () => {
  const f = permissionFixture(true, null);
  await expect(f.check('write')).resolves.toMatchObject({ user: { rolePermissions: ['settings.manage'] } });
  expect(f.reads()).toHaveLength(2);
  expect(f.reads()[0]!.sql).toMatch(/sessions.*join .*users.*for update/i);
  expect(f.reads()[0]!.sql).not.toMatch(/roles|role_permissions|user_permission_overrides/);
  expect(f.reads()[1]!.sql).not.toContain('for update');
  await expect(permissionFixture(true, 'deny').check('write')).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(permissionFixture(true, null, true).check('write')).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
});

const version = (): TimeVersion => ({
  id: randomUUID(), revision: 3, effectiveDate: '2026-11-20', startMinute: 270, endMinute: 120, timeZone: 'Asia/Riyadh',
  calendarKind: 'gregorian', inputCalendar: 'gregorian', inputDate: '2026-11-20', conversionVersion,
  basisRef: 'مرجع تجريبي', supersedesId: randomUUID(), createdBy: randomUUID(), createdAt: '2026-12-15T12:15:02.123Z',
});
const driverRow = (v: TimeVersion) => [v.id, v.revision, v.effectiveDate, v.startMinute, v.timeZone, v.calendarKind,
  v.inputCalendar, v.inputDate, v.conversionVersion, v.basisRef, v.supersedesId, '2026-12-15 12:15:02.123', v.createdBy, v.endMinute];

test('an unconfigured timeline has revision zero, no neighbors and no inserted defaults', async () => {
  const f = recording(() => []);
  await f.store.transaction(async tx => {
    expect(await tx.getLatestRevision()).toBe(0);
    expect(await tx.getEffectiveVersion('2026-12-01', 0)).toBeNull();
    expect(await tx.getNextVersion('2026-12-01', 0)).toBeNull();
    expect(await tx.listVersions(undefined, 26, 0)).toEqual([]);
  });
  expect(f.reads()[0].sql).toContain('order by `operational_day_versions`.`revision` desc limit ?');
  expect(f.reads()[3].params).toEqual([0, 0, 26]);
  expect(f.calls.some(call => /^(insert|update|delete)/i.test(call.sql))).toBe(false);
});

test('neighbor searches cap every level at the requested snapshot, choosing the latest correction per date', async () => {
  const v = version(), f = recording(() => [driverRow(v)]);
  await f.store.transaction(async tx => {
    expect(await tx.getEffectiveVersion(v.effectiveDate, 4)).toEqual(v);
    expect(await tx.getNextVersion('2026-11-19', 4)).toEqual(v);
  });
  const [effective, next] = f.reads();
  expect(effective.params).toEqual([v.effectiveDate, 4, 1]);
  expect(effective.sql).toMatch(/`effective_date` <= \?.*`revision` <= \?.*`effective_date` desc, .*`revision` desc limit \?/);
  expect(next.params).toEqual(['2026-11-19', 4, 1, 4, 1]);
  expect(next.sql).toMatch(/`effective_date` = \(select .*`effective_date` > \?.*`revision` <= \?.*`effective_date` asc limit \?\).*`revision` <= \?.*`revision` desc limit \?/);
});

test('one keyset query returns author and supersession at the same historical revision', async () => {
  const v = version(), older = { ...v, revision: 1, id: v.supersedesId!, supersedesId: null, endMinute: null };
  const f = recording(() => [[...driverRow(v), 'Creator', null], [...driverRow(older), 'Other', v.id]]);
  expect(await f.store.transaction(tx => tx.listVersions(5, 26, 8))).toEqual([
    { ...v, createdByName: 'Creator', superseded: false }, { ...older, createdByName: 'Other', superseded: true },
  ]);
  expect(f.reads()).toHaveLength(1);
  const [list] = f.reads();
  expect(list.params).toEqual([8, 8, 5, 26]);
  expect(list.sql).toMatch(/inner join `users` .*left join .*`successor`.`supersedes_id` = .*`successor`.`revision` <= \?/);
  expect(list.sql).toMatch(/where .*`revision` <= \?.*`revision` < \?.*`revision` desc limit \?/);
  expect(list.sql).not.toMatch(/offset|count\(|password_hash/i);
});

test.each([null, 0, 270, 1439])('preserves the exact stored end including legacy NULL (%s)', async endMinute => {
  const row = { ...version(), endMinute }, f = recording(() => [driverRow(row)]);
  expect(await f.store.transaction(tx => tx.getEffectiveVersion(row.effectiveDate, 3))).toEqual(row);
});

test.each([null, -1, 1.5, 1440])('requires a valid explicit end on new writes (%s)', async endMinute => {
  const f = recording();
  await expect(f.store.transaction(tx => tx.insertVersion({ ...version(), endMinute }))).rejects.toThrow();
  expect(f.calls.map(call => call.sql)).toEqual(['begin', 'rollback']);
});

test.each([{ startMinute: 1440 }, { endMinute: 1440 }, { endMinute: -1 }, { endMinute: 1.5 },
  { revision: 0 }, { inputDate: '2026-11-19' }, { basisRef: null },
  { conversionVersion: 'unknown-reference' }])('invalid stored values fail closed (%j)', async patch => {
  const f = recording(() => [driverRow({ ...version(), ...patch })]);
  await expect(f.store.transaction(tx => tx.getEffectiveVersion('2026-12-01', 5))).rejects.toThrow();
  expect(f.calls.at(-1)?.sql).toBe('rollback');
});

test('a correction appends one bound row and rolls back with its enclosing transaction', async () => {
  const v = version(), f = recording();
  await expect(f.store.transaction(async tx => {
    expect(await tx.insertVersion(v)).toBe(true);
    throw new Error('abort');
  })).rejects.toThrow('abort');
  expect(f.calls.map(call => call.sql.split(' ')[0])).toEqual(['begin', 'insert', 'rollback']);
  const insert = f.calls[1];
  expect(insert.params).toEqual(driverRow(v));
  expect(insert.sql).not.toContain(v.basisRef);
  expect(insert.sql).not.toMatch(/ignore|on duplicate key|replace/i);
});

test.each(['revision', 'supersedes'])('only the two expected uniqueness races are conflicts (%s)', async suffix => {
  const problem = { errno: 1062, sqlMessage: "Duplicate entry '3' for key 'operational_day_versions.uq_operational_day_versions_" + suffix + "'" };
  const f = recording(({ sql }) => { if (sql.startsWith('insert')) throw problem; return write; });
  expect(await f.store.transaction(tx => tx.insertVersion(version()))).toBe(false);
  expect(isTimeVersionConflict({ cause: problem })).toBe(true);
  expect(isTimeVersionConflict({ code: 'ER_DUP_ENTRY', message: "Duplicate entry '3' for key 'uq_operational_day_versions_" + suffix + "'" })).toBe(true);
  expect(isTimeVersionConflict({ ...problem, errno: 1205 })).toBe(false);
});

test('unknown duplicate errors propagate and cannot commit the enclosing operation', async () => {
  const problem = { errno: 1062, sqlMessage: "Duplicate entry 'x' for key 'PRIMARY'" };
  const f = recording(({ sql }) => { if (sql.startsWith('insert')) throw problem; return write; });
  await expect(f.store.transaction(tx => tx.insertVersion(version()))).rejects.toThrow();
  expect(f.calls.at(-1)?.sql).toBe('rollback');
  const cycle = { cause: {} };
  cycle.cause = cycle;
  expect(isTimeVersionConflict(cycle)).toBe(false);
});

const source = (file: string) => readFileSync(new URL('../../../../database/migrations/' + file, import.meta.url), 'utf8');

test('migration 0007 only adds the timeline and builds supporting indexes before foreign keys', () => {
  const previous = JSON.parse(source('meta/0006_snapshot.json'));
  const snapshot = JSON.parse(source('meta/0007_snapshot.json'));
  const { operational_day_versions: added, ...existing } = snapshot.tables;
  expect(snapshot.prevId).toBe(previous.id);
  expect(existing).toEqual(previous.tables);
  expect(Object.keys(added.columns)).toHaveLength(13);
  expect(added.indexes.uq_operational_day_versions_revision).toMatchObject({ isUnique: true, columns: ['revision'] });
  expect(added.indexes.uq_operational_day_versions_supersedes).toMatchObject({ isUnique: true, columns: ['supersedes_id'] });
  expect(added.indexes.ix_operational_day_versions_effective.columns).toEqual(['effective_date', 'revision']);
  expect(added.indexes.ix_operational_day_versions_creator.columns).toEqual(['created_by']);
  expect(Object.keys(added.foreignKeys)).toHaveLength(2);
  const entry = JSON.parse(source('meta/_journal.json')).entries[7];
  expect(entry).toMatchObject({ idx: 7, tag: '0007_operational_day_versions', when: 1797332477238 });
  const sql = source(entry.tag + '.sql');
  expect(createHash('sha256').update(sql).digest('hex')).toBe('47e475e1d15ac097a79720d148a448bf963cc49c686ec2659bf96808d0a1f6be');
  expect(sql.split('--> statement-breakpoint').map(part => part.trim().split(' ').slice(0, 2).join(' ')))
    .toEqual(['CREATE TABLE', 'CREATE INDEX', 'CREATE INDEX', 'ALTER TABLE', 'ALTER TABLE']);
});

test('migration 0008 adds only the nullable end minute without rewriting historical versions', () => {
  const previous = JSON.parse(source('meta/0007_snapshot.json'));
  const snapshot = JSON.parse(source('meta/0008_snapshot.json'));
  expect(snapshot.id).not.toBe(previous.id);
  expect(snapshot.prevId).toBe(previous.id);
  const { end_minute: added, ...existing } = snapshot.tables.operational_day_versions.columns;
  expect(added).toEqual({ name: 'end_minute', type: 'smallint unsigned', primaryKey: false,
    notNull: false, autoincrement: false });
  snapshot.tables.operational_day_versions.columns = existing;
  expect(snapshot.tables).toEqual(previous.tables);
  const entry = JSON.parse(source('meta/_journal.json')).entries[8];
  expect(entry).toMatchObject({ idx: 8, tag: '0008_operational_day_end', when: 1797340800932 });
  const sql = source(entry.tag + '.sql');
  expect(sql.trim()).toBe('ALTER TABLE `operational_day_versions` ADD `end_minute` smallint unsigned;');
  expect(createHash('sha256').update(sql).digest('hex')).toBe('d4299a4ab84f5a89418667e5bff13003c2b5b82bcb56fab1e7535314e8c8726c');
});
