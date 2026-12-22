import { randomUUID } from 'node:crypto';
import { beforeAll, expect, test } from 'vitest';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import { hashPassword } from '../../../core/auth/password.ts';
import { createAuthService } from '../../auth/service.ts';
import type { AuthRequest, AuthResult } from '../../auth/service.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createLeaveCenterService } from '../service.ts';
import { createMemoryLeaveCenterStore } from './memory-store.ts';

const password = 'Synthetic leave center password'; let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword(password); });
function fixture(options: { permission?: boolean; temporary?: boolean } = {}) {
  const actor: AuthUser = { id: randomUUID(), username: 'LeaveFixture', passwordHash, roleId: randomUUID(), roleCode: 'system_admin',
    accountStatus: 'active', mustChangePassword: options.temporary ?? false, authVersion: 1,
    rolePermissions: options.permission === false ? ['settings.manage'] : ['leave.types.read','leave.types.create','leave.types.update'], overrides: [] };
  const store = createMemoryLeaveCenterStore([actor]); let now = Date.parse('2026-12-09T09:00:00Z');
  const clock = () => new Date(now), auth = createAuthService(store, { origin: 'http://localhost:3000', secret: 'leave-center-test-'.repeat(4), now: clock });
  const service = createLeaveCenterService(store, auth, { now: clock });
  async function login() {
    let request: AuthRequest = { origin: 'http://localhost:3000', peer: '127.0.0.1', requestId: randomUUID() };
    const accept = (result: AuthResult) => { request = { ...request, token: result.token ?? request.token, csrf: result.view.csrfToken }; };
    accept(await auth.session(request)); accept(await auth.login(request, { username: actor.username, password })); return request;
  }
  return { actor, store, auth, service, login, advance(ms: number) { now += ms; } };
}
const input = () => ({ operationId: randomUUID(), name: 'إجازة تجريبية', nameEn: 'Synthetic leave', policy: emptyLeavePolicy() });

test('every read and write requires leave type access without a general settings bypass', async () => {
  const f = fixture({ permission: false }), request = await f.login();
  for (const work of [f.service.list(request), f.service.detail(request, { leaveTypeId: randomUUID() }), f.service.create(request, input())]) {
    await expect(work).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  }
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.events.at(-1)).toMatchObject({ result: 'denied', actorUserId: f.actor.id });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'leave.types.read', effect: 'grant' }, { permissionCode: 'leave.types.create', effect: 'grant' }];
  const created = await f.service.create(request, input());
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'leave.types.read', effect: 'deny' }];
  await expect(f.service.update(request, { ...input(), leaveTypeId: created.leaveType.id, expectedVersion: 1 })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
});
test('anonymous, temporary, expired and revoked sessions cannot read definitions', async () => {
  const f = fixture(), base = { origin: 'http://localhost:3000', peer: '127.0.0.1', requestId: randomUUID() };
  await expect(f.service.list(base)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  const temporary = fixture({ temporary: true }); await expect(temporary.service.list(await temporary.login())).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  const request = await f.login(); f.advance(30 * 60_000);
  await expect(f.service.list(request)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  const active = fixture(), activeRequest = await active.login();
  const session = [...active.store.sessions.values()].find(row => row.userId === active.actor.id)!; session.revokedAt = new Date();
  await expect(active.service.list(activeRequest)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
});
test('CSRF is required before creating or updating a definition', async () => {
  const f = fixture(), request = await f.login(); const withoutCsrf = { ...request, csrf: undefined };
  await expect(f.service.create(withoutCsrf, input())).rejects.toMatchObject({ reason: 'AUTH_CSRF' });
  await expect(f.service.update(withoutCsrf, { ...input(), leaveTypeId: randomUUID(), expectedVersion: 1 })).rejects.toMatchObject({ reason: 'AUTH_CSRF' });
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});
test('create/detail keep a draft-only policy and record nonpersonal definition audit', async () => {
  const f = fixture(), request = await f.login(), value = input(); value.name = '  إجازة تجريبية  ';
  const result = await f.service.create(request, value);
  expect(result).toMatchObject({ changed: true, leaveType: { name: 'إجازة تجريبية', state: 'draft', version: 1, policy: emptyLeavePolicy() } });
  expect((await f.service.detail(request, { leaveTypeId: result.leaveType.id })).leaveType).toEqual(result.leaveType);
  const event = f.store.events.find(row => row.action === 'leave_center.create')!;
  expect(event).toMatchObject({ module: 'leave_center', entityId: result.leaveType.id, entityVersion: 1, afterValues: { nameEn: value.nameEn, state: 'draft' } });
  expect(JSON.stringify(event)).not.toMatch(/passwordHash|token_hash|csrfToken/);
});
test('lists use a bounded cursor and one list audit event rather than one event per row', async () => {
  const f = fixture(), request = await f.login();
  for (let i = 0; i < 28; i++) { const id = `00000000-0000-4000-8000-${i.toString().padStart(12, '0')}`;
    f.store.leaveTypes.set(id, { id, name: `نوع ${i}`, nameEn: `Type ${i}`, policy: emptyLeavePolicy(), state: 'draft', version: 1 }); }
  const before = f.store.events.length, first = await f.service.list(request);
  expect(first.leaveTypes).toHaveLength(25); expect(first.nextCursor).toBe(first.leaveTypes.at(-1)!.id);
  const second = await f.service.list(request, { cursor: first.nextCursor }); expect(second.leaveTypes).toHaveLength(3); expect(second.nextCursor).toBeUndefined();
  expect(f.store.events.length - before).toBe(2); expect(f.store.events.at(-1)?.metadata).toEqual({ count: 3 });
});
test('same operation under concurrent retries creates once, while different input cannot reuse receipt', async () => {
  const f = fixture(), request = await f.login(), value = input();
  const results = await Promise.all(Array.from({ length: 10 }, () => f.service.create(request, value)));
  expect(new Set(results.map(row => row.leaveType.id)).size).toBe(1); expect(f.store.leaveTypes.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  expect(f.store.events.filter(row => row.action === 'leave_center.create')).toHaveLength(1);
  expect(f.store.events.filter(row => row.action === 'leave_center.create.replay')).toHaveLength(9);
  await expect(f.service.create(request, { ...value, nameEn: 'Changed payload' })).rejects.toMatchObject({ reason: 'LEAVE_CENTER_OPERATION_CONFLICT' });
  expect(f.store.receipts.size).toBe(1);
});
test('policy canonicalization makes reordered JSON and equivalent decimals the same write operation', async () => {
  const f = fixture(), request = await f.login(), value = input(); value.policy.maximumDuration = '21.00';
  const created = await f.service.create(request, value);
  const policy = { ...Object.fromEntries(Object.entries(value.policy).reverse()), maximumDuration: '0021' } as typeof value.policy;
  expect(await f.service.create(request, { ...value, policy })).toEqual(created);
});
test('replay rechecks current permission, disabled account and CSRF before returning receipt', async () => {
  const f = fixture(), request = await f.login(), value = input(); await f.service.create(request, value);
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'leave.types.read', effect: 'deny' }];
  await expect(f.service.create(request, value)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  f.store.users.get(f.actor.id)!.overrides = []; f.store.users.get(f.actor.id)!.accountStatus = 'disabled';
  await expect(f.service.create(request, value)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  f.store.users.get(f.actor.id)!.accountStatus = 'active';
  await expect(f.service.create({ ...request, csrf: undefined }, value)).rejects.toMatchObject({ reason: 'AUTH_CSRF' });
  expect(f.store.leaveTypes.size).toBe(1);
});
test('optimistic updates reject stale versions while unchanged values do not increment version', async () => {
  const f = fixture(), request = await f.login(), value = input(), created = (await f.service.create(request, value)).leaveType;
  const unchanged = await f.service.update(request, { ...value, operationId: randomUUID(), leaveTypeId: created.id, expectedVersion: 1 });
  expect(unchanged.changed).toBe(false); expect(unchanged.leaveType.version).toBe(1);
  const update = { ...value, operationId: randomUUID(), leaveTypeId: created.id, expectedVersion: 1, name: 'تعديل' };
  const changed = await f.service.update(request, update); expect(changed.leaveType.version).toBe(2); expect(await f.service.update(request, update)).toEqual(changed);
  await expect(f.service.update(request, { ...update, operationId: randomUUID() })).rejects.toMatchObject({ reason: 'LEAVE_CENTER_CONFLICT' });
  expect(f.store.leaveTypes.get(created.id)?.version).toBe(2);
});
test('two edits from the same version cannot silently overwrite each other', async () => {
  const f = fixture(), request = await f.login(), created = (await f.service.create(request, input())).leaveType;
  const results = await Promise.allSettled(['الأول', 'الثاني'].map(name => f.service.update(request, { ...input(), name, leaveTypeId: created.id, expectedVersion: 1 })));
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1); expect(results.filter(row => row.status === 'rejected')).toHaveLength(1);
  expect(f.store.leaveTypes.get(created.id)?.version).toBe(2);
});
test('unknown definitions and exhausted versions reject without leaving empty write reservations', async () => {
  const f = fixture(), request = await f.login();
  await expect(f.service.detail(request, { leaveTypeId: randomUUID() })).rejects.toMatchObject({ reason: 'LEAVE_CENTER_NOT_FOUND' });
  await expect(f.service.update(request, { ...input(), leaveTypeId: randomUUID(), expectedVersion: 1 })).rejects.toMatchObject({ reason: 'LEAVE_CENTER_NOT_FOUND' });
  expect(f.store.receipts.size).toBe(0);
  const value = input(), created = (await f.service.create(request, value)).leaveType; f.store.leaveTypes.get(created.id)!.version = 4_294_967_295;
  await expect(f.service.update(request, { ...input(), leaveTypeId: created.id, expectedVersion: 4_294_967_295, name: 'New' })).rejects.toMatchObject({ reason: 'LEAVE_CENTER_CONFLICT' });
});
test.each(['audit', 'write', 'receipt'] as const)('unexpected %s failure rolls back data and receipt, allowing the same retry', async kind => {
  const f = fixture(), request = await f.login(), value = input(), prior = f.store.events.length;
  const failure = kind === 'audit' ? f.store.setAuditFailure : kind === 'write' ? f.store.setWriteFailure : f.store.setReceiptFailure;
  failure(true); await expect(f.service.create(request, value)).rejects.toThrow();
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0); expect(f.store.events).toHaveLength(prior);
  failure(false); expect((await f.service.create(request, value)).changed).toBe(true); expect(f.store.leaveTypes.size).toBe(1);
});
test('a corrupt stored replay fails closed rather than returning unchecked data or changing a definition', async () => {
  const f = fixture(), request = await f.login(), value = input(); await f.service.create(request, value);
  const receipt = f.store.receipts.get(value.operationId)!; receipt.response = { changed: true, leaveType: { id: 'bad', state: 'active' } };
  await expect(f.service.create(request, value)).rejects.toThrow('Stored leave write result is invalid.');
  expect(f.store.leaveTypes.size).toBe(1); expect(f.store.events.filter(row => row.action.endsWith('.replay'))).toHaveLength(0);
});
