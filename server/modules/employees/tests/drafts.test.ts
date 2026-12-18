import { randomUUID } from 'node:crypto';
import { beforeAll, expect, test } from 'vitest';
import { hashPassword } from '../../../core/auth/password.ts';
import { createAuthService } from '../../auth/service.ts';
import type { AuthRequest, AuthResult } from '../../auth/service.ts';
import type { AuthUser } from '../../auth/store.ts';
import { createEmployeesService } from '../service.ts';
import { createMemoryEmployeesStore } from './memory-store.ts';
import { employeeFields } from './fields.ts';
import { blankEmployeeDraft } from '../../../../client/src/modules/employees/form-data.ts';
import { readStoredDraftFields, saveDraftInput } from '../drafts-validation.ts';
import { workerOperatingCostFields } from '../../../../shared/employees/operating-costs.ts';

const password = 'Synthetic drafts password only'; let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword(password); });
async function fixture() {
  const actor = (username: string): AuthUser => ({ id: randomUUID(), username, passwordHash, roleId: randomUUID(), roleCode: 'hr',
    accountStatus: 'active', mustChangePassword: false, authVersion: 1,
    rolePermissions: ['employees.opening.document', 'employees.read', 'employees.create', 'employees.update'], overrides: [] });
  const one = actor('ONE'), two = actor('TWO'), branch = { id: randomUUID(), name: 'اختبار', nameEn: 'Test branch', version: 1 };
  const department = { id: randomUUID(), branchId: branch.id, name: 'اختبار', nameEn: 'Test department', version: 1 };
  const store = createMemoryEmployeesStore([one, two], [branch], [department]);
  const auth = createAuthService(store, { origin: 'http://localhost:3000', secret: 'synthetic-draft-secret-'.repeat(3) });
  const service = createEmployeesService(store, auth);
  async function login(username: string) {
    let req: AuthRequest = { origin: 'http://localhost:3000', peer: randomUUID(), requestId: randomUUID() };
    const accept = (r: AuthResult) => { req = { ...req, token: r.token ?? req.token, csrf: r.view.csrfToken }; };
    accept(await auth.session(req)); accept(await auth.login(req, { username, password })); return req;
  }
  const input = () => ({ schemaVersion: 4 as const, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
    employeeId: null as string | null, baseEmployeeVersion: null as number | null, step: 0, fields: { ...blankEmployeeDraft(), fullName: 'PRIVATE DRAFT', email: 'unfinished@' } });
  const fields = () => employeeFields(branch.id, department.id);
  return { one, two, store, auth, service, input, fields, request: await login('ONE'), other: await login('TWO') };
}

test('partial drafts persist independently and list only safe summaries belonging to current user', async () => {
  const f = await fixture(), input = f.input(); const saved = await f.service.saveDraft(f.request, input);
  expect(f.store.employees.size).toBe(0); expect(saved).toEqual({ draftId: input.draftId, version: 1 });
  const opened = await f.service.openDraft(f.request, { draftId: saved.draftId });
  expect(opened.draft.fields.email).toBe('unfinished@'); expect(opened.conflict).toBe(false);
  expect((await f.service.listDrafts(f.other, {})).drafts).toEqual([]);
  const summary = await f.service.listDrafts(f.request, {});
  expect(summary.drafts).toHaveLength(1); expect(JSON.stringify(summary)).not.toContain('PRIVATE DRAFT');
  expect(JSON.stringify([...f.store.receipts.values()].map(r => r.response))).not.toContain('PRIVATE DRAFT');
  expect(JSON.stringify(f.store.events)).not.toContain('unfinished@');
});

test('legacy saved drafts reopen without losing old fields or writing invented costs', async () => {
  const f = await fixture(), input = f.input();
  const saved = await f.service.saveDraft(f.request, input), stored = f.store.drafts.get(saved.draftId)!;
  const legacyFields = { ...stored.fields };
  for (const field of workerOperatingCostFields) delete (legacyFields as Record<string, unknown>)[field];
  f.store.drafts.set(saved.draftId, { ...stored, fields: legacyFields });
  const opened = await f.service.openDraft(f.request, { draftId: saved.draftId });
  expect(opened.draft.fields.fullName).toBe('PRIVATE DRAFT'); expect(opened.draft.fields.email).toBe('unfinished@');
  for (const field of workerOperatingCostFields) expect(opened.draft.fields[field]).toBe('');
  expect(f.store.drafts.get(saved.draftId)?.fields).toEqual(legacyFields);
  expect(f.store.drafts.get(saved.draftId)?.version).toBe(1);
  expect(() => readStoredDraftFields({ ...opened.draft.fields, housingDailyCost: null })).toThrow('EMPLOYEES_INVALID_INPUT');
  await expect(f.service.saveDraft(f.request, { ...input, schemaVersion: 2 })).rejects.toMatchObject({ reason: 'EMPLOYEES_CLIENT_UPDATE_REQUIRED' });
});
test('ownership is checked even for an administrator and update access never grants another owner draft', async () => {
  const f = await fixture(), input = f.input(); await f.service.saveDraft(f.request, input);
  f.store.users.get(f.two.id)!.roleCode = 'system_admin';
  await expect(f.service.openDraft(f.other, { draftId: input.draftId })).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_NOT_FOUND' });
  await expect(f.service.saveDraft(f.other, { ...input, operationId: randomUUID(), expectedVersion: 1 })).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_CONFLICT' });
  expect(f.store.drafts.get(input.draftId)?.ownerUserId).toBe(f.one.id);
});
test('same request replay and simultaneous updates preserve one draft version; current permission is rechecked', async () => {
  const f = await fixture(), input = f.input(); const result = await Promise.all(Array.from({ length: 5 }, () => f.service.saveDraft(f.request, input)));
  expect(result.every(v => v.version === 1)).toBe(true); expect(f.store.drafts.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  const update = { ...input, expectedVersion: 1 };
  const races = await Promise.allSettled([f.service.saveDraft(f.request, { ...update, operationId: randomUUID(), step: 1 }),
    f.service.saveDraft(f.request, { ...update, operationId: randomUUID(), step: 2 })]);
  expect(races.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect(f.store.drafts.get(input.draftId)?.version).toBe(2);
  f.store.users.get(f.one.id)!.overrides = [{ permissionCode: 'employees.create', effect: 'deny' }];
  await expect(f.service.saveDraft(f.request, input)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(f.service.openDraft(f.request, { draftId: input.draftId })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect((await f.service.listDrafts(f.request, {})).drafts).toEqual([]);
});
test('audit and receipt failures roll back draft writes and leave retry key reusable', async () => {
  for (const failure of ['audit', 'receipt', 'write'] as const) {
    const f = await fixture(), input = f.input();
    if (failure === 'audit') f.store.setAuditFailure(true);
    else if (failure === 'receipt') f.store.setReceiptFailure(true);
    else f.store.setWriteFailure(true);
    await expect(f.service.saveDraft(f.request, input)).rejects.toBeDefined();
    expect(f.store.drafts.size).toBe(0); expect(f.store.receipts.size).toBe(0);
    f.store.setAuditFailure(false); f.store.setReceiptFailure(false); f.store.setWriteFailure(false);
    expect((await f.service.saveDraft(f.request, input)).version).toBe(1);
  }
});
test('final create consumes draft atomically and a lost-response replay cannot create a second employee', async () => {
  const f = await fixture(), input = f.input(); const saved = await f.service.saveDraft(f.request, input);
  const final = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields(), draft: { draftId: saved.draftId, draftVersion: 1 } };
  f.store.setReceiptFailure(true);
  await expect(f.service.create(f.request, final)).rejects.toBeDefined();
  expect(f.store.employees.size).toBe(0); expect(f.store.drafts.size).toBe(1);
  f.store.setReceiptFailure(false);
  const result = await f.service.create(f.request, final);
  expect(f.store.drafts.size).toBe(0); expect(await f.service.create(f.request, final)).toEqual(result); expect(f.store.employees.size).toBe(1);
});
test('a stale draft prevents final save while preserving the original employee and saved draft', async () => {
  const f = await fixture(), employee = await f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() });
  const input = { ...f.input(), employeeId: employee.employeeId, baseEmployeeVersion: 1 };
  await f.service.saveDraft(f.request, input);
  const { employmentStatus: _status, ...fields } = f.fields();
  await f.service.update(f.other, { schemaVersion: 4, operationId: randomUUID(), employeeId: employee.employeeId,
    expectedVersion: 1, employee: { ...fields, fullName: 'Current actual employee' } });
  expect((await f.service.openDraft(f.request, { draftId: input.draftId })).conflict).toBe(true);
  await expect(f.service.update(f.request, { schemaVersion: 4, operationId: randomUUID(), employeeId: employee.employeeId,
    expectedVersion: 1, employee: fields, draft: { draftId: input.draftId, draftVersion: 1 } })).rejects.toMatchObject({ reason: 'EMPLOYEES_CONFLICT' });
  expect(f.store.drafts.size).toBe(1); expect(f.store.employees.get(employee.employeeId)?.fullName).toBe('Current actual employee');
});
test('draft CAS reference cannot be bypassed by final submission or changed receipt data', async () => {
  const f = await fixture(), input = f.input(); await f.service.saveDraft(f.request, input);
  await f.service.saveDraft(f.request, { ...input, operationId: randomUUID(), expectedVersion: 1, step: 2 });
  await expect(f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields(),
    draft: { draftId: input.draftId, draftVersion: 1 } })).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_CONFLICT' });
  await expect(f.service.saveDraft(f.request, { ...input, step: 1 })).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  expect(f.store.employees.size).toBe(0); expect(f.store.drafts.size).toBe(1);
});
test('draft boundaries reject secrets, unknown fields, huge values and malformed envelopes without requiring complete data', () => {
  const input = { schemaVersion: 4, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
    employeeId: null, baseEmployeeVersion: null, step: 0, fields: blankEmployeeDraft() };
  expect(saveDraftInput(input).fields.email).toBe('');
  for (const bad of [{ ...input, password: 'secret' }, { ...input, fields: { ...input.fields, password: 'secret' } },
    { ...input, fields: { ...input.fields, fullName: 'x'.repeat(201) } }, { ...input, fields: { ...input.fields, fullName: 'a\n' } },
    { ...input, step: 3 }, { ...input, employeeId: randomUUID() }]) expect(() => saveDraftInput(bad)).toThrow();
});

test('final update receipt binds the exact draft reference and rechecks read permission before replay', async () => {
  const f = await fixture(), created = await f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() });
  const draft = { ...f.input(), employeeId: created.employeeId, baseEmployeeVersion: 1 };
  await f.service.saveDraft(f.request, draft);
  const { employmentStatus: _status, ...fields } = f.fields();
  const input = { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: { ...fields, fullName: 'Final name' }, draft: { draftId: draft.draftId, draftVersion: 1 } };
  const result = await f.service.update(f.request, input);
  expect(await f.service.update(f.request, input)).toEqual(result);
  await expect(f.service.update(f.request, { ...input, draft: { draftId: randomUUID(), draftVersion: 1 } })).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  f.store.users.get(f.one.id)!.overrides = [{ permissionCode: 'employees.read', effect: 'deny' }];
  await expect(f.service.update(f.request, input)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
});

test('draft v4 preserves setup fields without activating them and checks permissions again on open, replay and completion', async()=>{
  const f=await fixture(), input=f.input(),actor=f.store.users.get(f.one.id)!;
  actor.rolePermissions.push('employees.rest.manage');
  input.step=1; Object.assign(input.fields,{statusFrom:'2026-11-01',restDays:'4,5',restStart:'2026-11-01',openingRef:'private opening reference'});
  const {draftId}=await f.service.saveDraft(f.request,input);
  expect((await f.service.openDraft(f.request,{draftId})).draft.fields).toEqual(input.fields);
  expect(f.store.leave.size).toBe(0);
  f.store.users.get(f.one.id)!.overrides=[{permissionCode:'employees.rest.manage',effect:'deny'}];
  for(const attempt of [f.service.openDraft(f.request,{draftId}),f.service.saveDraft(f.request,input),f.service.create(f.request,{
    operationId:randomUUID(),schemaVersion:4,employee:f.fields(),initial:{start:'2026-11-01'},draft:{draftId,draftVersion:1}})])
    await expect(attempt).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
  expect(f.store.drafts.has(draftId)).toBe(true);
  expect(f.store.employees.size).toBe(0);
  expect(JSON.stringify(f.store.events)).not.toContain('private opening reference');
});
