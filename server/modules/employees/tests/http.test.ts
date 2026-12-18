import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import express from 'express';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createApp } from '../../../app.ts';
import { hashPassword } from '../../../core/auth/password.ts';
import { DatabaseAcquisitionError } from '../../../core/database/acquisition.ts';
import type { AuthUser } from '../../auth/store.ts';
import type { EmployeeFields } from '../../../../shared/employees/contracts.ts';
import { createMemoryEmployeesStore } from './memory-store.ts';
import { employeeFields } from './fields.ts';
import { blankEmployeeDraft } from '../../../../client/src/modules/employees/form-data.ts';
import { employeeFieldDefinitions, employeeFieldKeys } from '../../../../shared/employees/fields.ts';

const password = 'Synthetic employee HTTP password', configuredOrigin = 'http://localhost:3000';
let passwordHash = ''; const listeners: ReturnType<ReturnType<typeof createApp>['listen']>[] = [];
beforeAll(async () => { passwordHash = await hashPassword(password); });
afterEach(async () => {
  for (const listener of listeners.splice(0)) if (listener.listening) { const closed = once(listener, 'close'); listener.close(); listener.closeIdleConnections(); await closed; }
  vi.restoreAllMocks();
});
async function fixture() {
  const actor: AuthUser = { id: randomUUID(), username: 'EMPLOYEE_HTTP', passwordHash, roleId: randomUUID(), roleCode: 'hr', accountStatus: 'active',
    mustChangePassword: false, authVersion: 1, rolePermissions: ['employees.opening.document', 'employees.read', 'employees.create', 'employees.update', 'employees.change_status', 'organization.read'], overrides: [] };
  const branch = { id: randomUUID(), name: 'فرع اصطناعي', nameEn: 'Synthetic branch', version: 1 },
    department = { id: randomUUID(), branchId: branch.id, name: 'قسم اصطناعي', nameEn: 'Synthetic department', version: 1 };
  const store = createMemoryEmployeesStore([actor], [branch], [department]);
  let drop = false, dropped = 0;
  const app = express();
  app.use((request, response, next) => {
    if (!drop || request.method !== 'POST' || request.path !== '/api/trpc/employees.create') { next(); return; }
    const originalWrite = response.write, originalEnd = response.end, originalFlush = response.flushHeaders;
    const chunks: unknown[][] = [];
    (response as any).write = (...args: unknown[]) => { chunks.push(args); return true; }; response.flushHeaders = () => {};
    (response as any).end = (...args: unknown[]) => {
      response.write = originalWrite; response.end = originalEnd; response.flushHeaders = originalFlush;
      if (response.statusCode === 200) { drop = false; dropped++; request.socket.destroy(); return response; }
      for (const chunk of chunks) Reflect.apply(originalWrite, response, chunk);
      return Reflect.apply(originalEnd, response, args);
    };
    next();
  });
  app.use(createApp({ authStore: store, employeesStore: store, organizationStore: store.organizationStore,
    authConfig: { origin: configuredOrigin, secret: 'employee-http-test-secret-'.repeat(3) } }));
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
    const body = await response.json(); const next = response.headers.get('set-cookie');
    if (next && !anonymous) cookie = next.split(';')[0];
    if (body.result?.data?.csrfToken && !anonymous) csrf = body.result.data.csrfToken;
    return { response, body };
  }
  await send('auth.session'); expect((await send('auth.login', { username: actor.username, password }, true)).response.status).toBe(200);
  const fields = (changes: Partial<EmployeeFields> = {}): EmployeeFields => employeeFields(branch.id, department.id,
    { employeeNumber: '000ABC', fullName: 'موظف HTTP', ...changes });
  return { origin, actor, store, send, fields, credentials: () => ({ cookie, csrf }), setDrop: () => { drop = true; }, getDropped: () => dropped };
}

test('employee HTTP APIs enforce authentication, status permission, strict data and PII-free receipts', async () => {
  const f = await fixture();
  const denied = await f.send('employees.list', {}, false, true);
  expect(denied.response.status).toBe(401); expect(denied.body).not.toHaveProperty('result'); expect(denied.response.headers.get('location')).toBeNull();
  const input = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ passportNumber: 'PrivateHttpPassportValue' }) };
  const created = await f.send('employees.create', input, true);
  expect(created.response.status).toBe(200); expect(created.response.headers.get('cache-control')).toBe('no-store');
  expect(Object.keys(created.body.result.data).sort()).toEqual(['changed', 'employeeId', 'version']);
  const id = created.body.result.data.employeeId;
  expect((await f.send('employees.detail', { employeeId: id })).body.result.data.employee.passportNumber).toBe('PrivateHttpPassportValue');
  const update = await f.send('employees.update', { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: id, expectedVersion: 1, employee: f.fields({ employmentStatus: 'inactive' }) }, true);
  expect(update.response.status).toBe(400); expect(update.body.error.message).toBe('EMPLOYEES_INVALID_INPUT');
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.change_status', effect: 'deny' }];
  const rejected = await f.send('employees.changeStatus', { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: id, expectedVersion: 1, employmentStatus: 'inactive' }, true);
  expect(rejected.response.status).toBe(403); expect(rejected.body.error.message).toBe('AUTH_FORBIDDEN');
  expect(rejected.response.headers.get('x-request-id')).toBe(rejected.body.error.data.requestId);
  expect(f.store.employees.get(id)!.employmentStatus).toBe('active');
  expect(JSON.stringify(f.store.events)).not.toContain('PrivateHttpPassportValue');
  expect(JSON.stringify([...f.store.receipts.values()].map(row => row.response))).not.toContain('PrivateHttpPassportValue');
});

test('old clients receive a safe update-required error and missing bilingual reference cannot write', async () => {
  const f = await fixture();
  const old = await f.send('employees.create', { operationId: randomUUID(), employee: f.fields() }, true);
  expect(old.response.status).toBe(400); expect(old.body.error.message).toBe('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
  expect(old.body).not.toHaveProperty('result'); expect(old.response.headers.get('x-request-id')).toBe(old.body.error.data.requestId);
  f.store.branches.values().next().value!.nameEn = null;
  const missing = await f.send('employees.create', { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() }, true);
  expect(missing.response.status).toBe(400); expect(missing.body.error.message).toBe('EMPLOYEES_REFERENCE_INCOMPLETE');
  expect(f.store.employees.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('concurrent duplicate HTTP attempts and a dropped committed response preserve one employee and result reference', async () => {
  const f = await fixture(), input = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() };
  f.setDrop();
  const { cookie, csrf } = f.credentials(); const body = JSON.stringify(input);
  const status = await new Promise<number>(resolve => {
    const request = httpRequest(`${f.origin}/api/trpc/employees.create`, { method: 'POST', agent: false,
      headers: { cookie, origin: configuredOrigin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-madar-csrf': csrf } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode ?? 0)); response.on('error', () => resolve(0));
    });
    request.on('error', () => resolve(0)); request.setTimeout(5000, () => request.destroy()); request.end(body);
  });
  expect(status).toBe(0); expect(f.getDropped()).toBe(1);
  const results = await Promise.all(Array.from({ length: 5 }, () => f.send('employees.create', input, true)));
  expect(results.every(value => value.response.status === 200)).toBe(true);
  expect(f.store.employees.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  expect(results.every(value => value.body.result.data.employeeId === results[0].body.result.data.employeeId)).toBe(true);
  expect(f.store.events.filter(row => row.action === 'employees.create')).toHaveLength(1);
});

test('duplicate conflicts and audit failure retain safe HTTP codes, references and atomic outcomes', async () => {
  const f = await fixture(); await f.send('employees.create', { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() }, true);
  const duplicate = await f.send('employees.create', { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: ' 000abc ' }) }, true);
  expect(duplicate.response.status).toBe(409); expect(duplicate.body.error.message).toBe('EMPLOYEES_DUPLICATE_NUMBER');
  expect(JSON.stringify(duplicate.body)).not.toMatch(/ER_DUP_ENTRY|Duplicate entry|000abc|insert into/i);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  f.store.setAuditFailure(true);
  const failed = await f.send('employees.create', { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: '0002' }) }, true);
  expect(failed.response.status).toBe(503); expect(failed.body.error.message).toBe('EMPLOYEES_UNAVAILABLE');
  expect(f.store.employees.size).toBe(1); expect(f.store.receipts.size).toBe(1);
});

test('employee admission failure stays a safe503 across each central capacity code', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let code: 'DB_BUSY' | 'DB_WAIT_TIMEOUT' | 'DB_CLOSED' = 'DB_BUSY';
  const broken = { async transaction(): Promise<never> { throw new DatabaseAcquisitionError(code); } };
  const listener = createApp({ authStore: broken, employeesStore: broken, authConfig: { origin: configuredOrigin, secret: 'employee-admission-secret-'.repeat(3) } }).listen(0, '127.0.0.1');
  listeners.push(listener); await once(listener, 'listening'); const address = listener.address(); if (!address || typeof address === 'string') throw new Error('Missing listener');
  for (const nextCode of ['DB_BUSY', 'DB_WAIT_TIMEOUT', 'DB_CLOSED'] as const) {
    code = nextCode;
    const response = await fetch(`http://127.0.0.1:${address.port}/api/trpc/employees.list`); const body = await response.json();
    expect(response.status).toBe(503); expect(body.error.message).toBe(code); expect(body).not.toHaveProperty('result');
    expect(response.headers.get('x-request-id')).toBe(body.error.data.requestId);
  }
});

test('draft HTTP routes enforce session, CSRF, fresh permission and safe private summaries', async () => {
  const f = await fixture(), input = { schemaVersion: 4, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
    employeeId: null, baseEmployeeVersion: null, step: 0, fields: { ...blankEmployeeDraft(), fullName: 'PrivateDraftOnly', email: 'partial@' } };
  expect((await f.send('employees.draftsList', {}, false, true)).response.status).toBe(401);
  expect((await f.send('employees.draftsOpen', { draftId: input.draftId }, false, true)).response.status).toBe(401);
  const bad = await fetch(f.origin + '/api/trpc/employees.draftsSave', { method: 'POST', headers: {
    cookie: f.credentials().cookie, origin: configuredOrigin, 'content-type': 'application/json' }, body: JSON.stringify(input) });
  expect(bad.status).toBe(403); expect(f.store.drafts.size).toBe(0);
  expect((await f.send('employees.draftsSave', input, true)).response.status).toBe(200);
  const listed = await f.send('employees.draftsList', {});
  expect(listed.response.headers.get('cache-control')).toBe('no-store'); expect(JSON.stringify(listed.body)).not.toContain('PrivateDraftOnly');
  expect((await f.send('employees.draftsOpen', { draftId: input.draftId })).body.result.data.draft.fields.email).toBe('partial@');
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.create', effect: 'deny' }];
  expect((await f.send('employees.draftsSave', input, true)).response.status).toBe(403);
  expect((await f.send('employees.draftsOpen', { draftId: input.draftId })).response.status).toBe(403);
  expect(JSON.stringify(f.store.events)).not.toContain('PrivateDraftOnly');
});

test('draft HTTP size budget supports multibyte fields and final lost response consumes only once', async () => {
  const f = await fixture(), draft = { schemaVersion: 4, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
    employeeId: null, baseEmployeeVersion: null, step: 2, fields: blankEmployeeDraft() };
  for (const key of employeeFieldKeys) {
    const definition = employeeFieldDefinitions[key];
    if ('max' in definition) draft.fields[key] = 'ع'.repeat(definition.max);
  }
  expect(Buffer.byteLength(JSON.stringify(draft))).toBeGreaterThan(8 * 1024);
  expect((await f.send('employees.draftsSave', draft, true)).response.status).toBe(200);
  expect((await f.send('employees.draftsSave', { ...draft, fields: { ...draft.fields, fullName: 'x'.repeat(40_000) } }, true)).response.status).toBe(413);
  const input = { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields(), draft: { draftId: draft.draftId, draftVersion: 1 } };
  f.setDrop(); await expect(f.send('employees.create', input, true)).rejects.toBeDefined();
  expect(f.store.drafts.size).toBe(0); expect(f.store.employees.size).toBe(1);
  expect((await f.send('employees.create', input, true)).response.status).toBe(200); expect(f.store.employees.size).toBe(1);
});

test('leave data API requires CSRF, section scope and a bound preview, without leaking private references',async()=>{
  const f=await fixture();
  const result=await f.send('employees.create',{schemaVersion:4,initial:{start:'2026-11-01'},operationId:randomUUID(),employee:f.fields()},true);
  const employeeId=result.body.result.data.employeeId;
  const review={employeeId,expectedVersion:1,correction:false,reason:'private evidence',
    change:{section:'opening',value:{mode:'verified',reference:'private source',amount:'10',matched:true,through:'2026-11-30',sources:[],bookings:[]}}};
  const preview=await f.send('employees.previewLeaveData',review,true);
  expect(preview.response.status).toBe(200);
  const write={...review,schemaVersion:4,preview:preview.body.result.data.preview,operationId:randomUUID()};
  expect((await f.send('employees.saveLeaveData',write,true,true)).response.status).not.toBe(200);
  const saved=await f.send('employees.saveLeaveData',write,true);
  expect(saved.response.status).toBe(200);
  expect(saved.body.result.data).toEqual({employeeId,version:2,changed:true});
  f.store.users.get(f.actor.id)!.overrides=[{permissionCode:'employees.opening.document',effect:'deny'}];
  expect((await f.send('employees.saveLeaveData',write,true)).response.status).toBe(403);
  const detail=await f.send('employees.detail',{employeeId});
  expect(detail.response.status).toBe(200);
  expect(JSON.stringify(detail.body)).not.toContain('private source');
  expect(JSON.stringify(f.store.events)).not.toContain('private evidence');
});
