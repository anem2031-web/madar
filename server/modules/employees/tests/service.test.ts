import type { Change, LeaveReview, Opening } from '../../../../shared/employees/leave-data.ts';
import { blankOpening, onDay, restOn } from '../../../../shared/employees/leave-data.ts';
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
import { employeeFields } from './fields.ts';

const password = 'Synthetic employee service password'; let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword(password); });
function fixture(options: { read?: boolean; temporary?: boolean; seed?: number; hr?: boolean } = {}) {
  const actor: AuthUser = { id: randomUUID(), username: 'EMPLOYEES_FIXTURE', passwordHash, roleId: randomUUID(), roleCode: options.hr ? 'hr' : 'system_admin',
    accountStatus: 'active', mustChangePassword: options.temporary ?? false, authVersion: 1,
    rolePermissions: ['employees.opening.document', 'employees.create', 'employees.update', 'employees.change_status', ...(options.read === false ? [] : ['employees.read'])], overrides: [] };
  const branch = { id: randomUUID(), name: 'الفرع الأول', nameEn: 'First branch', version: 1 }, second = { id: randomUUID(), name: 'الفرع الثاني', nameEn: 'Second branch', version: 1 };
  const department = { id: randomUUID(), branchId: branch.id, name: 'الشؤون الإدارية', nameEn: 'Administration', version: 1 };
  const otherDepartment = { id: randomUUID(), branchId: second.id, name: 'القسم الآخر', nameEn: 'Other department', version: 1 };
  const fields = (changes: Partial<EmployeeFields> = {}): EmployeeFields => employeeFields(branch.id, department.id, changes);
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

test('worker costs persist exactly with employee CAS, safe audit and replay authorization', async () => {
  const f = fixture(), request = await f.login();
  const fields = f.fields({ medicalInsuranceAnnualCost: '3650', endOfServiceAnnualCost: '7300', residencyAnnualCost: '3650',
    housingDailyCost: '20.50', socialInsuranceDailyCost: '0' });
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: fields });
  expect((await f.service.detail(request, { employeeId: created.employeeId })).employee).toMatchObject({
    medicalInsuranceAnnualCost: '3650.00', endOfServiceAnnualCost: '7300.00', residencyAnnualCost: '3650.00',
    housingDailyCost: '20.50', socialInsuranceDailyCost: '0.00',
  });
  expect(f.store.events.find(event => event.action === 'employees.create')?.metadata?.changedFields).toEqual(expect.arrayContaining([
    'medicalInsuranceAnnualCost', 'endOfServiceAnnualCost', 'residencyAnnualCost', 'housingDailyCost', 'socialInsuranceDailyCost',
  ]));
  const update = { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: { ...f.editable(fields), housingDailyCost: '21.00', socialInsuranceDailyCost: null } };
  const result = await f.service.update(request, update);
  expect(result).toEqual({ employeeId: created.employeeId, version: 2, changed: true });
  expect(await f.service.update(request, update)).toEqual(result);
  const changed = f.store.events.find(event => event.action === 'employees.update')!;
  expect(changed.metadata?.changedFields).toEqual(['housingDailyCost', 'socialInsuranceDailyCost']);
  expect(JSON.stringify([...f.store.receipts.values()].map(receipt => receipt.response))).not.toContain('21.00');
  expect(JSON.stringify(f.store.events)).not.toContain('3650.00');
  await expect(f.service.update(request, { ...update, employee: { ...update.employee, housingDailyCost: '22' } }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.update', effect: 'deny' }];
  await expect(f.service.update(request, update)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.employees.get(created.employeeId)?.housingDailyCost).toBe('21.00');
});

test('HR can create, list, read, edit and change status using the four independent permissions', async () => {
  const f = fixture({ hr: true }), request = await f.login();
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() });
  expect(Object.keys(created).sort()).toEqual(['changed', 'employeeId', 'version']);
  expect((await f.service.list(request)).employees[0]).not.toHaveProperty('passportNumber');
  expect((await f.service.detail(request, { employeeId: created.employeeId })).employee).toMatchObject({ employeeNumber: '00Ab', version: 1, branchName: f.branch.name });
  const updated = await f.service.update(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: f.editable(f.fields({ fullName: 'اسم محدث' })) });
  expect(updated).toEqual({ employeeId: created.employeeId, version: 2, changed: true });
  expect(await f.service.changeStatus(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 2, employmentStatus: 'inactive' }))
    .toEqual({ employeeId: created.employeeId, version: 3, changed: true });
  expect(f.store.employees.get(created.employeeId)).toMatchObject({ employeeNumber: '00Ab', fullName: 'اسم محدث', employmentStatus: 'inactive' });
});

test('write permissions without employees.read return only references and never grant list or detail access', async () => {
  const f = fixture({ read: false }), request = await f.login();
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ passportNumber: 'PrivateGovRecordValue' }) });
  const result = await f.service.update(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1,
    employee: f.editable(f.fields({ fullName: 'Hidden new name', passportNumber: 'PrivateGovRecordValue' })) });
  expect(result).toEqual({ employeeId: created.employeeId, version: 2, changed: true });
  await expect(f.service.list(request)).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  await expect(f.service.detail(request, { employeeId: created.employeeId })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(JSON.stringify([...f.store.receipts.values()].map(row => row.response))).not.toContain('PrivateGovRecordValue');
});

test('special denial overrides administrator grants and is rechecked before replaying a successful receipt', async () => {
  const f = fixture(), request = await f.login(), operationId = randomUUID(), employee = f.fields();
  await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId, employee });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.create', effect: 'deny' }];
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId, employee })).rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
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
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ departmentId: f.otherDepartment.id }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DEPARTMENT_NOT_FOUND' });
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ branchId: randomUUID() }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_BRANCH_NOT_FOUND' });
  expect(f.store.employees.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('legacy reference names stay readable but employee data writes require complete bilingual references', async () => {
  const f = fixture(), request = await f.login();
  f.store.branches.get(f.branch.id)!.nameEn = null;
  expect((await f.service.list(request, { branchId: f.branch.id })).employees).toEqual([]);
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_REFERENCE_INCOMPLETE' });
  f.store.branches.get(f.branch.id)!.nameEn = 'Completed branch';
  f.store.departments.get(f.department.id)!.nameEn = null;
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields() }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_REFERENCE_INCOMPLETE' });
  expect(f.store.employees.size).toBe(0); expect(f.store.receipts.size).toBe(0);
});

test('legacy incomplete employee is read without fabrication and status does not erase data; edit requires completion', async () => {
  const f = fixture({ seed: 1 }), request = await f.login(), row = [...f.store.employees.values()][0];
  row.fullNameEn = null; row.mobile = null; row.identityNumber = null; row.annualLeaveOpeningBalance = null;
  const read = (await f.service.detail(request, { employeeId: row.id })).employee;
  expect(read).toMatchObject({ fullNameEn: null, mobile: null, identityNumber: null, annualLeaveOpeningBalance: null });
  expect((await f.service.list(request)).employees[0].fullNameEn).toBeNull();
  await f.service.changeStatus(request, { schemaVersion: 4, operationId: randomUUID(), employeeId: row.id, expectedVersion: 1, employmentStatus: 'inactive' });
  expect(f.store.employees.get(row.id)).toMatchObject({ fullNameEn: null, mobile: null, annualLeaveOpeningBalance: null, employmentStatus: 'inactive', version: 2 });
  await expect(f.service.update(request, { schemaVersion: 4, operationId: randomUUID(), employeeId: row.id, expectedVersion: 2,
    employee: { ...f.editable(f.fields()), mobile: null } as unknown as EmployeeEditableFields })).rejects.toMatchObject({ reason: 'EMPLOYEES_INVALID_INPUT' });
  const completed = await f.service.update(request, { schemaVersion: 4, operationId: randomUUID(), employeeId: row.id, expectedVersion: 2,
    employee: f.editable(f.fields({ employeeNumber: row.employeeNumber, annualLeaveOpeningBalance:null })) });
  expect(completed).toEqual({ employeeId: row.id, version: 3, changed: true });
  expect(f.store.employees.get(row.id)).toMatchObject({ fullNameEn: 'Synthetic employee', annualLeaveOpeningBalance: null, employmentStatus: 'inactive' });
});

test('employee numbers and nonempty biometric numbers stay unique across branches and inactive employees', async () => {
  const f = fixture(), request = await f.login();
  await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employmentStatus: 'inactive', biometricNumber: '00X' }) });
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: ' 00aB ', branchId: f.second.id, departmentId: f.otherDepartment.id }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DUPLICATE_NUMBER' });
  await expect(f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: '002', biometricNumber: ' 00x ' }) }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_DUPLICATE_BIOMETRIC' });
  await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: '0002' }) });
  await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ employeeNumber: '2' }) });
  expect(f.store.employees.size).toBe(3); expect(f.store.receipts.size).toBe(3);
  expect([...f.store.employees.values()].filter(value => value.biometricNumber === null)).toHaveLength(2);
});

test('directory uses stable text paging, literal search, and branch/department/status filters without optional PII in rows', async () => {
  const f = fixture({ seed: 30 }), request = await f.login();
  const first = await f.service.list(request); expect(first.employees).toHaveLength(25); expect(first.nextCursor).toBe('0025');
  const second = await f.service.list(request, { cursor: first.nextCursor }); expect(second.employees.map(row => row.employeeNumber)).toEqual(['0026', '0027', '0028', '0029', '0030']);
  expect(second).not.toHaveProperty('nextCursor');
  expect((await f.service.list(request, { q: '%_!' })).employees.map(row => row.employeeNumber)).toEqual(['0005']);
  const firstId = [...f.store.employees.keys()][0]; f.store.employees.get(firstId)!.fullNameEn = 'Unique English %_! literal';
  expect((await f.service.list(request, { q: 'English %_!' })).employees.map(row => row.employeeNumber)).toEqual(['0001']);
  expect((await f.service.list(request, { q: '000' })).employees).toHaveLength(9);
  expect((await f.service.list(request, { branchId: f.branch.id, departmentId: f.department.id, employmentStatus: 'inactive' })).employees).toHaveLength(15);
  expect((await f.service.list(request, { branchId: f.second.id })).employees).toHaveLength(0);
  expect(f.store.events.at(-1)).toMatchObject({ action: 'employees.list', metadata: { count: 0, filterTypes: ['branchId'] } });
});

test('directory cursor uses the database-supplied key bytes and never returns its internal cursor field in employee rows', async () => {
  const f = fixture({ seed: 26 }), request = await f.login();
  const suppliedKey = 'server-key-İ';
  const service = createEmployeesService({ transaction: work => f.store.transaction(tx => work({ ...tx,
    listEmployees: async (input, limit, now) => (await tx.listEmployees(input, limit, now)).map((row, index) => index === 24 ? { ...row, cursorKey: suppliedKey } : row),
  })) }, f.auth, { now: f.clock });
  const page = await service.list(request);
  expect(page.nextCursor).toBe(suppliedKey);
  expect(page.employees.every(row => !Object.hasOwn(row, 'cursorKey'))).toBe(true);
});

test('same-key concurrent create produces one employee and receipt; explicit lost-result retry returns the same reference', async () => {
  const f = fixture(), request = await f.login(), input = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() };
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
  const f = fixture(), request = await f.login(), input = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() };
  await f.service.create(request, input);
  const other = { ...f.actor, id: randomUUID(), username: 'OTHER_ACTOR' }; f.store.users.set(other.id, other);
  await expect(f.service.create(await f.login(other.username), input)).rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  expect(f.store.employees.size).toBe(1);
});

test('concurrent edits from one version have one winner and cannot overwrite status through the general update', async () => {
  const f = fixture(), request = await f.login();
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() });
  const results = await Promise.allSettled(['One', 'Two'].map(fullName => f.service.update(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId,
    expectedVersion: 1, employee: f.editable(f.fields({ fullName })) })));
  expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(row => row.status === 'rejected')).toMatchObject({ reason: { reason: 'EMPLOYEES_CONFLICT' } });
  expect(f.store.employees.get(created.employeeId)!.version).toBe(2);
  await expect(f.service.update(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 2,
    employee: f.fields({ employmentStatus: 'inactive' }) })).rejects.toMatchObject({ reason: 'EMPLOYEES_INVALID_INPUT' });
  expect(f.store.employees.get(created.employeeId)!.employmentStatus).toBe('active');
});

test('unchanged edits and states preserve version and record no new state transition; replay remains idempotent', async () => {
  const f = fixture(), request = await f.login(), fields = f.fields();
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: fields });
  expect(await f.service.update(request, { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1, employee: f.editable(fields) }))
    .toEqual({ employeeId: created.employeeId, version: 1, changed: false });
  const statusInput = { schemaVersion: 4 as const, operationId: randomUUID(), employeeId: created.employeeId, expectedVersion: 1, employmentStatus: 'active' as const };
  expect(await f.service.changeStatus(request, statusInput)).toEqual({ employeeId: created.employeeId, version: 1, changed: false });
  await f.service.changeStatus(request, statusInput);
  expect(f.store.events.filter(row => row.action === 'employees.change_status')).toHaveLength(0);
  expect(f.store.events.filter(row => row.action === 'employees.change_status.no_change')).toHaveLength(1);
  expect(f.store.events.filter(row => row.action === 'employees.change_status.replay')).toHaveLength(1);
  expect(f.store.employees.get(created.employeeId)!.version).toBe(1);
});

test('status permission is independent of read and update, and a denied status operation leaves no receipt', async () => {
  const f = fixture(), request = await f.login();
  const created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() });
  f.store.users.get(f.actor.id)!.overrides = [{ permissionCode: 'employees.change_status', effect: 'deny' }];
  const operationId = randomUUID();
  await expect(f.service.changeStatus(request, { schemaVersion: 4 as const, operationId, employeeId: created.employeeId, expectedVersion: 1, employmentStatus: 'inactive' }))
    .rejects.toMatchObject({ reason: 'AUTH_FORBIDDEN' });
  expect(f.store.receipts.has(operationId)).toBe(false); expect(f.store.employees.get(created.employeeId)!.employmentStatus).toBe('active');
});

test.each(['audit', 'receipt', 'write'] as const)('%s failure rolls back employee, receipt and success event; same attempt succeeds after recovery', async fault => {
  const f = fixture(), request = await f.login(), input = { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields() };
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
  const result = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee: f.fields({ fullName: secret, identityNumber: secret,
    biometricNumber: secret, passportNumber: secret, mobile: secret, email: 'PrivateGovRecordValue@example.test', fullNameEn: secret,
    addressAr: secret, addressEn: secret, bankName: secret, iban: secret, companyCode: secret, identityVersion: secret,
    managerEmployeeNumber: secret, rentalContractNumber: secret, employeeReference: secret, socialInsuranceNumber: secret,
    birthDate: '1987-12-13', annualLeaveOpeningBalance: '-1234.56', probationDays: 90, allowRedirection: false }) });
  expect(JSON.stringify(f.store.events)).not.toContain(secret);
  expect(JSON.stringify([...f.store.receipts.values()].map(row => row.response))).not.toContain(secret);
  f.store.setAuditFailure(true); await expect(f.service.detail(request, { employeeId: result.employeeId })).rejects.toThrow();
  expect(f.store.employees.size).toBe(1);
});

test('new field edits are persisted, audited only by name, hashed for replay and canonicalized before no-change', async () => {
  const f = fixture(), request = await f.login(), created = await f.service.create(request, { initial: {start:'2026-11-01'}, schemaVersion: 4, operationId: randomUUID(), employee: f.fields({annualLeaveOpeningBalance:'-1.50'}) });
  const fields = f.fields({ fullNameEn: 'Updated English name', annualLeaveOpeningBalance: '-0001.5', probationDays: 0,
    allowRedirection: false, iban: 'Sensitive sample IBAN', passportExpiresOn: '2030-02-28', companyCode: 'Updated-company' });
  const operationId = randomUUID(), input = { schemaVersion: 4 as const, operationId, employeeId: created.employeeId, expectedVersion: 1, employee: f.editable(fields) };
  const result = await f.service.update(request, input);
  expect(result.version).toBe(2);
  expect(f.store.employees.get(created.employeeId)).toMatchObject({ annualLeaveOpeningBalance: '-1.50', probationDays: 0, allowRedirection: false,
    iban: 'Sensitive sample IBAN', fullNameEn: 'Updated English name', passportExpiresOn: '2030-02-28' });
  expect(await f.service.update(request, input)).toEqual(result);
  await expect(f.service.update(request, { ...input, employee: { ...input.employee, iban: 'Changed sample IBAN' } }))
    .rejects.toMatchObject({ reason: 'EMPLOYEES_OPERATION_CONFLICT' });
  const unchanged = await f.service.update(request, { ...input, operationId: randomUUID(), expectedVersion: 2,
    employee: { ...input.employee, annualLeaveOpeningBalance: '-1.50' } });
  expect(unchanged).toEqual({ employeeId: created.employeeId, version: 2, changed: false });
  const audit = f.store.events.find(event => event.action === 'employees.update')!;
  expect(audit.metadata?.changedFields).toEqual(expect.arrayContaining(['fullNameEn', 'probationDays', 'allowRedirection', 'iban', 'companyCode']));
  expect(JSON.stringify(f.store.events)).not.toContain('Sensitive sample IBAN');
});

async function leaveFixture() {
  const f=fixture(), request=await f.login();
  f.store.users.get(f.actor.id)!.rolePermissions.push('employees.rest.manage','employees.service.manage','employees.opening.correct');
  const {employeeId}=await f.service.create(request,{schemaVersion:4,operationId:randomUUID(),
    employee:f.fields({annualLeaveOpeningBalance:null}),initial:{start:'2026-11-01',rest:{start:'2026-11-01',days:[5],reason:'initial',end:null}}});
  const detail=async()=> (await f.service.detail(request,{employeeId})).employee;
  const review=(change:Change,correction=false):LeaveReview=>({employeeId,expectedVersion:f.store.employees.get(employeeId)!.version,change,correction,reason:'private evidence'});
  const prepare=async (input:LeaveReview)=> {
    const preview=await f.service.previewLeaveData(request,input);
    return { ...input,preview:preview.preview,schemaVersion:4 as const,operationId:randomUUID() };
  };
  return {...f,employeeId,request,review,prepare,detail};
}
test('effective status uses every interval, respects the gap and invalidates stale timing previews',async()=>{
  const f=await leaveFixture(), status=(await f.detail()).leave!.data.status!;
  const changes=[...status,{start:'2026-12-01',status:'inactive' as const,reference:''},{start:'2026-12-15',status:'active' as const,reference:''}];
  const input=f.review({section:'status',value:changes});
  const assessment=await f.service.previewLeaveData(f.request,input);
  expect(assessment.intervals).toEqual([{start:'2026-12-01',end:'2026-12-14',previous:'active',proposed:'inactive'}]);
  const stale=await f.prepare(input);
  f.store.timing.revision++;
  await expect(f.service.saveLeaveData(f.request,stale)).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_REVIEW'});
  f.store.timing.day=null;
  const gap=await f.prepare(input);
  await expect(f.service.saveLeaveData(f.request,gap)).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_CLOCK'});
  f.store.timing.day=f.store.timing.asOf;
  await f.service.saveLeaveData(f.request,await f.prepare(input));
  expect((await f.detail()).employmentStatus).toBe('active');
  f.store.timing.day=f.store.timing.asOf='2026-12-10';
  expect((await f.service.list(f.request,{employmentStatus:'inactive'})).employees).toHaveLength(1);
  expect((await f.detail()).employmentStatus).toBe('inactive');
  expect(onDay(changes,'2026-10-31')).toBeNull();
  expect(onDay(changes,'2026-12-15')?.status).toBe('active');
  expect((await f.detail()).leave!.missing).toContain('service');
  const duplicate=f.review({section:'status',value:[...changes,changes[1]]});
  await expect(f.prepare(duplicate)).rejects.toMatchObject({reason:'EMPLOYEES_STATUS_DUPLICATE'});
});
test('rest schedules reject shared endpoints and restore the effective base, ten attempts commit once',async()=>{
  const f=await leaveFixture(), base=(await f.detail()).leave!.data.rest!;
  const temp={start:'2026-12-05',end:'2026-12-08',days:[2],reason:'private evidence'};
  const changes=[...base,temp,{start:'2026-12-07',end:null,days:[6],reason:'base'}];
  const rest=(value:typeof base)=>f.review({section:'rest',value});
  await expect(f.prepare(rest([...changes,{...temp,start:temp.end,end:'2026-12-10'}]))).rejects.toMatchObject({reason:'EMPLOYEES_REST_OVERLAP'});
  await f.prepare(rest([...changes,{...temp,start:'2026-12-09',end:'2026-12-10'}]));
  const input=await f.prepare(rest(changes));
  const responses=await Promise.all(Array.from({length:10},()=>f.service.saveLeaveData(f.request,input)));
  expect(responses.every(r=>r.version===2)).toBe(true);
  const profile=(await f.detail()).leave!;
  expect(profile.history.filter(r=>r.version===2)).toHaveLength(1);
  expect(restOn(profile.data.rest!,'2026-12-08')?.days).toEqual([2]);
  expect(restOn(profile.data.rest!,'2026-12-09')?.days).toEqual([6]);
  expect(JSON.stringify([...f.store.receipts.values(),...f.store.events])).not.toContain('private evidence');
  f.store.users.get(f.actor.id)!.overrides=[{permissionCode:'employees.rest.manage',effect:'deny'}];
  await expect(f.service.saveLeaveData(f.request,input)).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
  expect((await f.detail()).leave!.data.rest).toBeUndefined();
  expect((await f.detail()).leave!.history.some(v=>v.section==='rest')).toBe(false);
});
test('opening reconciliation, canonical duplicate detection, protected correction and stale preview',async()=>{
  const f=await leaveFixture();
  const booking={start:'2026-12-01',end:'2026-12-02',days:'2.00',included:false,reference:'Ref'};
  const value:Opening={...blankOpening('10.00'),mode:'verified',through:'2026-11-30',reference:'source',matched:true,bookings:[booking]};
  const change=(opening:Opening,correction=false)=>f.review({section:'opening',value:opening},correction);
  expect((await f.detail()).annualLeaveOpeningBalance).toBeNull();
  await expect(f.prepare(change({...value,bookings:[booking,{...booking,reference:' ref '}]}))).rejects.toMatchObject({reason:'EMPLOYEES_BOOKING_DUPLICATE'});
  await expect(f.prepare(change({...value,sources:[{year:'2026',amount:'1'}]}))).rejects.toMatchObject({reason:'EMPLOYEES_OPENING_SOURCES'});
  expect((await f.service.previewLeaveData(f.request,change(value))).proposedNet).toBe('8.00');
  const input=await f.prepare(change(value));
  await expect(f.service.saveLeaveData(f.request,{...input,reason:'tampered'})).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_REVIEW'});
  await f.service.saveLeaveData(f.request,input);
  const corrected=change({...value,amount:'8.00',bookings:[{...booking,included:true}]},true);
  const preview=await f.service.previewLeaveData(f.request,corrected);
  expect(preview.currentNet).toBe('8.00');expect(preview.proposedNet).toBe('8.00');
  const correction=await f.prepare(corrected);
  f.store.users.get(f.actor.id)!.overrides=[{permissionCode:'employees.opening.correct',effect:'deny'}];
  await expect(f.service.saveLeaveData(f.request,correction)).rejects.toMatchObject({reason:'AUTH_FORBIDDEN'});
  await expect(f.service.update(f.request,{schemaVersion:4,employeeId:f.employeeId,expectedVersion:2,operationId:randomUUID(),employee:f.editable(f.fields())})).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_PROTECTED'});
  expect((await f.detail()).annualLeaveOpeningBalance).toBe('10.00');
});
test('a failed audit rolls back section, version and receipt, different concurrent edits cannot overwrite',async()=>{
  const f=await leaveFixture();
  const period={start:'2026-11-01',end:null,reference:'private evidence'};
  const input=await f.prepare(f.review({section:'service',value:[period]}));
  await expect(f.prepare(f.review({section:'service',value:[period,period]}))).rejects.toMatchObject({reason:'EMPLOYEES_SERVICE_OVERLAP'});
  f.store.setAuditFailure(true);
  await expect(f.service.saveLeaveData(f.request,input)).rejects.toThrow();
  f.store.setAuditFailure(false);
  expect((await f.detail()).version).toBe(1);
  expect((await f.detail()).leave!.data.service).toEqual([]);
  expect(f.store.receipts.has(input.operationId)).toBe(false);
  const results=await Promise.allSettled([input,{...input,operationId:randomUUID()}].map(change=>f.service.saveLeaveData(f.request,change)));
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
});

test('new hire confirmation differs from pending or a dated zero, and invalid joins do not leave a partial profile',async()=>{
  const f=fixture(),request=await f.login();
  const create={schemaVersion:4 as const,operationId:randomUUID(),employee:f.fields(),
    initial:{start:'2026-11-01',opening:{...blankOpening('0.00'),mode:'new' as const,matched:true}}};
  await expect(f.service.create(request,{...create,initial:{...create.initial,start:'2026-10-31'}})).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_BEFORE_JOIN'});
  expect(f.store.employees.size).toBe(0);
  const {employeeId}=await f.service.create(request,create);
  const profile=(await f.service.detail(request,{employeeId})).employee.leave!;
  expect(profile.data.opening).toMatchObject({mode:'new',amount:'0.00',through:null});
  expect(profile.missing).toEqual(['rest']);
  const employee=f.editable(f.fields({joinedOn:'2026-11-05'}));
  await expect(f.service.update(request,{employee,employeeId,expectedVersion:1,schemaVersion:4,operationId:randomUUID()})).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_BEFORE_JOIN'});
  expect(f.store.employees.get(employeeId)?.version).toBe(1);
});

test('retrospective changes need evidence and a future cancellation leaves history intact',async()=>{
  const f=await leaveFixture();
  const original=(await f.detail()).leave!.data.status!;
  const earlier={start:'2026-11-10',status:'inactive' as const,reference:''};
  const planned={start:'2026-12-05',status:'active' as const,reference:''};
  const change=(value:typeof original)=>f.review({section:'status',value});
  await expect(f.prepare(change([...original,earlier]))).rejects.toMatchObject({reason:'EMPLOYEES_LEAVE_REFERENCE'});
  earlier.reference='private evidence';
  const first=await f.prepare(change([...original,earlier,planned]));
  await f.service.saveLeaveData(f.request,first);
  expect((await f.detail()).leave!.nextStatus?.start).toBe(planned.start);
  const cancellation=await f.prepare(change([...original,earlier]));
  await f.service.saveLeaveData(f.request,cancellation);
  const result=(await f.detail()).leave!;
  expect(result.nextStatus).toBeNull();
  expect(result.history.find(r=>r.version===3)?.before).toEqual([...original,earlier,planned]);
});
