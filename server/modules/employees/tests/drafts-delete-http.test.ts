import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import express from 'express';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createApp } from '../../../app.ts';
import { hashPassword } from '../../../core/auth/password.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createMemoryEmployeesStore } from './memory-store.ts';
import { blankEmployeeDraft } from '../../../../client/src/modules/employees/form-data.ts';

const password = 'Synthetic delete HTTP password', configuredOrigin = 'http://localhost:3000';
let passwordHash = ''; const listeners: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
beforeAll(async () => { passwordHash = await hashPassword(password); });
afterEach(async () => {
  for (const listener of listeners.splice(0)) if (listener.listening) {
    const closed = once(listener, 'close'); listener.close(); listener.closeIdleConnections(); await closed;
  }
  vi.restoreAllMocks();
});

async function fixture() {
  const actor: AuthUser = { id: randomUUID(), username: 'DRAFT_DELETE_HTTP', passwordHash, roleId: randomUUID(), roleCode: 'hr',
    accountStatus: 'active', mustChangePassword: false, authVersion: 1,
    rolePermissions: ['employees.read', 'employees.create', 'employees.update'], overrides: [] };
  const store = createMemoryEmployeesStore([actor]);
  let drop = false, dropped = 0;
  const app = express();
  app.use((request, response, next) => {
    if (!drop || request.method !== 'POST' || request.path !== '/api/trpc/employees.draftsDelete') { next(); return; }
    const originalWrite = response.write, originalEnd = response.end, originalFlush = response.flushHeaders;
    const chunks: unknown[][] = [];
    (response as any).write = (...args: unknown[]) => { chunks.push(args); return true; };
    response.flushHeaders = () => {};
    (response as any).end = (...args: unknown[]) => {
      response.write = originalWrite; response.end = originalEnd; response.flushHeaders = originalFlush;
      if (response.statusCode === 200) { drop = false; dropped++; request.socket.destroy(); return response; }
      for (const chunk of chunks) Reflect.apply(originalWrite, response, chunk);
      return Reflect.apply(originalEnd, response, args);
    };
    next();
  });
  app.use(createApp({ authStore: store, employeesStore: store, organizationStore: store.organizationStore,
    authConfig: { origin: configuredOrigin, secret: 'draft-delete-http-secret-'.repeat(3) } }));
  const listener = app.listen(0, '127.0.0.1'); listeners.push(listener); await once(listener, 'listening');
  const address = listener.address(); if (!address || typeof address === 'string') throw new Error('Missing test listener');
  const origin = `http://127.0.0.1:${address.port}`;
  let cookie = '', csrf = '';
  async function send(path: string, input?: unknown, mutation = false, anonymous = false) {
    const response = await fetch(`${origin}/api/trpc/${path}${!mutation && input !== undefined ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''}`, {
      method: mutation ? 'POST' : 'GET', headers: { cookie: anonymous ? '' : cookie, origin: configuredOrigin,
        ...(mutation ? { 'content-type': 'application/json', 'x-madar-csrf': anonymous ? '' : csrf } : {}) },
      ...(mutation ? { body: JSON.stringify(input ?? {}) } : {}), redirect: 'manual',
    });
    const body = await response.json(), next = response.headers.get('set-cookie');
    if (next && !anonymous) cookie = next.split(';')[0];
    if (body.result?.data?.csrfToken && !anonymous) csrf = body.result.data.csrfToken;
    return { response, body };
  }
  await send('auth.session'); expect((await send('auth.login', { username: actor.username, password }, true)).response.status).toBe(200);
  const saved = { schemaVersion: 2 as const, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
    employeeId: null, baseEmployeeVersion: null, step: 0, fields: { ...blankEmployeeDraft(), fullName: 'HTTP_PRIVATE_DELETE_DRAFT' } };
  expect((await send('employees.draftsSave', saved, true)).response.status).toBe(200);
  const deletion = { schemaVersion: 2 as const, operationId: randomUUID(), draftId: saved.draftId, expectedVersion: 1, kind: 'create' as const };
  return { actor, store, origin, send, saved, deletion, credentials: () => ({ cookie, csrf }),
    setDrop: () => { drop = true; }, getDropped: () => dropped };
}

test('delete HTTP rejects anonymous, missing CSRF and GET mutation attempts without removing a draft', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const f = await fixture();
  const anonymous = await f.send('employees.draftsDelete', f.deletion, true, true);
  expect([401, 403]).toContain(anonymous.response.status); expect(anonymous.body).not.toHaveProperty('result');
  expect(anonymous.response.headers.get('cache-control')).toBe('no-store'); expect(anonymous.response.headers.get('location')).toBeNull();
  const missingCsrf = await fetch(`${f.origin}/api/trpc/employees.draftsDelete`, { method: 'POST',
    headers: { cookie: f.credentials().cookie, origin: configuredOrigin, 'content-type': 'application/json' }, body: JSON.stringify(f.deletion) });
  expect(missingCsrf.status).toBe(403); expect(await missingCsrf.json()).not.toHaveProperty('result');
  const get = await f.send('employees.draftsDelete', f.deletion);
  expect(get.response.status).toBe(405); expect(get.body).not.toHaveProperty('result');
  expect(f.store.drafts.has(f.saved.draftId)).toBe(true);
  expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(0);
});

test('delete HTTP returns only a no-store reference and rechecks revoked rights on replay', async () => {
  const f = await fixture(), result = await f.send('employees.draftsDelete', f.deletion, true);
  expect(result.response.status).toBe(200); expect(result.response.headers.get('cache-control')).toBe('no-store');
  expect(result.body.result.data).toEqual({ draftId: f.saved.draftId, version: 1, kind: 'create', deleted: true });
  expect(JSON.stringify(result.body)).not.toContain('HTTP_PRIVATE_DELETE_DRAFT');
  expect((await f.send('employees.draftsDelete', f.deletion, true)).body.result.data).toEqual(result.body.result.data);
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.read', effect: 'deny' }];
  const denied = await f.send('employees.draftsDelete', f.deletion, true);
  expect(denied.response.status).toBe(403); expect(denied.body.error.message).toBe('AUTH_FORBIDDEN'); expect(denied.body).not.toHaveProperty('result');
  expect(f.store.events.filter(e => e.action === 'employees.drafts.delete' && e.result === 'success')).toHaveLength(1);
});

test('delete HTTP safely retries a committed deletion whose successful response was lost', async () => {
  const f = await fixture(); f.setDrop();
  const { cookie, csrf } = f.credentials(), body = JSON.stringify(f.deletion);
  const status = await new Promise<number>(resolve => {
    const request = httpRequest(`${f.origin}/api/trpc/employees.draftsDelete`, { method: 'POST', agent: false,
      headers: { cookie, origin: configuredOrigin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-madar-csrf': csrf } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode ?? 0)); response.on('error', () => resolve(0));
    });
    request.on('error', () => resolve(0)); request.setTimeout(5000, () => request.destroy()); request.end(body);
  });
  expect(status).toBe(0); expect(f.getDropped()).toBe(1); expect(f.store.drafts.has(f.saved.draftId)).toBe(false);
  const replies = await Promise.all(Array.from({ length: 5 }, () => f.send('employees.draftsDelete', f.deletion, true)));
  expect(replies.every(r => r.response.status === 200)).toBe(true);
  expect(replies.every(r => r.body.result.data.draftId === f.saved.draftId && r.body.result.data.deleted === true)).toBe(true);
  expect(f.store.events.filter(e => e.action === 'employees.drafts.delete')).toHaveLength(1);
  expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(1);
  expect(f.store.employees.size).toBe(0);
});

test('delete HTTP rejects extra owner data and rolls back a failed audit with a safe reference', async () => {
  const f = await fixture();
  const malformed = await f.send('employees.draftsDelete', { ...f.deletion, ownerUserId: randomUUID() }, true);
  expect(malformed.response.status).toBe(400); expect(malformed.body.error.message).toBe('EMPLOYEES_INVALID_INPUT');
  expect(f.store.drafts.has(f.saved.draftId)).toBe(true);
  vi.spyOn(console, 'error').mockImplementation(() => {}); f.store.setAuditFailure(true);
  const failed = await f.send('employees.draftsDelete', f.deletion, true);
  expect(failed.response.status).toBe(503); expect(failed.body.error.message).toBe('EMPLOYEES_UNAVAILABLE');
  expect(failed.body).not.toHaveProperty('result'); expect(failed.response.headers.get('cache-control')).toBe('no-store');
  expect(failed.response.headers.get('x-request-id')).toBe(failed.body.error.data.requestId);
  expect(JSON.stringify(failed.body)).not.toMatch(/HTTP_PRIVATE_DELETE_DRAFT|Synthetic|insert into|delete from/i);
  expect(f.store.drafts.has(f.saved.draftId)).toBe(true);
  expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(0);
  f.store.setAuditFailure(false); expect((await f.send('employees.draftsDelete', f.deletion, true)).response.status).toBe(200);
});
