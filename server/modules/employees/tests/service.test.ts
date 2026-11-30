import { randomUUID } from 'node:crypto';
import { beforeAll, expect, test } from 'vitest';
import { hashPassword } from '../../../core/auth/password.ts';
import { createAuthService } from '../../auth/service.ts';
import type { AuthRequest, AuthResult } from '../../auth/service.ts';
import type { AuthUser } from '../../auth/store.ts';
import type { EmployeeEditableFields, EmployeeFields } from '../../../../shared/employees/contracts.ts';
import { createEmployeesService } from '../service.ts';
import type { StoredEmployee } from '../store.ts';
import { createMemoryEmployeesStore } from './memory-store.ts';

const password = 'Synthetic employee service password'; let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword(password); });
function fixture(options: { read?: boolean; temporary?: boolean; seed?: number; hr?: boolean } = {}) {
  const actor: AuthUser = { id: randomUUID(), username: 'EMPLOYEES_FIXTURE', passwordHash, roleId: randomUUID(), roleCode: options.hr ? 'hr' : 'system_admin',
    accountStatus: 'active', mustChangePassword: options.temporary ?? false, authVersion: 1,
    rolePermissions: ['employees.create', 'employees.update', 'employees.change_status', ...(options.read === false ? [] : ['employees.read'])], overrides: [] };
  const branch = { id: randomUUID(), name: 'الفرع الأول', version: 1 }, second = { id: randomUUID(), name: 'Second branch', version: 1 };
  const department = { id: randomUUID(), branchId: branch.id, name: 'الشؤون الإدارية', version: 1 };
  const otherDepartment = { id: randomUUID(), branchId: second.id, name: 'Other department', version: 1 };
  const fields = (changes: Partial<EmployeeFields> = {}): EmployeeFields => ({ employeeNumber: '00Ab', fullName: 'موظف تجريبي', branchId: branch.id,
    departmentId: department.id, jobTitle: 'وظيفة تجريبية', joinedOn: '2026-11-01', employmentStatus: 'active', mobile: null, email: null,
    biometricNumber: null, residencyNumber: null, passportNumber: null, nationality: null, residencyExpiresOn: null, ...changes });
  const initial: StoredEmployee[] = Array.from({ length: options.seed ?? 0 }, (_, index) => ({ ...fields({ employeeNumber: String(index + 1).padStart(4, '0'),
    fullName: index === 4 ? 'اسم %_!حرفي' : `موظف ${index + 1}`, employmentStatus: index % 2 ? 'inactive' : 'active' }), id: randomUUID(), version: 1 }));
  const store = createMemoryEmployeesStore([actor], [branch, second], [department, otherDepartment], initial);
  let now = Date.parse('2026-11-30T10:00:00Z'); const clock = () => new Date(now);
  const auth = createAuthService(store, { origin: 'http://localhost:3000', secret: 'employee-test-secret-'.repeat(3), now: clock });
  const service = createEmployeesService(store, auth, { now: clock });
  async function login(username = actor.username) {
    let request: AuthRequest = { origin: 'http://localhost:3000', peer: '127.0.0.1', requestId: randomUUID() };
    const accept = (result: AuthResult) => { request = { ...request, token: result.token ?? request.token, csrf: result.view.csrfToken }; };
    accept(await auth.session(request)); accept(await auth.login(request, { username, password })); return request;
  }
  const editable = (value: EmployeeFields): EmployeeEditableFields => { const { employmentStatus: _status, ...result } = value; return result; };
  return { actor, branch, second, department, otherDepartment, fields, editable, store, auth, service, login, clock, advance: (ms: number) => { now += ms; } };
}

test('HR can create, list, read, edit and change status using the four independent permissions', async () => {
  const f = fixture({ hr: true }), request = await f.login();
  const created = await f.service.create(request, { operationId: randomUUID(), employee: f.fields() });
  expect(Object.keys(created).sort()).toEqual(['changed', 'employeeId', 'version']);
  expect((await f.service.list(request)).employees[0]).not.toHaveProperty('passportNumber');
  expect((await f.service.detail(request, { employeeId: created.employeeId })).employee).toMatchObject({ employeeNumber: '00Ab', version: 1, branchName: f.branch.name });
  const updated = await f.service.update(request, { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: f.editable(f.fields({ fullName: 'اسم محدث' })) });
  expect(updated).toEqual({ employeeId: created.employeeId, version: 2, changed: true });
  expect(await f.service.changeStatus(request, { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 2, employmentStatus: 'inactive' }))
    .toEqual({ employeeId: created.employeeId, version: 3, changed: true });
  expect(f.store.employees.get(created.employeeId)).toMatchObject({ employeeNumber: '00Ab', fullName: 'اسم محدث', employmentStatus: 'inactive' });
});

test('write permissions without employees.read return only references and never grant list or detail access', async () => {
  const f = fixture({ read: false }), request = await f.login();
  const created = await f.service.create(request, { operationId: randomUUID(), employee: f.fields({ passportNumber: 'PrivateGovRecordValue' }) });
  const result = await f.service.update(request, { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: f.editable(f.fields({ fullName: 'Hidden new name', passportNumber: 'PrivateGovRecordValue' })) });
  expect(result).toEqual({ employeeId: created.employeeId, version: 2, changed: true });
  await expect(f.service.list(request)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(f.service.detail(request, { employeeId: created.employeeId })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(JSON.stringify([...f.store.receipts.values()].map(row => row.response))).not.toContain('PrivateGovRecordValue');
});

test('special denial overrides administrator grants and is rechecked before replaying a successful receipt', async () => {
  const f = fixture(), request = await f.login(), operationId = randomUUID(), employee = f.fields();
  await f.service.create(request, { operationId, employee });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.create', effect: 'deny' }];
  await expect(f.service.create(request, { operationId, employee })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.events.filter(row => row.action === 'employees.create.replay')).toHaveLength(0);
  expect(f.store.employees.size).toBe(1); expect(f.store.receipts.size).toBe(1);
});

test('anonymous, temporary, expired and revoked sessions cannot read employee data or claim write receipts', async () => {
  const f = fixture();
  const anonymous: AuthRequest = { peer: '127.0.0.1', requestId: randomUUID() };
  await expect(f.service.list(anonymous)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  const temporary = fixture({ temporary: true }), temporaryRequest = await temporary.login();
  await expect(temporary.service.list(temporaryRequest)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  const request = await f.login(); f.advance(31 * 60_000);
  await expect(f.service.list(request)).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
  expect(f.store.receipts.size).toBe(0); expect(temporary.store.employees.size).toBe(0);
  const revoked = fixture(), revokedRequest = await revoked.login(); await revoked.auth.logout(revokedRequest);
  await expect(revoked.service.detail(revokedRequest, { employeeId: randomUUID() })).rejects.toMatchObject({ reason: 'AUTH_REQUIRED' });
});

test('branch and department must match and invalid references leave no employee or receipt', async () => {
  const f = fixture(), request = await f.login();
  await expect(f.service.create(request, { operationId: randomUUID(), employee: f.fields({ departmentId: f.otherDepartment.id }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DEPARTMENT_NOT_FOUND' });
  await expect(f.service.create(request, { operationId: randomUUID(), employee: f.fields({ branchId: randomUUID() }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_BRANCH_NOT_FOUND' });
  expect(f.store.employees.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('employee numbers and nonempty biometric numbers stay unique across branches and inactive employees', async () => {
  const f = fixture(), request = await f.login();
  await f.service.create(request, { operationId: randomUUID(), employee: f.fields({ employmentStatus: 'inactive', biometricNumber: '00X' }) });
  await expect(f.service.create(request, { operationId: randomUUID(), employee: f.fields({ employeeNumber: ' 00aB ', branchId: f.second.id, departmentId: f.otherDepartment.id }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DUPLICATE_NUMBER' });
  await expect(f.service.create(request, { operationId: randomUUID(), employee: f.fields({ employeeNumber: '002', biometricNumber: ' 00x ' }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DUPLICATE_BIOMETRIC' });
  await f.service.create(request, { operationId: randomUUID(), employee: f.fields({ employeeNumber: '0002' }) });
  await f.service.create(request, { operationId: randomUUID(), employee: f.fields({ employeeNumber: '2' }) });
  expect(f.store.employees.size).toBe(3); expect(f.store.receipts.size).toBe(3);
  expect([...f.store.employees.values()].filter(value => value.biometricNumber === null)).toHaveLength(2);
});

test('directory uses stable text paging, literal search, and branch/department/status filters without optional PII in rows', async () => {
  const f = fixture({ seed: 30 }), request = await f.login();
  const first = await f.service.list(request); expect(first.employees).toHaveLength(25); expect(first.nextCursor).toBe('0025');
  const second = await f.service.list(request, { cursor: first.nextCursor }); expect(second.employees.map(row => row.employeeNumber)).toEqual(['0026', '0027', '0028', '0029', '0030']);
  expect(second).not.toHaveProperty('nextCursor');
  expect((await f.service.list(request, { q: '%_!' })).employees.map(row => row.employeeNumber)).toEqual(['0005']);
  expect((await f.service.list(request, { q: '000' })).employees).toHaveLength(9);
  expect((await f.service.list(request, { branchId: f.branch.id, departmentId: f.department.id, employmentStatus: 'inactive' })).employees).toHaveLength(15);
  expect((await f.service.list(request, { branchId: f.second.id })).employees).toHaveLength(0);
  expect(f.store.events.at(-1)).toMatchObject({ action: 'employees.list', metadata: { count: 0, filterTypes: ['branchId'] } });
});

test('directory cursor uses the database-supplied key bytes and never returns its internal cursor field in employee rows', async () => {
  const f = fixture({ seed: 26 }), request = await f.login();
  const suppliedKey = 'server-key-İ';
  const service = createEmployeesService({ transaction: work => f.store.transaction(tx => work({ ...tx,
    listEmployees: async (input, limit) => (await tx.listEmployees(input, limit)).map((row, index) => index === 24 ? { ...row, cursorKey: suppliedKey } : row),
  })) }, f.auth, { now: f.clock });
  const page = await service.list(request);
  expect(page.nextCursor).toBe(suppliedKey);
  expect(page.employees.every(row => !Object.hasOwn(row, 'cursorKey'))).toBe(true);
});

test('same-key concurrent create produces one employee and receipt; explicit lost-result retry returns the same reference', async () => {
  const f = fixture(), request = await f.login(), input = { operationId: randomUUID(), employee: f.fields() };
  const results = await Promise.all(Array.from({ length: 10 }, () => f.service.create({ ...request, requestId: randomUUID() }, input)));
  expect(results.every(value => JSON.stringify(value) === JSON.stringify(results[0]))).toBe(true);
  expect(f.store.employees.size).toBe(1); expect(f.store.receipts.size).toBe(1);
  expect(f.store.events.filter(row => row.action === 'employees.create')).toHaveLength(1);
  expect(f.store.events.filter(row => row.action === 'employees.create.replay')).toHaveLength(9);
  expect(await f.service.create(request, input)).toEqual(results[0]);
  await expect(f.service.create(request, { ...input, employee: f.fields({ fullName: 'Different input' }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
});

test('an operation identifier cannot be replayed by another authorized actor', async () => {
  const f = fixture(), request = await f.login(), input = { operationId: randomUUID(), employee: f.fields() };
  await f.service.create(request, input);
  const other = { ...f.actor, id: randomUUID(), username: 'OTHER_ACTOR' }; f.store.users.set(other.id, other);
  await expect(f.service.create(await f.login(other.username), input)).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  expect(f.store.employees.size).toBe(1);
});

test('concurrent edits from one version have one winner and cannot overwrite status through the general update', async () => {
  const f = fixture(), request = await f.login();
  const created = await f.service.create(request, { operationId: randomUUID(), employee: f.fields() });
  const results = await Promise.allSettled(['One', 'Two'].map(fullName => f.service.update(request, { operationId: randomUUID(), employeeId: created.employeeId,
    expectedVersion: 1, employee: f.editable(f.fields({ fullName })) })));
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(row => row.status === 'rejected')).toMatchObject({ reason: { reason: 'EMPLOYEES_CONFLICT' } });
  expect(f.store.employees.get(created.employeeId)!.version).toBe(2);
  await expect(f.service.update(request, { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 2,
    employee: f.fields({ employmentStatus: 'inactive' }) })).rejects.toMatchObject({ reason: 'EMPLOYEES_INVALID_INPUT' });
  expect(f.store.employees.get(created.employeeId)!.employmentStatus).toBe('active');
});

test('unchanged edits and states preserve version and record no new state transition; replay remains idempotent', async () => {
  const f = fixture(), request = await f.login(), fields = f.fields();
  const created = await f.service.create(request, { operationId: randomUUID(), employee: fields });
  expect(await f.service.update(request, { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1, employee: f.editable(fields) }))
    .toEqual({ employeeId: created.employeeId, version: 1, changed: false });
  const statusInput = { operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1, employmentStatus: 'active' as const };
  expect(await f.service.changeStatus(request, statusInput)).toEqual({ employeeId: created.employeeId, version: 1, changed: false });
  await f.service.changeStatus(request, statusInput);
  expect(f.store.events.filter(row => row.action === 'employees.change_status')).toHaveLength(0);
  expect(f.store.events.filter(row => row.action === 'employees.change_status.no_change')).toHaveLength(1);
  expect(f.store.events.filter(row => row.action === 'employees.change_status.replay')).toHaveLength(1);
  expect(f.store.employees.get(created.employeeId)!.version).toBe(1);
});

test('status permission is independent of read and update, and a denied status operation leaves no receipt', async () => {
  const f = fixture(), request = await f.login();
  const created = await f.service.create(request, { operationId: randomUUID(), employee: f.fields() });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.change_status', effect: 'deny' }];
  const operationId = randomUUID();
  await expect(f.service.changeStatus(request, { operationId, employeeId: created.employeeId, expectedVersion: 1, employmentStatus: 'inactive' }))
    .rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.receipts.has(operationId)).toBe(false); expect(f.store.employees.get(created.employeeId)!.employmentStatus).toBe('active');
});

test.each(['audit', 'receipt', 'write'] as const)('%s failure rolls back employee, receipt and success event; same attempt succeeds after recovery', async fault => {
  const f = fixture(), request = await f.login(), input = { operationId: randomUUID(), employee: f.fields() };
  const setter = fault === 'audit' ? f.store.setAuditFailure : fault === 'receipt' ? f.store.setReceiptFailure : f.store.setWriteFailure;
  setter(true); await expect(f.service.create(request, input)).rejects.toThrow();
  expect(f.store.employees.size).toBe(0); expect(f.store.receipts.size).toBe(0);
  expect(f.store.events.some(row => row.action === 'employees.create')).toBe(false);
  setter(false); expect((await f.service.create(request, input)).changed).toBe(true);
  expect(f.store.employees.size).toBe(1); expect(f.store.receipts.size).toBe(1);
});

test('read requires a durable audit and employee values never enter audit or receipts', async () => {
  const f = fixture(), request = await f.login();
  const secret = 'PrivateGovRecordValue';
  const result = await f.service.create(request, { operationId: randomUUID(), employee: f.fields({ fullName: secret, residencyNumber: secret,
    biometricNumber: secret, passportNumber: secret, mobile: secret, email: 'PrivateGovRecordValue@example.test' }) });
  expect(JSON.stringify(f.store.events)).not.toContain(secret);
  expect(JSON.stringify([...f.store.receipts.values()].map(row => row.response))).not.toContain(secret);
  f.store.setAuditFailure(true); await expect(f.service.detail(request, { employeeId: result.employeeId })).rejects.toThrow();
  expect(f.store.employees.size).toBe(1);
});
