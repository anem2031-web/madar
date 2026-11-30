import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Employee } from '../../../shared/employees/contracts.ts';
import { EmployeeForm } from '../../../client/src/modules/employees/EmployeeForm.tsx';
import { EmployeeDetails } from '../../../client/src/modules/employees/EmployeeDetails.tsx';
import { EmployeesScreen } from '../../../client/src/modules/employees/EmployeesScreen.tsx';
import { employeeMessages } from '../../../client/src/modules/employees/locale.ts';
import { blankEmployeeDraft, draftEmployeeFields, draftEmployeeUpdate, employeeDateLabel, employeeToDraft,
  invalidEmployeeField, validEmployeeDate } from '../../../client/src/modules/employees/form-data.ts';

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../../../client/src/modules/employees/useEmployees.ts', () => ({ useEmployees: () => fixture.state }));
vi.mock('../../../client/src/modules/employees/references.ts', () => ({
  useEmployeeBranches: () => ({ rows: [{ id: 'branch', name: 'Synthetic branch', version: 1 }], loading: false, error: null, reload: vi.fn() }),
  useEmployeeDepartments: () => ({ rows: [{ id: 'department', branchId: 'branch', name: 'Synthetic department', version: 1 }], loading: false, error: null, reload: vi.fn() }),
}));
const employee = (): Employee => ({ id: 'employee', version: 1, employeeNumber: '0007A', fullName: 'اسم الموظف', branchId: 'branch', departmentId: 'department',
  branchName: 'Synthetic branch', departmentName: 'Synthetic department', jobTitle: 'مسؤول', joinedOn: '2026-11-30', employmentStatus: 'active',
  mobile: '0500000000', email: 'test@example.invalid', biometricNumber: '00009', residencyNumber: 'PRIVATE-RESIDENCY',
  passportNumber: 'PRIVATE-PASSPORT', nationality: 'الجنسية', residencyExpiresOn: '2027-01-01' });
const accessHandlers = { onSessionInvalid: vi.fn(), onReadForbidden: vi.fn(), onActionForbidden: vi.fn() };
const foregroundActions = { begin: () => true, end: () => {} };
beforeEach(() => {
  fixture.state = { employees: [], selected: null, loading: false, loadingDetails: false, pending: false, notice: null, error: null,
    errorRequestId: undefined, reviewRequired: false, retryKind: null, accessInvalid: false, page: 1, hasNext: false, hasPrevious: false,
    clearFeedback: vi.fn(), select: vi.fn(), close: vi.fn(), applyFilters: vi.fn(), next: vi.fn(), previous: vi.fn(), refresh: vi.fn(),
    create: vi.fn(), update: vi.fn(), changeStatus: vi.fn(), retry: vi.fn(), discardAttempt: vi.fn() };
});

test('draft conversion preserves identifiers and maps absent optional values to null without copying status into general update', () => {
  const draft = employeeToDraft(employee()); draft.employeeNumber = '  0007A  '; draft.biometricNumber = ' 00009 ';
  draft.residencyNumber = '   '; draft.mobile = '';
  const created = draftEmployeeFields(draft), updated = draftEmployeeUpdate(draft);
  expect(created).toMatchObject({ employeeNumber: '0007A', biometricNumber: '00009', residencyNumber: null, mobile: null, employmentStatus: 'active' });
  expect(updated).not.toHaveProperty('employmentStatus'); expect(updated.employeeNumber).toBe('0007A');
  expect(invalidEmployeeField(draft, true)).toBeUndefined();
});

test('Gregorian validation rejects impossible dates while allowing past expiry and future joining dates without new business rules', () => {
  expect(validEmployeeDate('2024-02-29')).toBe(true); expect(validEmployeeDate('2023-02-29')).toBe(false);
  expect(validEmployeeDate('2026-04-31')).toBe(false); expect(validEmployeeDate('0999-01-01')).toBe(false);
  const draft = employeeToDraft(employee()); draft.joinedOn = '2099-01-01'; draft.residencyExpiresOn = '2000-01-01';
  expect(invalidEmployeeField(draft, true)).toBeUndefined();
  expect(employeeDateLabel('2026-11-30', 'ar')).toMatch(/٢٠٢٦|2026/);
  expect(employeeDateLabel('2026-11-30', 'en')).toContain('2026');
});

test('create form exposes fourteen fields and seven required values; editing excludes the independent status control', () => {
  for (const language of ['ar', 'en'] as const) {
    const props = { branches: [{ id: 'branch', name: 'Synthetic branch', version: 1 }], referencesAllowed: true,
      referencesLoading: false, referencesFailed: false, labels: employeeMessages[language], language, disabled: false,
      pending: false, accessHandlers, onCreate: async () => true, onUpdate: async () => true, onCancel: () => {} };
    const creation = renderToStaticMarkup(createElement(EmployeeForm, props));
    const editing = renderToStaticMarkup(createElement(EmployeeForm, { ...props, employee: employee() }));
    expect(creation.match(/name="(?:employeeNumber|fullName|branchId|departmentId|jobTitle|joinedOn|employmentStatus|mobile|email|biometricNumber|residencyNumber|passportNumber|nationality|residencyExpiresOn)"/g)).toHaveLength(14);
    expect(creation.match(/required=""/g)).toHaveLength(7);
    expect(editing).not.toContain('name="employmentStatus"'); expect(editing).toContain('0007A');
    expect(creation).toContain('ca-gregory'); expect(creation).toContain(employeeMessages[language].numbersHint);
  }
});

test('read-only details display every approved field with translated labels and isolated identifiers', () => {
  for (const language of ['ar', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(EmployeeDetails, { employee: employee(), language, labels: employeeMessages[language] }));
    expect(html.match(/<dt /g)).toHaveLength(14); expect(html).toContain('0007A'); expect(html).toContain('PRIVATE-RESIDENCY');
    expect(html).toContain('PRIVATE-PASSPORT'); expect(html).toContain(employeeMessages[language].employmentStatus);
    expect(html).toContain('<bdi dir="ltr">test@example.invalid</bdi>');
  }
});

test('directory rows avoid identity and contact fields; independent action buttons follow their own permissions', () => {
  fixture.state.employees = [employee()]; fixture.state.selected = null;
  const readOnly = renderToStaticMarkup(createElement(EmployeesScreen, { language: 'en', permissions: ['employees.read'], verificationPending: false, accessHandlers, foregroundActions }));
  expect(readOnly).toContain('0007A'); expect(readOnly).not.toContain('PRIVATE-RESIDENCY'); expect(readOnly).not.toContain('PRIVATE-PASSPORT');
  expect(readOnly).not.toContain('test@example.invalid'); expect(readOnly).not.toContain('>Add employee<');
  fixture.state.selected = employee();
  const updater = renderToStaticMarkup(createElement(EmployeesScreen, { language: 'en', permissions: ['employees.read', 'employees.update'], verificationPending: false, accessHandlers, foregroundActions }));
  expect(updater).toContain('>Edit employee details<'); expect(updater).not.toContain('>Change status<'); expect(updater).not.toContain('>Add employee<');
});

test('an uncertain attempt is offered explicitly and cannot repeat before manual review', () => {
  fixture.state.retryKind = 'create'; fixture.state.reviewRequired = true;
  const html = renderToStaticMarkup(createElement(EmployeesScreen, { language: 'en', permissions: ['employees.read', 'employees.create'], verificationPending: false, accessHandlers, foregroundActions }));
  expect(html).toContain('Repeat the same attempt'); expect(html).toContain('No save is retried automatically');
  expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Repeat the same attempt<\/button>/);
  expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Add employee<\/button>/);
  expect(blankEmployeeDraft().biometricNumber).toBe('');
});
