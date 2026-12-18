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

const password = 'Synthetic delete fixture password'; let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword(password); });

async function fixture() {
  const user = (username: string): AuthUser => ({ id: randomUUID(), username, passwordHash, roleId: randomUUID(), roleCode: 'hr',
    accountStatus: 'active', mustChangePassword: false, authVersion: 1,
    rolePermissions: ['employees.opening.document', 'employees.read', 'employees.create', 'employees.update'], overrides: [] });
  const owner = user('DRAFT_OWNER'), other = user('OTHER_ADMIN'); other.roleCode = 'system_admin';
  const branch = { id: randomUUID(), name: 'فرع اصطناعي', nameEn: 'Synthetic branch', version: 1 };
  const department = { id: randomUUID(), branchId: branch.id, name: 'قسم اصطناعي', nameEn: 'Synthetic department', version: 1 };
  const store = createMemoryEmployeesStore([owner, other], [branch], [department]);
  const auth = createAuthService(store, { origin: 'http://localhost:3000', secret: 'synthetic-draft-delete-secret-'.repeat(3) });
  const service = createEmployeesService(store, auth);
  async function login(username: string) {
    let req: AuthRequest = { origin: 'http://localhost:3000', peer: randomUUID(), requestId: randomUUID() };
    const accept = (value: AuthResult) => { req = { ...req, token: value.token ?? req.token, csrf: value.view.csrfToken }; };
    accept(await auth.session(req)); accept(await auth.login(req, { username, password })); return req;
  }
  const request = await login(owner.username), otherRequest = await login(other.username);
  const fields = () => employeeFields(branch.id, department.id);
  async function saved(employeeId: string | null = null, baseEmployeeVersion: number | null = null) {
    const input = { schemaVersion: 4 as const, operationId: randomUUID(), draftId: randomUUID(), expectedVersion: 0,
      employeeId, baseEmployeeVersion, step: 1, fields: { ...blankEmployeeDraft(), fullName: 'PRIVATE_DELETE_FIXTURE', email: 'partial@' } };
    await service.saveDraft(request, input);
    return { input, deletion: { schemaVersion: 4 as const, operationId: randomUUID(), draftId: input.draftId,
      expectedVersion: 1, kind: employeeId ? 'update' as const : 'create' as const } };
  }
  return { owner, other, request, otherRequest, store, service, fields, saved };
}

test('owner deletes creation draft with reference-only result, receipt and audit; another draft stays intact', async () => {
  const f = await fixture(), one = await f.saved(), two = await f.saved();
  const result = await f.service.deleteDraft(f.request, one.deletion);
  expect(result).toEqual({ draftId: one.input.draftId, version: 1, kind: 'create', deleted: true });
  expect(f.store.drafts.has(one.input.draftId)).toBe(false); expect(f.store.drafts.has(two.input.draftId)).toBe(true);
  expect(f.store.employees.size).toBe(0); expect((await f.service.listDrafts(f.request, {})).drafts.map(r => r.id)).toEqual([two.input.draftId]);
  const receipts = [...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete');
  expect(receipts).toHaveLength(1); expect(receipts[0].response).toEqual(result);
  expect(f.store.events.filter(e => e.action === 'employees.drafts.delete' && e.result === 'success')).toHaveLength(1);
  expect(JSON.stringify([receipts, f.store.events])).not.toContain('PRIVATE_DELETE_FIXTURE');
  expect(JSON.stringify([receipts, f.store.events])).not.toContain('partial@');
});

test('another administrator cannot delete or replay the owner deletion receipt', async () => {
  const f = await fixture(), draft = await f.saved();
  await expect(f.service.deleteDraft(f.otherRequest, draft.deletion)).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_NOT_FOUND' });
  expect(f.store.drafts.has(draft.input.draftId)).toBe(true);
  await f.service.deleteDraft(f.request, draft.deletion);
  await expect(f.service.deleteDraft(f.otherRequest, draft.deletion)).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
});

test('delete of an edit draft preserves employee values, version, references and unrelated receipts', async () => {
  const f = await fixture();
  const employee = await f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() });
  const before = structuredClone(f.store.employees.get(employee.employeeId));
  const branchBefore = structuredClone([...f.store.branches]), departmentBefore = structuredClone([...f.store.departments]);
  const draft = await f.saved(employee.employeeId, employee.version);
  expect(await f.service.deleteDraft(f.request, draft.deletion)).toMatchObject({ kind: 'update', deleted: true });
  expect(f.store.employees.get(employee.employeeId)).toEqual(before);
  expect([...f.store.branches]).toEqual(branchBefore); expect([...f.store.departments]).toEqual(departmentBefore);
});

test('kind cannot be changed to bypass creation denial; editing permission alone never authorizes creation draft deletion', async () => {
  const f = await fixture(), draft = await f.saved();
  f.store.users.get(f.owner.id)!.overrides = [{ permissionCode: 'employees.create', effect: 'deny' }];
  await expect(f.service.deleteDraft(f.request, draft.deletion)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(f.service.deleteDraft(f.request, { ...draft.deletion, kind: 'update' })).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_CONFLICT' });
  expect(f.store.drafts.has(draft.input.draftId)).toBe(true);
  expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(0);
});

test('initial deletion needs read permission as well as the matching creation or editing permission', async () => {
  const f = await fixture(), creationDraft = await f.saved();
  f.store.users.get(f.owner.id)!.overrides = [{ permissionCode: 'employees.read', effect: 'deny' }];
  await expect(f.service.deleteDraft(f.request, creationDraft.deletion)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.drafts.has(creationDraft.input.draftId)).toBe(true);
  f.store.users.get(f.owner.id)!.overrides = [];
  const employee = await f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() });
  const editDraft = await f.saved(employee.employeeId, 1);
  f.store.users.get(f.owner.id)!.rolePermissions = ['employees.read', 'employees.create'];
  await expect(f.service.deleteDraft(f.request, editDraft.deletion)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.drafts.has(editDraft.input.draftId)).toBe(true);
});

test('read and type permissions are checked again before returning a receipt after deletion', async () => {
  for (const permissionCode of ['employees.read', 'employees.create']) {
    const f = await fixture(), draft = await f.saved(); await f.service.deleteDraft(f.request, draft.deletion);
    f.store.users.get(f.owner.id)!.overrides = [{ permissionCode, effect: 'deny' }];
    await expect(f.service.deleteDraft(f.request, draft.deletion)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  }
  const f = await fixture(), employee = await f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() });
  const draft = await f.saved(employee.employeeId, 1); await f.service.deleteDraft(f.request, draft.deletion);
  f.store.users.get(f.owner.id)!.rolePermissions = ['employees.read', 'employees.create'];
  await expect(f.service.deleteDraft(f.request, draft.deletion)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
});

test('same-key concurrent deletion and lost-result replay return one outcome without a second delete', async () => {
  const f = await fixture(), draft = await f.saved();
  const results = await Promise.all(Array.from({ length: 8 }, () => f.service.deleteDraft({ ...f.request, requestId: randomUUID() }, draft.deletion)));
  expect(results.every(value => JSON.stringify(value) === JSON.stringify(results[0]))).toBe(true);
  expect(f.store.drafts.has(draft.input.draftId)).toBe(false);
  expect(f.store.events.filter(e => e.action === 'employees.drafts.delete' && e.result === 'success')).toHaveLength(1);
  expect(f.store.events.filter(e => e.action === 'employees.drafts.delete.replay')).toHaveLength(7);
  await expect(f.service.deleteDraft(f.request, { ...draft.deletion, operationId: randomUUID() })).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_NOT_FOUND' });
});

test('a delete receipt cannot be reused for a different draft, kind, or expected version', async () => {
  const f = await fixture(), one = await f.saved(), two = await f.saved(); await f.service.deleteDraft(f.request, one.deletion);
  for (const input of [{ ...one.deletion, draftId: two.input.draftId }, { ...one.deletion, kind: 'update' as const }, { ...one.deletion, expectedVersion: 2 }]) {
    await expect(f.service.deleteDraft(f.request, input)).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  }
  expect(f.store.drafts.has(two.input.draftId)).toBe(true);
});

test('stale draft version rejects delete without changing or removing newer saved values', async () => {
  const f = await fixture(), draft = await f.saved();
  await f.service.saveDraft(f.request, { ...draft.input, operationId: randomUUID(), expectedVersion: 1, step: 2,
    fields: { ...draft.input.fields, fullName: 'NEWER_SAVED_DRAFT' } });
  await expect(f.service.deleteDraft(f.request, draft.deletion)).rejects.toMatchObject({ reason: 'EMPLOYEES_DRAFT_CONFLICT' });
  expect(f.store.drafts.get(draft.input.draftId)).toMatchObject({ version: 2, fields: { fullName: 'NEWER_SAVED_DRAFT' } });
});

test('save versus delete and final create versus delete each have one winner and no partial employee state', async () => {
  const f = await fixture(), draft = await f.saved();
  const results = await Promise.allSettled([
    f.service.saveDraft(f.request, { ...draft.input, operationId: randomUUID(), expectedVersion: 1, step: 2 }),
    f.service.deleteDraft(f.request, draft.deletion),
  ]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(f.store.drafts.get(draft.input.draftId)?.version).toBe(2);
  const next = await f.saved();
  const finalize = { initial: {start:"2026-11-01"}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields(), draft: { draftId: next.input.draftId, draftVersion: 1 } };
  const race = await Promise.allSettled([f.service.create(f.request, finalize), f.service.deleteDraft(f.request, next.deletion)]);
  expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect(f.store.drafts.has(next.input.draftId)).toBe(false);
  expect(f.store.employees.size).toBe(1);
});

test('a deletion that wins before save or finalization cannot resurrect a draft or create an employee', async () => {
  const f = await fixture(), draft = await f.saved();
  const savedRace = await Promise.allSettled([
    f.service.deleteDraft(f.request, draft.deletion),
    f.service.saveDraft(f.request, { ...draft.input, operationId: randomUUID(), expectedVersion: 1, step: 2 }),
  ]);
  expect(savedRace[0].status).toBe('fulfilled'); expect(savedRace[1].status).toBe('rejected');
  expect(f.store.drafts.has(draft.input.draftId)).toBe(false);
  const next = await f.saved();
  const finalizedRace = await Promise.allSettled([
    f.service.deleteDraft(f.request, next.deletion),
    f.service.create(f.request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields(),
      draft: { draftId: next.input.draftId, draftVersion: 1 } }),
  ]);
  expect(finalizedRace[0].status).toBe('fulfilled'); expect(finalizedRace[1].status).toBe('rejected');
  expect(f.store.drafts.has(next.input.draftId)).toBe(false); expect(f.store.employees.size).toBe(0);
});

test('audit, receipt completion and repository failures each roll back delete and leave its request reusable', async () => {
  for (const failure of ['audit', 'receipt', 'write']) {
    const f = await fixture(), draft = await f.saved(); const events = f.store.events.length;
    if (failure === 'audit') f.store.setAuditFailure(true);
    else if (failure === 'receipt') f.store.setReceiptFailure(true);
    else f.store.setWriteFailure(true);
    await expect(f.service.deleteDraft(f.request, draft.deletion)).rejects.toBeDefined();
    expect(f.store.drafts.has(draft.input.draftId)).toBe(true); expect(f.store.events).toHaveLength(events);
    expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(0);
    f.store.setAuditFailure(false); f.store.setReceiptFailure(false); f.store.setWriteFailure(false);
    expect((await f.service.deleteDraft(f.request, draft.deletion)).deleted).toBe(true);
  }
});

test('delete accepts only its explicit versioned envelope and cannot accept owner or private payload fields', async () => {
  const f = await fixture(), draft = await f.saved();
  const badInputs = [{ ...draft.deletion, ownerUserId: f.other.id }, { ...draft.deletion, fields: {} },
    { ...draft.deletion, expectedVersion: 0 }, { ...draft.deletion, expectedVersion: 1.5 }, { ...draft.deletion, expectedVersion: 4_294_967_296 },
    { ...draft.deletion, kind: 'delete' }, { ...draft.deletion, draftId: 'not-a-uuid' }, { ...draft.deletion, schemaVersion: 1 },
    { operationId: draft.deletion.operationId, draftId: draft.deletion.draftId, expectedVersion: 1, kind: 'create' }];
  for (const input of badInputs) await expect(f.service.deleteDraft(f.request, input as typeof draft.deletion)).rejects.toBeDefined();
  expect(f.store.drafts.has(draft.input.draftId)).toBe(true);
  expect([...f.store.receipts.values()].filter(r => r.operationCode === 'employees.drafts.delete')).toHaveLength(0);
});
