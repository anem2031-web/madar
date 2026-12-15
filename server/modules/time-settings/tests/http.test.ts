import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import express from 'express';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { TimeFields, TimePreview } from '../../../../shared/time-settings/contracts.ts';
import { initialRolePermissions } from '../../../../shared/permissions/catalog.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createApp } from '../../../app.ts';
import { hashPassword } from '../../../core/auth/password.ts';
import { createMemoryTimeSettingsStore } from './memory-store.ts';

const password = 'Synthetic time settings HTTP password';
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
  vi.useRealTimers();
});

async function fixture() {
  const make = (username: string, roleCode: 'system_admin' | 'hr', overrides: AuthUser['overrides'] = [], temporary = false): AuthUser => ({
    id: randomUUID(), username, passwordHash, roleId: randomUUID(), roleCode, accountStatus: 'active',
    mustChangePassword: temporary, authVersion: 1, rolePermissions: [...initialRolePermissions[roleCode]], overrides,
  });
  const store = createMemoryTimeSettingsStore([
    make('MANAGER', 'system_admin'), make('HR01', 'hr'), make('TEMP', 'system_admin', [], true),
    make('DENIED', 'system_admin', [{ permissionCode: 'settings.manage', effect: 'deny' }]),
    make('DELEGATED', 'hr', [{ permissionCode: 'settings.manage', effect: 'grant' }]),
  ]);
  let drop = false, dropped = 0;
  const app = express();
  app.use((request, response, next) => {
    if (!drop || request.method !== 'POST' || request.path !== '/api/trpc/timeSettings.save') { next(); return; }
    const originalWrite = response.write, originalEnd = response.end, originalFlush = response.flushHeaders;
    const chunks: unknown[][] = [];
    (response as any).write = (...args: unknown[]) => { chunks.push(args); return true; };
    response.flushHeaders = () => {};
    (response as any).end = (...args: unknown[]) => {
      response.write = originalWrite; response.end = originalEnd; response.flushHeaders = originalFlush;
      const requestId = response.getHeader('x-request-id');
      const committed = store.events.some(event => event.requestId === requestId && event.action === 'time_settings.save' && event.result === 'success');
      if (drop && response.statusCode === 200 && committed) { drop = false; dropped++; request.socket.destroy(); return response; }
      for (const chunk of chunks) Reflect.apply(originalWrite, response, chunk);
      return Reflect.apply(originalEnd, response, args);
    };
    next();
  });
  app.use(createApp({ authStore: store, timeSettingsStore: store,
    authConfig: { origin: configuredOrigin, secret: 'time-settings-http-test-secret-'.repeat(3) } }));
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
  return { origin, store, client, setDrop: () => { drop = true; }, getDropped: () => dropped };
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


const original: TimeFields = { calendarKind: 'hijri', inputDate: '2026-11-01', inputCalendar: 'gregorian',
  startMinute: 270, endMinute: 270, basisRef: null, basisVerified: false };
type Client = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['client']>>;
async function review(client: Client, fields: TimeFields = original) {
  const response = await client.mutate('timeSettings.preview', fields);
  expect(response.response.status).toBe(200);
  const preview: TimePreview = response.body.result.data;
  const { expectedRevision, supersedesId, previewHash } = preview;
  return { preview, input: { ...fields, expectedRevision, supersedesId, previewHash, operationId: randomUUID() } };
}
async function save(client: Client, fields = original) {
  const { input } = await review(client, fields);
  const result = await client.mutate('timeSettings.save', input);
  expect(result.response.status).toBe(200);
  return result.body.result.data;
}

test('every time endpoint checks the current grant, including after preview and on replay', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  const { input } = await review(user);
  for (const name of [undefined, 'HR01', 'DENIED']) {
    const other = await f.client(name);
    for (const result of [await other.query('timeSettings.current'), await other.query('timeSettings.history', {}),
      await other.query('timeSettings.detail', { revision: 1 }), await other.mutate('timeSettings.preview', original),
      await other.mutate('timeSettings.save', input)]) {
      expectSafeError(result, name ? 403 : 401, name ? 'AUTH_FORBIDDEN' : 'AUTH_REQUIRED');
    }
  }
  expectSafeError(await user.mutate('timeSettings.preview', original, { 'x-madar-csrf': 'invalid' }), 403, 'AUTH_CSRF');
  const delegated = await f.client('DELEGATED');
  expectSafeError(await delegated.mutate('timeSettings.save', input), 409, 'TIME_SETTINGS_CONFLICT');
  const manager = [...f.store.users.values()].find(row => row.username === 'MANAGER')!;
  manager.overrides = [{ permissionCode: 'settings.manage', effect: 'deny' }];
  expectSafeError(await user.mutate('timeSettings.save', input), 403, 'AUTH_FORBIDDEN');
  expect(f.store.versions).toHaveLength(0);
  const delegatedInput = (await review(delegated)).input;
  expect((await delegated.mutate('timeSettings.save', delegatedInput)).response.status).toBe(200);
  const recipient = [...f.store.users.values()].find(row => row.username === 'DELEGATED')!;
  recipient.overrides = [];
  expectSafeError(await delegated.mutate('timeSettings.save', delegatedInput), 403, 'AUTH_FORBIDDEN');
  expectSafeError(await user.mutate('timeSettings.save', input), 403, 'AUTH_FORBIDDEN');
});

test.each(['expired', 'denied'] as const)('the account becomes %s during the locked save check', async failure => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const f = await fixture(), user = await f.client('MANAGER');
  const { input } = await review(user);
  const transaction = f.store.transaction.bind(f.store);
  const checks: boolean[] = [];
  f.store.transaction = work => transaction(tx => work({
    ...tx,
    async readAuthorization(hash, permission, locked) {
      checks.push(locked);
      const session = await tx.getSession(hash);
      const actor = session?.userId && await tx.getUser(session.userId);
      if (!session || !actor) return null;
      if (locked && failure === 'expired') vi.setSystemTime(session.expiresAt);
      const overrides = locked && failure === 'denied' ? [{ permissionCode: permission, effect: 'deny' as const }] : [];
      return { session, user: { ...actor, overrides } };
    },
  }));
  const response = await user.mutate('timeSettings.save', input);
  if (failure === 'expired') expectSafeError(response, 401, 'AUTH_REQUIRED');
  else expectSafeError(response, 403, 'AUTH_FORBIDDEN');
  expect(checks).toEqual([false, true]);
  expect(f.store.versions).toHaveLength(0);
  expect(f.store.receipts.size).toBe(0);
  expect(f.store.events.at(-1)).toMatchObject({ action: 'time_settings.save', result: 'denied' });
});

test('first setup, backdating across a scheduled change, same-date corrections and historical detail', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T11:00:00Z'));
  const f = await fixture(), user = await f.client('MANAGER');
  const empty = await user.query('timeSettings.current');
  expect(empty.body.result.data).toMatchObject({ revision: 0, workday: null, next: null, current: null, initialHistory: null });
  expect(f.store.events.filter(row => row.requestId === empty.response.headers.get('x-request-id')))
    .toMatchObject([{ action: 'time_settings.current', result: 'success' }]);
  const future = await save(user, { ...original, inputDate: '2099-01-01', startMinute: 300, endMinute: 300 });
  const pending = (await user.query('timeSettings.current')).body.result.data;
  expect(pending).toMatchObject({ workday: null, next: { id: future.id }, current: null,
    initialHistory: { atRevision: 1, versions: [{ id: future.id, status: 'scheduled' }] } });
  const first = await review(user);
  expect(first.preview.nextBoundary?.before.minutes).toBe(1440);
  expect(first.preview.nextBoundary?.after.minutes).toBe(1440);
  expect(f.store.versions).toHaveLength(1);
  expect((await user.mutate('timeSettings.save', first.input)).response.status).toBe(200);
  const transition = { ...original, startMinute: 300, endMinute: 300, inputDate: '2026-11-20' };
  const { preview, input } = await review(user, transition);
  expect(preview.days.map(row => row.after?.minutes)).toEqual([1440, 1440, 1440]);
  expect(preview.days[1]?.after?.start).toBe('2026-11-20T05:00+03:00');
  expect(preview.days[1]?.after?.end).toBe('2026-11-21T05:00+03:00');
  const saved = (await user.mutate('timeSettings.save', input)).body.result.data;
  const hijri = { ...transition, inputCalendar: 'hijri' as const, inputDate: preview.hijri };
  expect((await review(user, hijri)).preview.blocked).toBe('unchanged');
  const correction = await review(user, { ...hijri, endMinute: 240 });
  expect(correction.input.supersedesId).toBe(saved.id);
  expectSafeError(await user.mutate('timeSettings.save', { ...correction.input, supersedesId: null }), 409, 'TIME_SETTINGS_CONFLICT');
  expect((await user.mutate('timeSettings.save', correction.input)).response.status).toBe(200);
  expect((await user.query('timeSettings.detail', { revision: 3 })).body.result.data.window.minutes).toBe(1440);
  expect((await user.query('timeSettings.detail', { revision: 4 })).body.result.data.window.minutes).toBe(1380);
  const page = (await user.query('timeSettings.history', {})).body.result.data;
  expect(page.versions.map((row: { status: string }) => row.status)).toEqual(['current', 'superseded', 'previous', 'scheduled']);
  const transaction = vi.spyOn(f.store, 'transaction');
  const opened = await user.query('timeSettings.current');
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(opened.body.result.data.initialHistory).toEqual(page);
  expect(f.store.events.filter(row => row.requestId === opened.response.headers.get('x-request-id'))).toMatchObject([
    { action: 'time_settings.current', result: 'success', entityId: opened.body.result.data.current.id },
    { action: 'time_settings.history', result: 'success', metadata: { count: 4 } },
  ]);
  expect(f.store.events.find(row => row.action === 'time_settings.correct' && row.result === 'success'))
    .toMatchObject({ beforeValues: { startMinute: 300, endMinute: 300 }, afterValues: { startMinute: 300, endMinute: 240 } });
});

test('invalid dates, clock fields, extra parameters, missing evidence and tampering cannot activate settings', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  for (const patch of [{ inputDate: '2025-02-29' }, { startMinute: 1440 }, { startMinute: -1 }, { startMinute: 1.5 },
    { endMinute: 1440 }, { endMinute: -1 }, { endMinute: 1.5 }, { endMinute: '02:00' }, { endMinute: null }, { endMinute: undefined },
    { timeZone: 'UTC' }, { inputDate: '2026-11-31' }, { inputDate: '2026-02-00' }, { basisVerified: true }]) {
    expectSafeError(await user.mutate('timeSettings.preview', { ...original, ...patch }), 400, 'TIME_SETTINGS_INVALID_INPUT');
  }
  expectSafeError(await user.mutate('timeSettings.preview', { ...original, inputDate: '1830-01-01' }), 400, 'TIME_SETTINGS_UNSUPPORTED_DATE');
  const proposal = { ...original, startMinute: 0, calendarKind: 'gregorian' as const, basisRef: 'private-evidence-reference' };
  for (const fields of [proposal, { ...proposal, basisRef: null, basisVerified: true }]) {
    const { preview, input } = await review(user, fields);
    expect(preview.blocked).toBe('basis');
    expectSafeError(await user.mutate('timeSettings.save', input), 400, 'TIME_SETTINGS_BASIS_REQUIRED');
  }
  const verified = { ...proposal, basisVerified: true };
  const { input } = await review(user, verified);
  expectSafeError(await user.mutate('timeSettings.save', { ...input, startMinute: 1 }), 409, 'TIME_SETTINGS_CONFLICT');
  expectSafeError(await user.mutate('timeSettings.save', { ...input, endMinute: 1 }), 409, 'TIME_SETTINGS_CONFLICT');
  expect(f.store.receipts.size).toBe(0);
  await save(user, verified);
  expect(f.store.versions[0]?.startMinute).toBe(0);
  expect(JSON.stringify(f.store.events)).not.toContain(proposal.basisRef);
});

test('the server blocks overlaps on either side and preserves the effective version during a review gap', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T03:00:00+03:00'));
  const f = await fixture(), user = await f.client('MANAGER');
  await save(user);
  await save(user, { ...original, inputDate: '2027-02-01', startMinute: 270, endMinute: 120 });
  for (const fields of [
    { ...original, inputDate: '2026-12-02', startMinute: 240, endMinute: 120 },
    { ...original, inputDate: '2026-12-02', startMinute: 300, endMinute: 271 },
    { ...original, inputDate: '2027-01-31', startMinute: 300, endMinute: 271 },
  ]) {
    const { input, preview } = await review(user, fields);
    expect(preview.blocked).toBe('overlap');
    expectSafeError(await user.mutate('timeSettings.save', input), 409, 'TIME_SETTINGS_CONFLICT');
  }
  expect(f.store.receipts.size).toBe(2);
  expect(f.store.versions).toHaveLength(2);
  const { input } = await review(user, { ...original, inputDate: '2026-12-02', endMinute: 120 });
  expect((await user.mutate('timeSettings.save', input)).response.status).toBe(200);
  expectSafeError(await user.mutate('timeSettings.save', { ...input, endMinute: 121 }), 409, 'TIME_SETTINGS_OPERATION_CONFLICT');
  const opened = (await user.query('timeSettings.current')).body.result.data;
  expect(opened).toMatchObject({ current: { revision: 3, endMinute: 120 }, outsideWorkday: true, workday: null,
    window: null, nextBoundaryAt: '2026-12-03T04:30+03:00', next: { revision: 2 } });
  expect(opened.initialHistory.versions.map((v: { status: string }) => v.status)).toEqual(['current','scheduled','previous']);
  vi.setSystemTime(new Date('2026-12-03T04:30:00+03:00'));
  // The 90-minute gap exceeds the session's inactivity limit.
  expectSafeError(await user.query('timeSettings.current'), 401, 'AUTH_REQUIRED');
  const returning = await f.client('MANAGER');
  expect((await returning.query('timeSettings.current')).body.result.data).toMatchObject({
    workday: '2026-12-03', outsideWorkday: false, window: { minutes: 1290 }, nextBoundaryAt: '2026-12-04T02:00+03:00',
  });
});

test('ten concurrent identical retries, lost reply, stale revision and receipt mismatch', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  const { input } = await review(user);
  const other = await review(user, { ...original, startMinute: 0 });
  f.setDrop();
  await expect(user.mutateWithoutRetry('timeSettings.save', input)).rejects.toThrow();
  expect(f.getDropped()).toBe(1);
  expectSafeError(await user.mutate('timeSettings.save', other.input), 409, 'TIME_SETTINGS_CONFLICT');
  await save(user, { ...original, inputDate: '2027-01-01' });
  const results = await Promise.all(Array.from({ length: 10 }, () => user.mutate('timeSettings.save', input)));
  for (const result of results) expect(result.body.result.data).toMatchObject({ id: f.store.versions[0]?.id, revision: 1 });
  expect(f.store.versions).toHaveLength(2);
  expect(f.store.receipts.size).toBe(2);
  expectSafeError(await user.mutate('timeSettings.save', { ...input, startMinute: 120 }), 409, 'TIME_SETTINGS_OPERATION_CONFLICT');
  const delegated = await f.client('DELEGATED');
  expectSafeError(await delegated.mutate('timeSettings.save', input), 409, 'TIME_SETTINGS_OPERATION_CONFLICT');
  expect(f.store.events.filter(row => row.action === 'time_settings.save.replay')).toHaveLength(10);
});

test('ten independent first saves yield one winner and nine stale previews', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  const changes = await Promise.all(Array.from({ length: 10 }, (_, startMinute) => review(user, { ...original, startMinute })));
  const statuses = await Promise.all(changes.map(async ({ input }) => (await user.mutate('timeSettings.save', input)).response.status));
  expect(statuses.filter(code => code === 200)).toHaveLength(1);
  expect(statuses.filter(code => code === 409)).toHaveLength(9);
  expect(f.store.versions).toHaveLength(1);
  expect(f.store.receipts.size).toBe(1);
});

test('ten submissions of a fresh identical operation return one version and one receipt', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  const { input } = await review(user);
  const replies = await Promise.all(Array.from({ length: 10 }, () => user.mutate('timeSettings.save', input)));
  expect(f.store.versions).toHaveLength(1);
  expect(f.store.receipts.size).toBe(1);
  expect(replies.every(reply => reply.response.status === 200 && reply.body.result.data.id === f.store.versions[0].id)).toBe(true);
});

test('the initial history from current supports stable backward and forward paging across a later correction', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  for (let day = 1; day <= 26; day++) await save(user, { ...original, inputDate: '2026-11-' + String(day).padStart(2, '0') });
  const opened = (await user.query('timeSettings.current')).body.result.data;
  const first = opened.initialHistory;
  expect(first.atRevision).toBe(opened.revision);
  expect(first.versions).toHaveLength(25);
  expect(first.nextCursor).toBe(2);
  await save(user, { ...original, startMinute: 280 });
  const last = (await user.query('timeSettings.history', { atRevision: first.atRevision, beforeRevision: first.nextCursor })).body.result.data;
  expect(last.versions).toHaveLength(1);
  expect(last.versions[0].revision).toBe(1);
  expect(last.versions[0].status).not.toBe('superseded');
  expect(last.nextCursor).toBeUndefined();
  expect((await user.query('timeSettings.history', { atRevision: first.atRevision })).body.result.data).toEqual(first);
  expectSafeError(await user.query('timeSettings.history', { atRevision: 28 }), 400, 'TIME_SETTINGS_INVALID_INPUT');
  expectSafeError(await user.query('timeSettings.history', { beforeRevision: 2 }), 400, 'TIME_SETTINGS_INVALID_INPUT');
  expectSafeError(await user.query('timeSettings.detail', { revision: 28 }), 400, 'TIME_SETTINGS_INVALID_INPUT');
});

test('opening time settings skips the extra latest lookup and requires both read audit events', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  await save(user);
  const transaction = f.store.transaction.bind(f.store);
  const latest = vi.fn(async () => 1);
  const batches: number[] = [];
  f.store.transaction = work => transaction(tx => work({
    ...tx, getLatestRevision: latest,
    async appendAudits(events) { batches.push(events.length); await tx.appendAudits(events); },
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const before = f.store.events.length;
  f.store.setAuditFailure(true);
  expectSafeError(await user.query('timeSettings.current'), 503, 'TIME_SETTINGS_UNAVAILABLE');
  expect(f.store.events).toHaveLength(before);
  f.store.setAuditFailure(false);
  const current = await user.query('timeSettings.current');
  expect(current.body.result.data).toMatchObject({ revision: 1, initialHistory: { atRevision: 1 } });
  expect(f.store.events.slice(before).map(event => event.action)).toEqual(['time_settings.current', 'time_settings.history']);
  expect(batches).toEqual([2, 2]);
  expect(latest).not.toHaveBeenCalled();
});

test('receipt and audit failures roll back the entire transaction', async () => {
  const f = await fixture(), user = await f.client('MANAGER');
  const { input } = await review(user);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const fail of [f.store.setReceiptFailure, f.store.setAuditFailure]) {
    fail(true);
    expectSafeError(await user.mutate('timeSettings.save', input), 503, 'TIME_SETTINGS_UNAVAILABLE');
    expect(f.store.versions).toHaveLength(0);
    expect(f.store.receipts.size).toBe(0);
    fail(false);
  }
  expect((await user.mutate('timeSettings.save', input)).response.status).toBe(200);
});
