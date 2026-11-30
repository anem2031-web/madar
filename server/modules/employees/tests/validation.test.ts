import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { employeeDuplicateReason } from '../errors.ts';
import { changeStatusInput, createInput, detailInput, listInput, updateInput } from '../validation.ts';
import { readEmployeeMutation } from '../write-response.ts';

const required = { employeeNumber: ' 00Ab ', fullName: ' اسم موظف ', branchId: randomUUID(), departmentId: randomUUID(),
  jobTitle: ' Operations ', joinedOn: '2024-02-29', employmentStatus: 'active' as const };
const create = (employee: unknown = required) => ({ operationId: randomUUID(), employee });
const editable = () => { const { employmentStatus: _status, ...employee } = required; return employee; };

test('employee validation preserves identifiers and defaults only the seven absent optional fields to null', () => {
  const parsed = createInput(create());
  expect(parsed.employee).toEqual({ ...required, employeeNumber: '00Ab', fullName: 'اسم موظف', jobTitle: 'Operations',
    mobile: null, email: null, biometricNumber: null, residencyNumber: null, passportNumber: null, nationality: null, residencyExpiresOn: null });
  expect(createInput(create({ ...required, biometricNumber: '   ', residencyExpiresOn: ' ' })).employee.biometricNumber).toBeNull();
  expect(createInput(create({ ...required, joinedOn: '2999-01-01', residencyExpiresOn: '2001-01-01' })).employee.joinedOn).toBe('2999-01-01');
});

test.each(['employeeNumber', 'fullName', 'branchId', 'departmentId', 'jobTitle', 'joinedOn', 'employmentStatus'])('required field %s cannot be omitted', key => {
  const value = { ...required } as Record<string, unknown>; delete value[key];
  expect(() => createInput(create(value))).toThrow('EMPLOYEES_INVALID_INPUT');
});

test.each(['2023-02-29', '2026-04-31', '0999-12-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01', '2026-11-30T00:00:00Z'])('rejects invalid or non-date-only Gregorian value %s', joinedOn => {
  expect(() => createInput(create({ ...required, joinedOn }))).toThrow('EMPLOYEES_INVALID_INPUT');
});

test('length, controls, strict keys and email validation do not invent nationality, residency or mobile formatting rules', () => {
  expect(() => createInput(create({ ...required, employeeNumber: 'a'.repeat(65) }))).toThrow();
  expect(() => createInput(create({ ...required, fullName: 'a\u0000b' }))).toThrow();
  expect(() => createInput(create({ ...required, email: 'wrong email' }))).toThrow();
  expect(() => createInput(create({ ...required, salary: 100 }))).toThrow();
  const accepted = createInput(create({ ...required, mobile: '+99 custom 002', email: 'staff@example.test', residencyNumber: 'letters-0001', passportNumber: ' P-001 ' }));
  expect(accepted.employee.mobile).toBe('+99 custom 002'); expect(accepted.employee.passportNumber).toBe('P-001');
});

test('update cannot accept status or technical fields and status has an independent strict input', () => {
  const operationId = randomUUID(), employeeId = randomUUID();
  expect(updateInput({ operationId, employeeId, expectedVersion: 1, employee: editable() }).employee).not.toHaveProperty('employmentStatus');
  for (const extra of [{ employmentStatus: 'inactive' }, { version: 9 }, { id: randomUUID() }]) {
    expect(() => updateInput({ operationId, employeeId, expectedVersion: 1, employee: { ...editable(), ...extra } })).toThrow();
  }
  expect(changeStatusInput({ operationId, employeeId, expectedVersion: 2, employmentStatus: 'inactive' }).employmentStatus).toBe('inactive');
  expect(() => changeStatusInput({ operationId, employeeId, expectedVersion: 0, employmentStatus: 'active' })).toThrow();
  expect(() => detailInput({ employeeId, scope: 'all' })).toThrow();
});

test('directory filters preserve literal search, enforce department parent, and bind a normalized text cursor', () => {
  const branchId = randomUUID(), departmentId = randomUUID();
  expect(listInput({ q: '  %_!بحث  ', branchId, departmentId, employmentStatus: 'inactive', cursor: '00a' }))
    .toEqual({ q: '%_!بحث', branchId, departmentId, employmentStatus: 'inactive', cursor: '00a' });
  expect(listInput({ q: '   ' })).toEqual({});
  expect(() => listInput({ departmentId })).toThrow();
  // Cursor bytes originate from TiDB LOWER, not JavaScript's Unicode mapping.
  expect(listInput({ cursor: '00İ' }).cursor).toBe('00İ');
  expect(() => listInput({ limit: 10000 })).toThrow();
});

test('receipt decoding rejects employee PII, extra fields and malformed versions', () => {
  const value = { employeeId: randomUUID(), version: 1, changed: true };
  expect(readEmployeeMutation(value)).toEqual(value);
  for (const candidate of [null, { ...value, passportNumber: 'Never persist this' }, { ...value, version: 0 }, { ...value, changed: 1 }]) {
    expect(() => readEmployeeMutation(candidate)).toThrow();
  }
});

test('duplicate classifier recognizes only a known constraint key through bounded causes, without trusting duplicate values', () => {
  const driver = (key: string, value = 'PRIVATE_VALUE') => Object.assign(new Error(`Duplicate entry '${value}' for key '${key}'`), { code: 'ER_DUP_ENTRY', errno: 1062 });
  expect(employeeDuplicateReason(new Error('Wrapper', { cause: driver('employees.uq_employees_employee_number') }))).toBe('EMPLOYEES_DUPLICATE_NUMBER');
  expect(employeeDuplicateReason(driver('uq_employees_biometric_number'))).toBe('EMPLOYEES_DUPLICATE_BIOMETRIC');
  expect(employeeDuplicateReason(driver('PRIMARY', 'uq_employees_employee_number'))).toBeUndefined();
  expect(employeeDuplicateReason({ code: 'OTHER', message: 'uq_employees_employee_number' })).toBeUndefined();
  const cycle: { cause?: unknown } = {}; cycle.cause = cycle; expect(employeeDuplicateReason(cycle)).toBeUndefined();
});
