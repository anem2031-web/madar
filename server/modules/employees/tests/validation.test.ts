import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { employeeDuplicateReason } from '../errors.ts';
import { changeStatusInput, createInput, decimalDays, detailInput, listInput, updateInput } from '../validation.ts';
import { readEmployeeMutation } from '../write-response.ts';
import { employeeFields } from './fields.ts';

const required = employeeFields(randomUUID(), randomUUID(), { employeeNumber: ' 00Ab ', fullName: ' اسم موظف ',
  jobTitle: ' Operations ', joinedOn: '2024-02-29' });
const create = (employee: unknown = required) => ({ initial: {start:'2026-11-01'}, schemaVersion: 4 as const, operationId: randomUUID(), employee });
const editable = () => { const { employmentStatus: _status, ...employee } = required; return employee; };

test('employee validation preserves identifiers and absent optional values without inventing required data', () => {
  const parsed = createInput(create());
  expect(parsed.employee).toEqual({ ...required, employeeNumber: '00Ab', fullName: 'اسم موظف', jobTitle: 'Operations' });
  expect(Object.keys(parsed.employee)).toHaveLength(47);
  expect(createInput(create({ ...required, biometricNumber: '   ', passportExpiresOn: ' ' })).employee.biometricNumber).toBeNull();
  expect(createInput(create({ ...required, joinedOn: '2999-01-01', identityExpiresOn: '2001-01-01' })).employee.joinedOn).toBe('2999-01-01');
  const omitted = { ...required } as Record<string, unknown>;
  for (const key of ['passportNumber', 'passportExpiresOn', 'socialInsuranceNumber', 'drivingLicenseNumber', 'drivingLicenseExpiresOn',
    'probationDays', 'destinationCountry', 'rentalContractNumber', 'extensionNumber', 'allowRedirection', 'bankName', 'iban', 'paymentMethod',
    'team', 'insuranceOccupation', 'employeeReference', 'biometricNumber']) delete omitted[key];
  expect(Object.values(createInput(create(omitted)).employee).filter(value => value === null)).toHaveLength(22);
});

test.each(['employeeNumber', 'fullName', 'fullNameEn', 'branchId', 'departmentId', 'jobTitle', 'jobTitleEn', 'contractType', 'nationality',
  'email', 'mobile', 'identityNumber', 'identityExpiresOn', 'gender', 'maritalStatus', 'addressAr', 'addressEn', 'joinedOn', 'birthDate',
  'managerEmployeeNumber', 'contractExpiresOn', 'identityVersion', 'companyCode', 'employmentStatus'])('required field %s cannot be omitted or null', key => {
  const value = { ...required } as Record<string, unknown>; delete value[key];
  expect(() => createInput(create(value))).toThrow('EMPLOYEES_INVALID_INPUT');
  expect(() => createInput(create({ ...required, [key]: null }))).toThrow('EMPLOYEES_INVALID_INPUT');
});

test.each(['2023-02-29', '2026-04-31', '0999-12-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01', '2026-11-30T00:00:00Z'])('rejects invalid or non-date-only Gregorian value %s', joinedOn => {
  expect(() => createInput(create({ ...required, joinedOn }))).toThrow('EMPLOYEES_INVALID_INPUT');
});

test('length, controls, strict keys and email validation do not invent nationality, identity or mobile formatting rules', () => {
  expect(() => createInput(create({ ...required, employeeNumber: 'a'.repeat(65) }))).toThrow();
  expect(() => createInput(create({ ...required, fullName: 'a\u0000b' }))).toThrow();
  expect(() => createInput(create({ ...required, email: 'wrong email' }))).toThrow();
  expect(() => createInput(create({ ...required, salary: 100 }))).toThrow();
  const accepted = createInput(create({ ...required, mobile: '+99 custom 002', email: 'staff@example.test', identityNumber: 'letters-0001', passportNumber: ' P-001 ' }));
  expect(accepted.employee.mobile).toBe('+99 custom 002'); expect(accepted.employee.passportNumber).toBe('P-001');
});

test('decimal days preserve signed cents, zero, bounds and reject binary-number or exponent input', () => {
  expect(decimalDays(' -0000.00 ')).toBe('0.00'); expect(decimalDays('0000001.2')).toBe('1.20');
  expect(decimalDays('-999999.99')).toBe('-999999.99'); expect(decimalDays('0')).toBe('0.00');
  for (const value of [0, null, '', '1e2', '+1', '1.234', '1000000', '-1000000', 'NaN', 'Infinity', '1,5']) expect(() => decimalDays(value)).toThrow();
});

test('probation days and redirection keep zero, false and null distinct without coercion', () => {
  expect(createInput(create({ ...required, probationDays: 0, allowRedirection: false })).employee).toMatchObject({ probationDays: 0, allowRedirection: false });
  expect(createInput(create({ ...required, probationDays: 4_294_967_295, allowRedirection: true })).employee.probationDays).toBe(4_294_967_295);
  for (const probationDays of [-1, .5, 4_294_967_296, '90']) expect(() => createInput(create({ ...required, probationDays }))).toThrow();
  for (const allowRedirection of [0, 1, 'true', 'false']) expect(() => createInput(create({ ...required, allowRedirection }))).toThrow();
});

test('worker costs preserve optional unknowns, explicit zero and exact two-decimal nonnegative amounts', () => {
  const employee = createInput(create({ ...required, medicalInsuranceAnnualCost: ' 0003650 ', endOfServiceAnnualCost: '1.25',
    residencyAnnualCost: '9999999999.99', housingDailyCost: '0', socialInsuranceDailyCost: null })).employee;
  expect(employee).toMatchObject({ medicalInsuranceAnnualCost: '3650.00', endOfServiceAnnualCost: '1.25',
    residencyAnnualCost: '9999999999.99', housingDailyCost: '0.00', socialInsuranceDailyCost: null });
  expect(createInput(create({ ...required, housingDailyCost: '   ' })).employee.housingDailyCost).toBeNull();
  for (const field of ['medicalInsuranceAnnualCost', 'endOfServiceAnnualCost', 'residencyAnnualCost', 'housingDailyCost', 'socialInsuranceDailyCost']) {
    for (const amount of [-1, 'NaN', 'Infinity', '-0.01', '10000000000', '0.001', '1e2', '+1', '1,25']) {
      expect(() => createInput(create({ ...required, [field]: amount }))).toThrow('EMPLOYEES_INVALID_INPUT');
    }
  }
});

test('old or mismatched field schema is refused for every mutation, and removed identity aliases are not write fields', () => {
  const operationId = randomUUID(), employeeId = randomUUID();
  for (const schemaVersion of [undefined, 1, 2, 3, '4', 5]) {
    expect(() => createInput({ schemaVersion, operationId, employee: required })).toThrow('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
    expect(() => updateInput({ schemaVersion, operationId, employeeId, expectedVersion: 1, employee: editable() })).toThrow('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
    expect(() => changeStatusInput({ schemaVersion, operationId, employeeId, expectedVersion: 1, employmentStatus: 'active' })).toThrow('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
  }
  for (const old of ['residencyNumber', 'residencyExpiresOn']) expect(() => createInput(create({ ...required, [old]: 'old' }))).toThrow('EMPLOYEES_INVALID_INPUT');
});

test('update cannot accept status or technical fields and status has an independent strict input', () => {
  const operationId = randomUUID(), employeeId = randomUUID();
  expect(updateInput({ schemaVersion: 4, operationId, employeeId, expectedVersion: 1, employee: editable() }).employee).not.toHaveProperty('employmentStatus');
  for (const extra of [{ employmentStatus: 'inactive' }, { version: 9 }, { id: randomUUID() }]) {
    expect(() => updateInput({ schemaVersion: 4, operationId, employeeId, expectedVersion: 1, employee: { ...editable(), ...extra } })).toThrow();
  }
  expect(changeStatusInput({ schemaVersion: 4, operationId, employeeId, expectedVersion: 2, employmentStatus: 'inactive' }).employmentStatus).toBe('inactive');
  expect(() => changeStatusInput({ schemaVersion: 4, operationId, employeeId, expectedVersion: 0, employmentStatus: 'active' })).toThrow();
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

test('opening amount may stay unknown and cannot be mistaken for a confirmed zero',()=>{
  const {annualLeaveOpeningBalance:_balance,...without}=required;
  expect(createInput(create(without)).employee.annualLeaveOpeningBalance).toBeNull();
  expect(createInput(create({...without,annualLeaveOpeningBalance:'0'})).employee.annualLeaveOpeningBalance).toBe('0.00');
  expect(()=>createInput({...create(),initial:undefined})).toThrow();
});
