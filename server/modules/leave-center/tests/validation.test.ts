import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import { createInput, detailInput, listInput, policyInput, updateInput } from '../validation.ts';
import { readLeaveTypeDefinition, readWriteResult } from '../write-response.ts';

const input = () => ({ operationId: randomUUID(), name: 'إجازة', nameEn: 'Leave', policy: emptyLeavePolicy() });
test('names and exact decimal policy values normalize in deterministic order', () => {
  const value = input(); value.name = '  إجازة  ';
  value.policy.maximumDuration = '0021.00'; value.policy.annualEntitlementDays = '0000.10';
  const reordered = Object.fromEntries(Object.entries(value.policy).reverse());
  const expected = createInput(value);
  expect(expected.name).toBe('إجازة'); expect(expected.policy.maximumDuration).toBe('21');
  expect(expected.policy.annualEntitlementDays).toBe('0.1');
  expect(JSON.stringify(createInput({ ...value, policy: reordered }))).toBe(JSON.stringify(expected));
  expect(expected.policy.schemaVersion).toBe(1);
});
test.each([undefined, null, [], {}, { ...input(), category: 'annual' }, { ...input(), operationId: undefined },
  { ...input(), name: '' }, { ...input(), nameEn: ' '.repeat(4) }, { ...input(), name: 'أ'.repeat(151) },
  { ...input(), policy: undefined }, { ...input(), policy: { ...emptyLeavePolicy(), unknown: true } },
])('strict definition rejects missing or unknown data %#', value => {
  expect(() => createInput(value)).toThrow('LEAVE_CENTER_INVALID_INPUT');
});
test.each(['-1', '1e2', 'NaN', 'Infinity', '3660.01', '1.001', ' 1 ', '', 1, Number.NaN, Number.POSITIVE_INFINITY, true])('decimal validation rejects %s', value => {
  expect(() => policyInput({ ...emptyLeavePolicy(), annualEntitlementDays: value })).toThrow('LEAVE_CENTER_INVALID_INPUT');
});
test('duration units preserve weeks/months without automatic conversion and reject fractional units', () => {
  for (const durationUnit of ['weeks', 'months'] as const) {
    expect(policyInput({ ...emptyLeavePolicy(), durationUnit, maximumDuration: '12' })).toMatchObject({ durationUnit, maximumDuration: '12' });
    expect(() => policyInput({ ...emptyLeavePolicy(), durationUnit, maximumDuration: '1.5' })).toThrow('LEAVE_CENTER_INVALID_INPUT');
  }
  expect(() => policyInput({ ...emptyLeavePolicy(), maximumDuration: '0' })).toThrow('LEAVE_CENTER_INVALID_INPUT');
  expect(policyInput({ ...emptyLeavePolicy(), maximumDuration: '1.25' }).maximumDuration).toBe('1.25');
});
test('names reject controls while policy notes preserve multiline text safely', () => {
  for (const name of ['اسم\nآخر', 'Name\u0000', 'Name\u007f']) expect(() => createInput({ ...input(), name })).toThrow('LEAVE_CENTER_INVALID_INPUT');
  expect(policyInput({ ...emptyLeavePolicy(), notes: 'First\nSecond\ttext\r\nThird' }).notes).toBe('First\nSecond\ttext\r\nThird');
  expect(() => policyInput({ ...emptyLeavePolicy(), notes: 'Bad\u0000note' })).toThrow('LEAVE_CENTER_INVALID_INPUT');
});
test.each([
  { payMode: 'partial', payPercentage: '0' }, { payMode: 'partial', payPercentage: '100' },
  { payMode: 'deduction', payPercentage: '200.01' }, { payMode: 'deduction', payPercentage: null },
  { payMode: 'paid', payPercentage: '100' }, { payMode: 'unpaid', payPercentage: '0' },
  { includeWorkerCosts: true }, { repeatIncludeWorkerCosts: true }, { repetitionNotes: 'stale hidden value' },
  { repeatDeductionPercentage: '200' }, { payMode: ['paid'] }, { durationUnit: ['days'] }, { balanceEffect: ['none'] },
  { wageBasis: 'basic' }, { requiresApproval: 1 }, { notes: 'أ'.repeat(1001) }, { repetitionNotes: 'أ'.repeat(201) },
])('pay and hidden policy fields reject incompatible state %#', changes => {
  expect(() => policyInput({ ...emptyLeavePolicy(), ...changes })).toThrow('LEAVE_CENTER_INVALID_INPUT');
});
test('partial pay and repeated gross-day deduction remain configuration only', () => {
  expect(policyInput({ ...emptyLeavePolicy(), payMode: 'partial', payPercentage: '75.00' })).toMatchObject({ payMode: 'partial', payPercentage: '75', wageBasis: 'gross' });
  expect(policyInput({ ...emptyLeavePolicy(), payMode: 'deduction', payPercentage: '100', repeatDeductionPercentage: '200',
    includeWorkerCosts: true, repeatIncludeWorkerCosts: true, repetitionNotes: '  within agreed period  ' })).toMatchObject({
    payPercentage: '100', repeatDeductionPercentage: '200', repeatIncludeWorkerCosts: true, repetitionNotes: 'within agreed period',
  });
  expect(() => policyInput({ ...emptyLeavePolicy(), payMode: 'deduction', payPercentage: '100', repeatIncludeWorkerCosts: true })).toThrow('LEAVE_CENTER_INVALID_INPUT');
});
test('UUID cursors and bounded optimistic versions are strict', () => {
  const id = randomUUID(); expect(detailInput({ leaveTypeId: id.toUpperCase() })).toEqual({ leaveTypeId: id });
  expect(listInput(undefined)).toEqual({}); expect(listInput({ cursor: id })).toEqual({ cursor: id });
  for (const value of [{ cursor: 'bad' }, { limit: 1000 }, null]) expect(() => listInput(value)).toThrow('LEAVE_CENTER_INVALID_INPUT');
  for (const expectedVersion of [0, -1, 4_294_967_296, 1.1, '1']) {
    expect(() => updateInput({ ...input(), leaveTypeId: id, expectedVersion })).toThrow('LEAVE_CENTER_INVALID_INPUT');
  }
});
test('receipt snapshots accept JSON key reordering but reject corrupt or noncanonical stored values', () => {
  const { operationId: _operationId, ...fields } = createInput(input());
  const row = { id: randomUUID(), ...fields, state: 'draft', version: 1 };
  expect(readWriteResult({ changed: true, leaveType: { ...row, policy: Object.fromEntries(Object.entries(row.policy).reverse()) } })).toEqual({ changed: true, leaveType: row });
  for (const broken of [{ ...row, state: 'active' }, { ...row, name: ' untrimmed ' }, { ...row, version: 0 }, { ...row, extra: true },
    { ...row, policy: { ...row.policy, annualEntitlementDays: '1.00' } }]) {
    expect(() => readLeaveTypeDefinition(broken)).toThrow('Stored leave definition is invalid.');
  }
  expect(() => readWriteResult({ changed: 'yes', leaveType: row })).toThrow('Stored leave write result is invalid.');
});
