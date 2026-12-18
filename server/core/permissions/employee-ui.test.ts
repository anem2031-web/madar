import { initialData, messages as leaveMessages } from '../../../client/src/modules/employees/InitialLeave.tsx';
import { RestIssueAlert, restScheduleIssue } from '../../../client/src/modules/employees/LeavePanel.tsx';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Employee } from '../../../shared/employees/contracts.ts';
import type { EmployeeFieldKey } from '../../../shared/employees/fields.ts';
import { EmployeeForm } from '../../../client/src/modules/employees/EmployeeForm.tsx';
import { EmployeeDetails } from '../../../client/src/modules/employees/EmployeeDetails.tsx';
import { EmployeesScreen } from '../../../client/src/modules/employees/EmployeesScreen.tsx';
import { employeeErrorText, employeeMessages } from '../../../client/src/modules/employees/locale.ts';
import { blankEmployeeDraft, draftEmployeeFields, draftEmployeeUpdate, employeeDateLabel, employeeDecimal, employeeProbationDays,
  employeeToDraft, invalidEmployeeField, missingEmployeeFields, validEmployeeDate } from '../../../client/src/modules/employees/form-data.ts';
import { workerOperatingCostFields } from '../../../shared/employees/operating-costs.ts';
import { WorkerOperatingCostSummary } from '../../../client/src/modules/employees/WorkerOperatingCostSummary.tsx';

test('rest conflicts preserve the first period and render in the current language without revalidation', () => {
  const base = {start:'2026-12-01',end:null,days:[5],reason:'base'};
  const first = {...base, start:'2026-12-05',end:'2026-12-08'};
  const second = {...base, start:'2026-12-08',end:'2026-12-11'};
  const rows = [second,base,first];
  const issue = restScheduleIssue(rows);
  expect(issue).toEqual({kind:'conflict',start:first.start,end:first.end});
  expect(rows).toEqual([second,base,first]);
  expect(restScheduleIssue([first,base,{...second,start:'2026-12-09'}])).toBeNull();
  if (!issue) throw new Error('Expected overlapping rest periods');
  for (const language of ['ar','en'] as const) {
    const html = renderToStaticMarkup(createElement(RestIssueAlert,{issue,language}));
    expect(html).toContain('role="alert"');
    expect(html).toContain(leaveMessages[language].conflict);
    expect(html).toContain(leaveMessages[language].conflictHint);
    expect(html).not.toContain(leaveMessages[language==='ar'?'en':'ar'].conflict);
    expect(html).toContain('<bdi dir="ltr">2026-12-05 – 2026-12-08</bdi>');
  }
});

test('the empty weekday warning uses the current interface language', () => {
  const issue = restScheduleIssue([{start:'2026-12-01',end:null,days:[],reason:'test'}]);
  expect(issue).toEqual({kind:'weeklyIssue'});
  if (!issue) throw new Error('Expected a missing weekday');
  for (const language of ['en','ar'] as const) {
    const html = renderToStaticMarkup(createElement(RestIssueAlert,{issue,language}));
    expect(html).toContain(leaveMessages[language].weeklyIssue);
    expect(html).not.toContain(leaveMessages[language].conflict);
  }
});

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown>, branchNameEn: 'Synthetic branch' as string | null }));
vi.mock('../../../client/src/modules/employees/useEmployees.ts', () => ({ useEmployees: () => fixture.state }));
vi.mock('../../../client/src/modules/employees/references.ts', () => ({
  useEmployeeBranches: () => ({ rows: [{ id: 'branch', name: 'فرع', nameEn: fixture.branchNameEn, version: 1 }], loading: false, error: null, reload: vi.fn() }),
  useEmployeeDepartments: () => ({ rows: [{ id: 'department', branchId: 'branch', name: 'قسم', nameEn: 'Synthetic department', version: 1 }], loading: false, error: null, reload: vi.fn() }),
}));
const employee = (): Employee => ({
  id: 'employee', version: 1, employeeNumber: '0007A', fullName: 'اسم الموظف', fullNameEn: 'Synthetic employee', branchId: 'branch', departmentId: 'department',
  branchName: 'فرع', branchNameEn: 'Synthetic branch', departmentName: 'قسم', departmentNameEn: 'Synthetic department',
  jobTitle: 'مسؤول', jobTitleEn: 'Officer', joinedOn: '2026-11-30', employmentStatus: 'active', mobile: '0500000000', email: 'test@example.invalid',
  biometricNumber: '00009', identityNumber: 'PRIVATE-IDENTITY', identityExpiresOn: '2027-01-01', passportNumber: 'PRIVATE-PASSPORT', nationality: 'الجنسية',
  contractType: 'عقد', gender: 'قيمة الجنس', maritalStatus: 'قيمة الحالة', addressAr: 'PRIVATE-ADDRESS', addressEn: 'PRIVATE-ADDRESS-EN',
  birthDate: '1990-02-28', annualLeaveOpeningBalance: '0.00', passportExpiresOn: null, managerEmployeeNumber: '000Manager', contractExpiresOn: '2028-01-01',
  socialInsuranceNumber: null, drivingLicenseNumber: null, drivingLicenseExpiresOn: null, identityVersion: '1', probationDays: 0,
  destinationCountry: null, rentalContractNumber: null, extensionNumber: null, allowRedirection: false, bankName: null, iban: 'PRIVATE-IBAN',
  paymentMethod: null, companyCode: 'COMPANY', team: null, insuranceOccupation: null, employeeReference: null,
  medicalInsuranceAnnualCost: null, endOfServiceAnnualCost: null, residencyAnnualCost: null, housingDailyCost: null, socialInsuranceDailyCost: null,
});
const required: EmployeeFieldKey[] = ['employeeNumber', 'fullName', 'fullNameEn', 'branchId', 'departmentId', 'jobTitle', 'jobTitleEn', 'contractType',
  'nationality', 'email', 'mobile', 'identityNumber', 'identityExpiresOn', 'gender', 'maritalStatus', 'addressAr', 'addressEn', 'joinedOn',
  'birthDate', 'managerEmployeeNumber', 'contractExpiresOn', 'identityVersion', 'companyCode', 'employmentStatus'];
const accessHandlers = { onSessionInvalid: vi.fn(), onReadForbidden: vi.fn(), onActionForbidden: vi.fn() };
const foregroundActions = { begin: () => true, end: () => {} };
function formProps(language: 'ar' | 'en') {
  return { branches: [{ id: 'branch', name: 'فرع', nameEn: fixture.branchNameEn, version: 1 }], referencesAllowed: true,
    referencesLoading: false, referencesFailed: false, labels: employeeMessages[language], language, disabled: false,
    pending: false, accessHandlers, foregroundActions, onCreate: async () => true, onUpdate: async () => true, onCancel: () => {} };
}
beforeEach(() => {
  fixture.branchNameEn = 'Synthetic branch';
  fixture.state = { employees: [], selected: null, loading: false, loadingDetails: false, pending: false, notice: null, error: null,
    errorRequestId: undefined, reviewRequired: false, retryKind: null, accessInvalid: false, clientUpdateRequired: false, page: 1, hasNext: false, hasPrevious: false,
    clearFeedback: vi.fn(), select: vi.fn(), close: vi.fn(), applyFilters: vi.fn(), next: vi.fn(), previous: vi.fn(), refresh: vi.fn(),
    create: vi.fn(), update: vi.fn(), changeStatus: vi.fn(), retry: vi.fn(), discardAttempt: vi.fn() };
});

test('draft conversion preserves identifiers, zero and false while general updates exclude status', () => {
  const draft = employeeToDraft(employee()); draft.employeeNumber = '  0007A  '; draft.biometricNumber = ' 00009 ';
  draft.passportNumber = '   '; draft.annualLeaveOpeningBalance = '-00002.5';
  const created = draftEmployeeFields(draft), updated = draftEmployeeUpdate(draft);
  expect(created).toMatchObject({ employeeNumber: '0007A', biometricNumber: '00009', passportNumber: null,
    annualLeaveOpeningBalance: '-2.50', probationDays: 0, allowRedirection: false, employmentStatus: 'active' });
  expect(updated).not.toHaveProperty('employmentStatus'); expect(updated.employeeNumber).toBe('0007A');
  expect(invalidEmployeeField(draft, true)).toBeUndefined();
  draft.probationDays = ''; draft.allowRedirection = '';
  expect(draftEmployeeFields(draft)).toMatchObject({ probationDays: null, allowRedirection: null });
});

test('signed balances and optional probation enforce technical precision without turning blank into zero', () => {
  expect(employeeDecimal('0')).toBe('0.00'); expect(employeeDecimal('-0.00')).toBe('0.00');
  expect(employeeDecimal('  -00012.5 ')).toBe('-12.50'); expect(employeeDecimal('999999.99')).toBe('999999.99');
  for (const value of ['', '1.234', '1000000', 'NaN', '1e3', 'Infinity', '.5']) expect(employeeDecimal(value)).toBeUndefined();
  expect(employeeProbationDays('0')).toBe(0); expect(employeeProbationDays('4294967295')).toBe(4_294_967_295);
  for (const value of ['', '-1', '1.5', '4294967296', '1e3']) expect(employeeProbationDays(value)).toBeUndefined();
});

test('all twenty-four required values are validated independently and optional values stay optional', () => {
  for (const field of required) {
    const draft = employeeToDraft(employee()); draft[field] = '';
    expect(invalidEmployeeField(draft, true), field).toBe(field);
  }
  const draft = employeeToDraft(employee()); draft.employmentStatus = '';
  expect(invalidEmployeeField(draft, false)).toBeUndefined();
  draft.employmentStatus = 'active'; draft.allowRedirection = 'yes'; expect(invalidEmployeeField(draft, true)).toBe('allowRedirection');
  draft.allowRedirection = ''; draft.email = 'broken'; expect(invalidEmployeeField(draft, true)).toBe('email');
});

test('Gregorian dates reject impossible days and do not introduce new chronology rules', () => {
  expect(validEmployeeDate('2024-02-29')).toBe(true); expect(validEmployeeDate('2023-02-29')).toBe(false);
  expect(validEmployeeDate('2026-04-31')).toBe(false); expect(validEmployeeDate('0999-01-01')).toBe(false);
  const draft = employeeToDraft(employee()); draft.joinedOn = '2099-01-01'; draft.identityExpiresOn = '2000-01-01';
  expect(invalidEmployeeField(draft, true)).toBeUndefined(); draft.passportExpiresOn = '2023-02-29';
  expect(invalidEmployeeField(draft, true)).toBe('passportExpiresOn');
  expect(employeeDateLabel('2026-11-30', 'ar')).toMatch(/٢٠٢٦|2026/); expect(employeeDateLabel('2026-11-30', 'en')).toContain('2026');
});

test('legacy nulls become blank drafts and missing required values are explicit', () => {
  const record = { ...employee(), fullNameEn: null, companyCode: null, annualLeaveOpeningBalance: null, probationDays: null, allowRedirection: null };
  const draft = employeeToDraft(record);
  for (const field of ['fullNameEn', 'companyCode', 'annualLeaveOpeningBalance', 'probationDays', 'allowRedirection'] as const) expect(draft[field]).toBe('');
  expect(missingEmployeeFields(record)).toEqual(['fullNameEn', 'companyCode']);
  const html = renderToStaticMarkup(createElement(EmployeeDetails, { employee: record, language: 'en', labels: employeeMessages.en }));
  expect(html).toContain(employeeMessages.en.legacyIncomplete); expect(html).toContain(employeeMessages.en.missing);
});

test('three bilingual steps partition all fields, keep required flags, and show final save only on step three', () => {
  for (const language of ['ar', 'en'] as const) {
    const all: string[] = [], requiredNames: string[] = [];
    for (let step = 0; step < 3; step++) {
      const savedDraft = { draft: { id: 'draft', employeeId: null, baseEmployeeVersion: null, step, version: 1,
        updatedAt: '', fields: employeeToDraft(employee()) }, employee: null, conflict: false };
      const html = renderToStaticMarkup(createElement(EmployeeForm, { ...formProps(language), savedDraft }));
      const controls = (html.match(/<(?:input|select)\b[^>]*>/g) ?? []).filter(control=>control.includes('name="'));
      if(step===1) expect(html).toContain(language==='ar'?'تاريخ سريان الحالة':'Status effective date');
      all.push(...controls.map(control => /name="([^"]+)"/.exec(control)![1]));
      requiredNames.push(...controls.filter(c => c.includes('required=""')).map(c => /name="([^"]+)"/.exec(c)![1]));
      expect(html).toContain(employeeMessages[language].saveDraft);
      expect(html.includes('>' + employeeMessages[language].finalSave + '</button>')).toBe(step === 2);
      if (step === 0) { expect(html).not.toContain('name="identityNumber"'); expect(html).not.toContain('name="branchId"'); }
      const editing = renderToStaticMarkup(createElement(EmployeeForm, { ...formProps(language), employee: employee(), savedDraft }));
      expect(editing).not.toContain('name="employmentStatus"');
    }
    expect(all).toHaveLength(47); expect(new Set(all).size).toBe(47); expect(requiredNames.sort()).toEqual([...required].sort());
  }
});

test('incomplete references explain completion but do not block saving a partial draft', () => {
  fixture.branchNameEn = null;
  const html = renderToStaticMarkup(createElement(EmployeeForm, { ...formProps('en'), employee: { ...employee(), branchNameEn: null } }));
  expect(html).toContain(employeeMessages.en.referencesIncomplete);
  expect(html).toContain('>Save draft</button>');
  expect(employeeErrorText('EMPLOYEES_DRAFT_CONFLICT', employeeMessages.ar)).toBe(employeeMessages.ar.draftConflict);
});

test('details expose forty-nine logical values, preserve zero/false and isolate private identifiers', () => {
  for (const language of ['ar', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(EmployeeDetails, { employee: employee(), language, labels: employeeMessages[language] }));
    expect(html.match(/<dt /g)).toHaveLength(49); expect(html).toContain('0007A'); expect(html).toContain('PRIVATE-IDENTITY');
    expect(html).toContain('PRIVATE-PASSPORT'); expect(html).toContain(employeeMessages[language].employmentStatus);
    expect(html).toContain('<bdi dir="ltr">test@example.invalid</bdi>'); expect(html).toContain('<bdi dir="ltr">0</bdi>');
    expect(html).toContain(employeeMessages[language].no); expect(html).toContain('0.00');
    expect(html).toContain(employeeMessages[language].branchEnglishName); expect(html).toContain(employeeMessages[language].departmentEnglishName);
  }
});

test('operating cost inputs remain optional and round-trip exact decimal strings without borrowing the insurance number', () => {
  const draft = employeeToDraft(employee()); draft.socialInsuranceNumber = '000Insurance';
  for (const field of workerOperatingCostFields) {
    expect(draft[field]).toBe(''); expect(draftEmployeeFields(draft)[field]).toBeNull();
    draft[field] = '0'; expect(draftEmployeeFields(draft)[field]).toBe('0.00');
    for (const value of ['-1', '1.234', '10000000000', '1e2', 'NaN']) {
      draft[field] = value; expect(invalidEmployeeField(draft, true)).toBe(field);
    }
    draft[field] = '9999999999.99'; expect(invalidEmployeeField(draft, true)).toBeUndefined();
    expect(draftEmployeeFields(draft)[field]).toBe('9999999999.99'); draft[field] = '';
  }
  expect(draftEmployeeFields(draft).socialInsuranceNumber).toBe('000Insurance');
});

test('the third step shows distinct annual and daily costs with a read-only calculated total in both languages', () => {
  const costs = { medicalInsuranceAnnualCost: '365.00', endOfServiceAnnualCost: '730.00', residencyAnnualCost: '1095.00', housingDailyCost: '4.00', socialInsuranceDailyCost: '5.00' };
  for (const language of ['ar', 'en'] as const) {
    const labels = employeeMessages[language], record = { ...employee(), ...costs };
    const savedDraft = { draft: { id: 'cost-draft', employeeId: null, baseEmployeeVersion: null, step: 2, version: 1, updatedAt: '', fields: employeeToDraft(record) }, employee: null, conflict: false };
    const html = renderToStaticMarkup(createElement(EmployeeForm, { ...formProps(language), savedDraft }));
    expect(html).toContain(labels.workerCosts); expect(html).toContain(labels.workerCostsFormula); expect(html).toContain(labels.workerCostsYearHint);
    expect(html).toContain('<bdi dir="ltr">15.00</bdi>'); expect(html).toContain('<output ');
    expect(html).not.toContain('name="dailyOperatingCost"');
    for (const field of workerOperatingCostFields) {
      const control = new RegExp(`<input[^>]+id="employee-${field}"[^>]*>`).exec(html)?.[0];
      expect(control).toContain('inputMode="decimal"'); expect(control).toContain('dir="ltr"'); expect(control).not.toContain('required=""');
    }
    const details = renderToStaticMarkup(createElement(EmployeeDetails, { employee: record, language, labels }));
    expect(details).toContain(labels.dailyOperatingCost); expect(details).toContain('<bdi dir="ltr">15.00</bdi>');
    expect(details).not.toContain(labels.workerCostsIncomplete);
  }
});

test('blank costs and invalid drafts never show a misleading zero daily total', () => {
  const labels = employeeMessages.en;
  const empty = renderToStaticMarkup(createElement(WorkerOperatingCostSummary, { fields: {}, labels, idPrefix: 'empty-costs' }));
  expect(empty).toContain(labels.workerCostsIncomplete); expect(empty).not.toContain('<bdi dir="ltr">0.00</bdi>');
  const invalid = renderToStaticMarkup(createElement(WorkerOperatingCostSummary, { fields: { medicalInsuranceAnnualCost: '-1' }, labels, idPrefix: 'invalid-costs' }));
  expect(invalid).toContain(labels.workerCostsInvalid);
  const zero = Object.fromEntries(workerOperatingCostFields.map(field => [field, '0.00']));
  expect(renderToStaticMarkup(createElement(WorkerOperatingCostSummary, { fields: zero, labels, idPrefix: 'zero-costs' }))).toContain('<bdi dir="ltr">0.00</bdi>');
});

test('directory selects names by interface language without leaking private identity, contact or bank fields', () => {
  fixture.state.employees = [employee()]; fixture.state.selected = null;
  const props = { permissions: ['employees.read'], verificationPending: false, accessHandlers, foregroundActions };
  const english = renderToStaticMarkup(createElement(EmployeesScreen, { ...props, language: 'en' }));
  expect(english).toContain('Synthetic employee'); expect(english).toContain('Synthetic branch'); expect(english).toContain('Officer');
  for (const secret of ['PRIVATE-IDENTITY', 'PRIVATE-PASSPORT', 'PRIVATE-IBAN', 'PRIVATE-ADDRESS', 'test@example.invalid']) expect(english).not.toContain(secret);
  expect(english).not.toContain('>Add employee<');
  const arabic = renderToStaticMarkup(createElement(EmployeesScreen, { ...props, language: 'ar' })); expect(arabic).toContain('اسم الموظف');
  fixture.state.employees = [{ ...employee(), fullNameEn: null }];
  expect(renderToStaticMarkup(createElement(EmployeesScreen, { ...props, language: 'en' }))).toContain('اسم الموظف');
  fixture.state.selected = employee();
  const updater = renderToStaticMarkup(createElement(EmployeesScreen, { ...props, language: 'en', permissions: ['employees.read', 'employees.update'] }));
  expect(updater).toContain('>Edit employee details<'); expect(updater).not.toContain('>Change status<'); expect(updater).not.toContain('>Add employee<');
});

test('uncertain attempts require manual review and a client update cannot be bypassed by another save', () => {
  fixture.state.retryKind = 'create'; fixture.state.reviewRequired = true;
  const props = { language: 'en' as const, permissions: ['employees.read', 'employees.create'], verificationPending: false, accessHandlers, foregroundActions };
  const html = renderToStaticMarkup(createElement(EmployeesScreen, props));
  expect(html).toContain('Repeat the same attempt'); expect(html).toContain('No save is retried automatically');
  expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Repeat the same attempt<\/button>/);
  expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Add employee<\/button>/);
  fixture.state.retryKind = null; fixture.state.reviewRequired = false; fixture.state.clientUpdateRequired = true;
  const outdated = renderToStaticMarkup(createElement(EmployeesScreen, props));
  expect(outdated).toContain(employeeMessages.en.clientUpdateRequired); expect(outdated).toContain('>Reload page<');
  expect(outdated).toMatch(/<button[^>]+disabled=""[^>]*>Add employee<\/button>/);
  expect(blankEmployeeDraft().annualLeaveOpeningBalance).toBe(''); expect(blankEmployeeDraft().allowRedirection).toBe('');
});

test('new employee setup requires confirmation, never assumes a Friday or a balance',()=>{
  const d=blankEmployeeDraft(); d.joinedOn='2026-12-01';
  expect(initialData(d)).toBeNull();
  d.statusFrom=d.joinedOn;
  expect(initialData(d)).toEqual({start:d.joinedOn});
  d.restDays='5,6'; d.openingMode='verified';
  expect(initialData(d)).toBeNull();
  Object.assign(d,{annualLeaveOpeningBalance:'0',openingThrough:'2026-12-01',openingRef:'sample',openingMatched:'yes'});
  expect(initialData(d)).toMatchObject({rest:{days:[5,6]},opening:{amount:'0.00',mode:'verified'}});
});
