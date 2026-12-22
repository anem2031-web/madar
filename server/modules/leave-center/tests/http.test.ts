import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import express from 'express';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import { initialRolePermissions } from '../../../../shared/permissions/catalog.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createApp } from '../../../app.ts';
import { hashPassword } from '../../../core/auth/password.ts';
import { DatabaseAcquisitionError } from '../../../core/database/acquisition.ts';
import { createMemoryLeaveCenterStore } from './memory-store.ts';

const password = 'Synthetic leave center HTTP password';
const configuredOrigin = 'http://localhost:3000';
const listeners: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
let passwordHash = '';

beforeAll(async () => { passwordHash = await hashPassword(password); });
afterEach(async () => {
  for (const listener of listeners.splice(0)) if (listener.listening) {
    const closed = once(listener, 'close');
    listener.close(); listener.closeIdleConnections(); await closed;
  }
  vi.restoreAllMocks();
});

async function fixture() {
  const make = (username: string, roleCode: 'system_admin' | 'hr', overrides: AuthUser['overrides'] = [], temporary = false): AuthUser => ({
    id: randomUUID(), username, passwordHash, roleId: randomUUID(), roleCode, accountStatus: 'active',
    mustChangePassword: temporary, authVersion: 1, rolePermissions: [...initialRolePermissions[roleCode]], overrides,
  });
  const store = createMemoryLeaveCenterStore([
    make('MANAGER', 'system_admin'), make('HR01', 'hr'), make('TEMP', 'system_admin', [], true),
    make('DENIED', 'system_admin', [{ permissionCode: 'leave.types.read', effect: 'deny' }]),
    make('BLOCKED', 'hr', [{ permissionCode: 'leave.types.read', effect: 'deny' }]),
  ]);
  let drop = false, dropped = 0;
  const app = express();
  app.use((request, response, next) => {
    if (!drop || request.method !== 'POST' || request.path !== '/api/trpc/leaveCenter.create') { next(); return; }
    const originalWrite = response.write, originalEnd = response.end, originalFlush = response.flushHeaders;
    const chunks: unknown[][] = [];
    (response as any).write = (...args: unknown[]) => { chunks.push(args); return true; };
    response.flushHeaders = () => {};
    (response as any).end = (...args: unknown[]) => {
      response.write = originalWrite; response.end = originalEnd; response.flushHeaders = originalFlush;
      const requestId = response.getHeader('x-request-id');
      const committed = store.events.some(event => event.requestId === requestId && event.action === 'leave_center.create' && event.result === 'success');
      if (drop && response.statusCode === 200 && committed) { drop = false; dropped++; request.socket.destroy(); return response; }
      for (const chunk of chunks) Reflect.apply(originalWrite, response, chunk);
      return Reflect.apply(originalEnd, response, args);
    };
    next();
  });
  app.use(createApp({ authStore: store, leaveCenterStore: store,
    authConfig: { origin: configuredOrigin, secret: 'leave-center-http-test-secret-'.repeat(3) } }));
  const listener = app.listen(0, '127.0.0.1'); listeners.push(listener); await once(listener, 'listening');
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('Missing HTTP fixture listener.');
  const origin = `http://127.0.0.1:${address.port}`;
  async function client(username?: string) {
    let cookie = '', csrf = '';
    async function send(path: string, input?: unknown, mutation = false, headers: Record<string, string> = {}) {
      const response = await fetch(`${origin}/api/trpc/${path}${!mutation && input !== undefined ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''}`, {
        method: mutation ? 'POST' : 'GET', headers: { cookie, origin: configuredOrigin,
          ...(mutation ? { 'content-type': 'application/json', 'x-madar-csrf': csrf } : {}), ...headers },
        ...(mutation ? { body: JSON.stringify(input ?? {}) } : {}), redirect: 'manual',
      });
      const body = await response.json(), next = response.headers.get('set-cookie');
      if (next) cookie = next.split(';')[0];
      if (body.result?.data?.csrfToken) csrf = body.result.data.csrfToken;
      return { response, body };
    }
    await send('auth.session');
    if (username) expect((await send('auth.login', { username, password }, true)).response.status).toBe(200);
    const mutateWithoutRetry = (path: string, input: unknown) => new Promise<number | undefined>((resolve, reject) => {
      const body = JSON.stringify(input);
      const request = httpRequest(`${origin}/api/trpc/${path}`, { method: 'POST', agent: false,
        headers: { cookie, origin: configuredOrigin, 'content-type': 'application/json', 'x-madar-csrf': csrf,
          'content-length': Buffer.byteLength(body) } }, response => {
        response.on('error', reject); response.resume(); response.on('end', () => resolve(response.statusCode));
      });
      request.on('error', reject); request.setTimeout(5000, () => request.destroy(new Error('Synthetic HTTP request timed out.'))); request.end(body);
    });
    return { query: (path: string, input?: unknown) => send(path, input), mutateWithoutRetry,
      mutate: (path: string, input: unknown, headers?: Record<string, string>) => send(path, input, true, headers) };
  }
  const fields = () => ({ name: 'إجازة اصطناعية', nameEn: 'Synthetic leave', policy: emptyLeavePolicy() });
  return { origin, store, client, fields, setDrop: () => { drop = true; }, getDropped: () => dropped };
}

function expectSafeError(result: { response: Response; body: any }, status: number, code: string) {
  expect(result.response.status).toBe(status);
  expect(result.response.headers.get('cache-control')).toBe('no-store');
  expect(result.response.headers.get('location')).toBeNull();
  expect(result.body).not.toHaveProperty('result');
  expect(result.body.error.message).toBe(code);
  expect(result.body.error.data.requestId).toBe(result.response.headers.get('x-request-id'));
  expect(JSON.stringify(result.body)).not.toMatch(/passwordHash|scrypt\$|tokenHash|reservationToken|inputHash|select .* from|insert into/i);
  expect(JSON.stringify(result.body)).not.toContain(password);
}

test('leave-center HTTP requires authentication and current leave type permission for every direct endpoint', async () => {
  const f = await fixture();
  for (const [username, status, code] of [
    [undefined, 401, 'AUTH_REQUIRED'], ['TEMP', 401, 'AUTH_REQUIRED'],
    ['BLOCKED', 403, 'AUTH_FORBIDDEN'], ['DENIED', 403, 'AUTH_FORBIDDEN'],
  ] as const) {
    const api = await f.client(username), leaveTypeId = randomUUID();
    const results = [await api.query('leaveCenter.list', {}), await api.query('leaveCenter.detail', { leaveTypeId }),
      await api.mutate('leaveCenter.create', { operationId: randomUUID(), ...f.fields() }),
      await api.mutate('leaveCenter.update', { operationId: randomUUID(), leaveTypeId, expectedVersion: 1, ...f.fields() })];
    for (const result of results) expectSafeError(result, status, code);
  }
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('independent grants are enforced on direct calls and before replay', async () => {
  const f = await fixture(), api = await f.client('HR01');
  const hr = () => [...f.store.users.values()].find(u => u.username === 'HR01')!;
  const input = { operationId: randomUUID(), ...f.fields() };
  const deny = (permissionCode: string) => ({permissionCode, effect: 'deny' as const});
  hr().overrides = [deny('leave.types.create'), deny('leave.types.update')];
  expect((await api.query('leaveCenter.list', {})).response.status).toBe(200);
  expectSafeError(await api.mutate('leaveCenter.create', input), 403, 'AUTH_FORBIDDEN');
  hr().overrides = [deny('leave.types.update')];
  const created = await api.mutate('leaveCenter.create', input);
  expect(created.response.status).toBe(200);
  const leaveTypeId = created.body.result.data.leaveType.id;
  const update = {...input, operationId:randomUUID(), leaveTypeId, expectedVersion:1, nameEn:'Edited'};
  expectSafeError(await api.mutate('leaveCenter.update', update), 403, 'AUTH_FORBIDDEN');
  hr().overrides = [deny('leave.types.create')];
  expectSafeError(await api.mutate('leaveCenter.create', input), 403, 'AUTH_FORBIDDEN');
  expect((await api.mutate('leaveCenter.update', update)).response.status).toBe(200);
  hr().overrides = [deny('leave.types.update')];
  expectSafeError(await api.mutate('leaveCenter.update', update), 403, 'AUTH_FORBIDDEN');
  expect((await api.query('leaveCenter.detail',{leaveTypeId})).response.status).toBe(200);
  expect(f.store.receipts.size).toBe(2);
  expect(f.store.events.some(e=>e.action==='leave_center.update' && e.result==='denied')).toBe(true);
});

test('HR without general settings can save gross-wage policy drafts and HTTP versions prevent lost edits', async () => {
  const f = await fixture(), api = await f.client('HR01');
  const fields = { ...f.fields(), name: '  غياب اصطناعي  ', nameEn: '  Synthetic absence  ', policy: {
    ...emptyLeavePolicy(), payMode: 'deduction' as const, payPercentage: '200', repeatDeductionPercentage: '200',
    includeWorkerCosts: true, repeatIncludeWorkerCosts: false, repetitionNotes: 'Awaiting a documented repetition window',
  } };
  const created = await api.mutate('leaveCenter.create', { operationId: randomUUID(), ...fields });
  expect(created.response.status).toBe(200); expect(created.response.headers.get('cache-control')).toBe('no-store');
  const row = created.body.result.data.leaveType;
  expect(row).toMatchObject({ name: fields.name.trim(), nameEn: fields.nameEn.trim(), state: 'draft', version: 1,
    policy: { wageBasis: 'gross', payMode: 'deduction', includeWorkerCosts: true } });
  expect(Number(row.policy.payPercentage)).toBe(200);
  const detail = await api.query('leaveCenter.detail', { leaveTypeId: row.id });
  expect(detail.response.status).toBe(200); expect(detail.body.result.data.leaveType).toEqual(row);
  const unchanged = await api.mutate('leaveCenter.update', { operationId: randomUUID(), leaveTypeId: row.id, expectedVersion: 1,
    name: row.name, nameEn: row.nameEn, policy: row.policy });
  expect(unchanged.response.status).toBe(200); expect(unchanged.body.result.data.changed).toBe(false);
  expect(unchanged.body.result.data.leaveType.version).toBe(1);
  const updated = await api.mutate('leaveCenter.update', { operationId: randomUUID(), leaveTypeId: row.id, expectedVersion: 1,
    name: 'إجازة معدلة', nameEn: 'Updated leave', policy: row.policy });
  expect(updated.response.status).toBe(200); expect(updated.body.result.data.leaveType.version).toBe(2);
  expectSafeError(await api.mutate('leaveCenter.update', { operationId: randomUUID(), leaveTypeId: row.id, expectedVersion: 1,
    name: 'Stale edit', nameEn: 'Stale edit', policy: row.policy }), 409, 'LEAVE_CENTER_CONFLICT');
  expect((await api.query('leaveCenter.list', {})).body.result.data.leaveTypes).toHaveLength(1);
  expect((await api.query('auth.session')).body.result.data.state).toBe('authenticated');
});

test('create and update reject missing CSRF and foreign origin before any business write', async () => {
  const f = await fixture(), api = await f.client('MANAGER');
  const input = { operationId: randomUUID(), ...f.fields() };
  expectSafeError(await api.mutate('leaveCenter.create', input, { 'x-madar-csrf': '' }), 403, 'AUTH_CSRF');
  expectSafeError(await api.mutate('leaveCenter.create', input, { origin: 'https://untrusted.invalid' }), 403, 'AUTH_CSRF');
  expectSafeError(await api.mutate('leaveCenter.update', { ...input, leaveTypeId: randomUUID(), expectedVersion: 1 }, { 'x-madar-csrf': '' }), 403, 'AUTH_CSRF');
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('HTTP rejects unknown top-level and nested policy keys, invalid percentages, active-state injection and numeric coercion', async () => {
  const f = await fixture(), api = await f.client('MANAGER'), input = { operationId: randomUUID(), ...f.fields() };
  for (const invalid of [
    { ...input, category: 'annual' }, { ...input, state: 'active' },
    { ...input, policy: { ...input.policy, arbitraryFormula: 'process.env.AUTH_SECRET' } },
    { ...input, policy: { ...input.policy, payMode: 'deduction', payPercentage: '201' } },
    { ...input, policy: { ...input.policy, payMode: 'partial', payPercentage: '100' } },
    { ...input, policy: { ...input.policy, payMode: 'partial', payPercentage: { value: 50 } } },
    { ...input, policy: { ...input.policy, wageBasis: 'basic' } },
    { ...input, policy: { ...input.policy, maximumDuration: '-1' } },
    { ...input, policy: { ...input.policy, schemaVersion: 2 } },
  ]) expectSafeError(await api.mutate('leaveCenter.create', invalid), 400, 'LEAVE_CENTER_INVALID_INPUT');
  expectSafeError(await api.query('leaveCenter.list', { cursor: { id: randomUUID() } }), 400, 'LEAVE_CENTER_INVALID_INPUT');
  expectSafeError(await api.query('leaveCenter.detail', { leaveTypeId: randomUUID(), includePrivate: true }), 400, 'LEAVE_CENTER_INVALID_INPUT');
  expectSafeError(await api.mutate('leaveCenter.update', { ...input, leaveTypeId: randomUUID(), expectedVersion: '1' }), 400, 'LEAVE_CENTER_INVALID_INPUT');
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('actor-bound receipts reject changed input and recheck permission and CSRF before returning a previous result', async () => {
  const f = await fixture(), api = await f.client('MANAGER'), input = { operationId: randomUUID(), ...f.fields() };
  const first = await api.mutate('leaveCenter.create', input);
  expect(first.response.status).toBe(200);
  const replay = await api.mutate('leaveCenter.create', input);
  expect(replay.response.status).toBe(200); expect(replay.body.result.data).toEqual(first.body.result.data);
  expectSafeError(await api.mutate('leaveCenter.create', { ...input, nameEn: 'Another payload' }), 409, 'LEAVE_CENTER_OPERATION_CONFLICT');
  const other = await f.client('HR01');
  const rejectedActor = await other.mutate('leaveCenter.create', input);
  expectSafeError(rejectedActor, 409, 'LEAVE_CENTER_OPERATION_CONFLICT');
  expect(JSON.stringify(rejectedActor.body)).not.toContain(first.body.result.data.leaveType.id);
  expectSafeError(await api.mutate('leaveCenter.create', input, { 'x-madar-csrf': '' }), 403, 'AUTH_CSRF');
  const manager = [...f.store.users.values()].find(row => row.username === 'MANAGER')!;
  manager.overrides = [{ permissionCode: 'leave.types.read', effect: 'deny' }];
  expectSafeError(await api.mutate('leaveCenter.create', input), 403, 'AUTH_FORBIDDEN');
  expectSafeError(await api.query('leaveCenter.detail', { leaveTypeId: first.body.result.data.leaveType.id }), 403, 'AUTH_FORBIDDEN');
  expect(f.store.leaveTypes.size).toBe(1); expect(f.store.receipts.size).toBe(1);
});

test('one lost committed HTTP reply followed by concurrent retries produces one draft and the same result', async () => {
  const f = await fixture(), api = await f.client('MANAGER'), input = { operationId: randomUUID(), ...f.fields() };
  f.setDrop(); await expect(api.mutateWithoutRetry('leaveCenter.create', input)).rejects.toThrow();
  expect(f.getDropped()).toBe(1); expect(f.store.leaveTypes.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  const results = await Promise.all(Array.from({ length: 5 }, () => api.mutate('leaveCenter.create', input)));
  expect(results.every(result => result.response.status === 200)).toBe(true);
  expect(results.every(result => JSON.stringify(result.body.result.data) === JSON.stringify(results[0].body.result.data))).toBe(true);
  expect(f.store.leaveTypes.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  expect(f.store.events.filter(event => event.action === 'leave_center.create' && event.result === 'success')).toHaveLength(1);
  expect(f.store.events.filter(event => event.action === 'leave_center.create.replay' && event.result === 'success')).toHaveLength(5);
});

test('audit failure rolls back the draft and receipt while unexpected store details stay private', async () => {
  const f = await fixture(), api = await f.client('MANAGER'), input = { operationId: randomUUID(), ...f.fields() };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  f.store.setAuditFailure(true);
  expectSafeError(await api.mutate('leaveCenter.create', input), 503, 'LEAVE_CENTER_UNAVAILABLE');
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
  f.store.setAuditFailure(false);
  const hidden = 'SELECT private_value FROM secret_schema.private_table';
  vi.spyOn(f.store, 'transaction').mockRejectedValueOnce(new Error(hidden));
  const failed = await api.mutate('leaveCenter.create', input);
  expectSafeError(failed, 503, 'LEAVE_CENTER_UNAVAILABLE'); expect(JSON.stringify(failed.body)).not.toContain(hidden);
  expect(f.store.leaveTypes.size).toBe(0); expect(f.store.receipts.size).toBe(0);
  expect((await api.mutate('leaveCenter.create', input)).response.status).toBe(200);
});

test('database admission errors remain safe referenced503 responses for leave-center HTTP', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let code: 'DB_BUSY' | 'DB_WAIT_TIMEOUT' | 'DB_CLOSED' = 'DB_BUSY';
  const broken = { async transaction(): Promise<never> { throw new DatabaseAcquisitionError(code); } };
  const listener = createApp({ authStore: broken, leaveCenterStore: broken,
    authConfig: { origin: configuredOrigin, secret: 'leave-center-admission-secret-'.repeat(3) } }).listen(0, '127.0.0.1');
  listeners.push(listener); await once(listener, 'listening');
  const address = listener.address(); if (!address || typeof address === 'string') throw new Error('Missing HTTP listener.');
  for (const nextCode of ['DB_BUSY', 'DB_WAIT_TIMEOUT', 'DB_CLOSED'] as const) {
    code = nextCode;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/trpc/leaveCenter.list`);
    expectSafeError({ response, body: await response.json() }, 503, code);
  }
});
