import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { LeaveCenterScreen, LeavePolicyDetails } from '../../../../client/src/modules/leave-center/LeaveCenterScreen.tsx';
import { LeavePolicyForm, leaveFormValidation } from '../../../../client/src/modules/leave-center/LeavePolicyForm.tsx';
import { leaveCenterMessages, leaveTypeName } from '../../../../client/src/modules/leave-center/locale.ts';
import { AuditDetails } from '../../../../client/src/modules/audit/AuditDetails.tsx';
import { actionLabel, auditMessages, moduleLabel, reasonLabel } from '../../../../client/src/modules/audit/locale.ts';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import type { LeavePolicy, LeaveTypeDefinition, LeaveTypeFields } from '../../../../shared/leave-center/contracts.ts';
import type { AuditEventDetail } from '../../../../shared/audit/contracts.ts';
import { createLeaveAttemptMemory } from '../../../../client/src/modules/leave-center/pending-attempt.ts';
import { LeaveWorkerCostAmounts, LeaveWorkerCostPreview } from '../../../../client/src/modules/leave-center/LeaveWorkerCostPreview.tsx';

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../../../../client/src/modules/leave-center/useLeaveCenter.ts', () => ({ useLeaveCenter: () => fixture.state }));
const noop = () => {};
const accessHandlers = { onSessionInvalid: noop, onReadForbidden: noop, onActionForbidden: noop };
const foregroundActions = { begin: () => true, end: noop };
const definition = (policy: Partial<LeavePolicy> = {}): LeaveTypeDefinition => ({
  id: '10000000-0000-4000-8000-000000000001', name: 'إجازة للمراجعة', nameEn: 'Leave for review', state: 'draft', version: 1,
  policy: { ...emptyLeavePolicy(), ...policy },
});
const fields = (policy: Partial<LeavePolicy> = {}): LeaveTypeFields => {
  const value = definition(policy); return { name: value.name, nameEn: value.nameEn, policy: value.policy };
};
beforeEach(() => {
  fixture.state = { leaveTypes: [], selected: null, loading: false, loadingDetails: false, pending: false,
    notice: null, error: null, errorRequestId: null, reviewRequired: false, retryKind: null,
    page: 1, hasPrevious: false, hasNext: false, clearFeedback: noop, refresh: noop, select: noop, next: noop, previous: noop, retry: async () => true };
});

test('the editor presents independent bilingual names and direct policies without a classification or template step', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = leaveCenterMessages[language];
    const html = renderToStaticMarkup(createElement(LeavePolicyForm, { labels, disabled: false, pending: false, onCancel: noop, onSave: async () => true }));
    expect(html).toMatch(/<input id="leave-name"[^>]*dir="rtl"[^>]*lang="ar"[^>]*required=""/);
    expect(html).toMatch(/<input id="leave-name-en"[^>]*dir="ltr"[^>]*lang="en"[^>]*required=""/);
    expect(html).toContain(labels.policyHeading); expect(html).toContain(labels.save);
    expect(html).not.toMatch(/classification|template|leave-type-category|تصنيف|قالب/);
    expect(html).not.toContain('leave-pay-percentage'); expect(html).not.toContain('leave-repeat-percentage');
    expect(html).not.toContain('type="password"');
  }
});

test('partial pay and total deduction expose distinct conditional fields and explain the gross wage basis', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = leaveCenterMessages[language];
    const render = (value: LeaveTypeDefinition) => renderToStaticMarkup(createElement(LeavePolicyForm, { labels, definition: value, disabled: false, pending: false, onCancel: noop, onSave: async () => true }));
    const partial = render(definition({ payMode: 'partial', payPercentage: '75' }));
    expect(partial).toContain(labels.paidPercentage); expect(partial).toContain(labels.partialHint);
    expect(partial).not.toContain('leave-repeat-percentage'); expect(partial).not.toContain(labels.costFirst);
    const deduction = render(definition({ payMode: 'deduction', payPercentage: '100', repeatDeductionPercentage: '200', includeWorkerCosts: true, repeatIncludeWorkerCosts: false, repetitionNotes: 'Review the period' }));
    expect(deduction).toContain(labels.deductionHint); expect(deduction).toContain(labels.costFirst);
    expect(deduction).toContain(labels.costRepeat); expect(deduction).toContain('value="200"');
    expect(deduction).toContain('Review the period'); expect(deduction).toContain(labels.costsHint);
    expect(deduction).toContain(labels.costsFormula); expect(deduction).toContain(labels.costsIncompleteHint);
  }
});

test('employee cost preview uses employee viewing permission and does not select or load an employee automatically', () => {
  const policy = definition({ payMode: 'deduction', payPercentage: '200', includeWorkerCosts: true }).policy;
  for (const language of ['ar', 'en'] as const) {
    const labels = leaveCenterMessages[language];
    const denied = renderToStaticMarkup(createElement(LeaveWorkerCostPreview, { policy, language, labels, accessHandlers, allowed: false }));
    expect(denied).toContain(labels.costsPreviewDenied); expect(denied).not.toContain('<input'); expect(denied).not.toContain('<select');
    const allowed = renderToStaticMarkup(createElement(LeaveWorkerCostPreview, { policy, language, labels, accessHandlers, allowed: true }));
    expect(allowed).toContain(labels.costsPreviewHint); expect(allowed).toContain(labels.costsSearch);
    expect(allowed).not.toContain('<select'); expect(allowed).not.toContain(labels.costsPreviewInitial);
    expect(allowed).not.toContain('name="employeeId"'); expect(allowed).not.toContain('name="dailyCost"');
  }
});

test('preview adds the daily cost independently from the wage percentage and preserves excluded and incomplete states', () => {
  const employee = { medicalInsuranceAnnualCost: '365.00', endOfServiceAnnualCost: '730.00', residencyAnnualCost: '1095.00', housingDailyCost: '4.00', socialInsuranceDailyCost: '5.00' };
  const policy = definition({ payMode: 'deduction', payPercentage: '200', repeatDeductionPercentage: '200', includeWorkerCosts: true, repeatIncludeWorkerCosts: true }).policy;
  for (const language of ['ar', 'en'] as const) {
    const labels = leaveCenterMessages[language];
    const value = renderToStaticMarkup(createElement(LeaveWorkerCostAmounts, { policy, employee, labels }));
    expect(value.match(/>15\.00</g)).toHaveLength(2); expect(value).not.toContain('>30.00<');
    const excluded = renderToStaticMarkup(createElement(LeaveWorkerCostAmounts, { policy: { ...policy, includeWorkerCosts: false, repeatIncludeWorkerCosts: false }, employee: {}, labels }));
    expect(excluded).toContain(labels.costsExcluded); expect(excluded).not.toContain(labels.costsMissing);
    const incomplete = renderToStaticMarkup(createElement(LeaveWorkerCostAmounts, { policy, employee: {}, labels }));
    expect(incomplete).toContain(labels.costsMissing); expect(incomplete).not.toContain('>0.00<');
    const unsetRepeat = renderToStaticMarkup(createElement(LeaveWorkerCostAmounts, { policy: { ...policy, repeatDeductionPercentage: null }, employee, labels }));
    expect(unsetRepeat).toContain(labels.costsNotConfigured);
  }
});

test('blank optional configuration remains blank rather than inventing entitlements or a deduction', () => {
  const value = fields();
  expect(leaveFormValidation(value)).toBeNull();
  expect(value.policy.maximumDuration).toBeNull(); expect(value.policy.annualEntitlementDays).toBeNull();
  expect(value.policy.repeatDeductionPercentage).toBeNull(); expect(value.policy.payPercentage).toBeNull();
});

test('the editor rejects invalid duration units, precision and boundary values before submitting', () => {
  for (const maximumDuration of ['0', '-1', 'NaN', 'Infinity', '1e2', '3661', '1.001', '.5', ' 2 ']) {
    expect(leaveFormValidation(fields({ maximumDuration }))).toBe('invalidDuration');
  }
  expect(leaveFormValidation(fields({ maximumDuration: '0.01' }))).toBeNull();
  expect(leaveFormValidation(fields({ maximumDuration: '3660' }))).toBeNull();
  expect(leaveFormValidation(fields({ maximumDuration: '1.5', durationUnit: 'weeks' }))).toBe('invalidDuration');
  expect(leaveFormValidation(fields({ maximumDuration: '12', durationUnit: 'months' }))).toBeNull();
  expect(leaveFormValidation(fields({ annualEntitlementDays: '0' }))).toBeNull();
  expect(leaveFormValidation(fields({ annualEntitlementAfterFiveYearsDays: '-1' }))).toBe('invalidEntitlement');
});

test('partial pay is below 100 percent and the total deduction is capped at 200 percent', () => {
  for (const payPercentage of [null, '0', '100', '200', '-1']) expect(leaveFormValidation(fields({ payMode: 'partial', payPercentage }))).toBe('invalidPercentage');
  expect(leaveFormValidation(fields({ payMode: 'partial', payPercentage: '99.99' }))).toBeNull();
  for (const payPercentage of [null, '0', '200.01', '1000']) expect(leaveFormValidation(fields({ payMode: 'deduction', payPercentage }))).toBe('invalidPercentage');
  expect(leaveFormValidation(fields({ payMode: 'deduction', payPercentage: '200' }))).toBeNull();
  expect(leaveFormValidation(fields({ payMode: 'deduction', payPercentage: '100', repeatDeductionPercentage: '200' }))).toBeNull();
  expect(leaveFormValidation(fields({ payMode: 'deduction', payPercentage: '100', repeatDeductionPercentage: '200.01' }))).toBe('invalidPercentage');
});

test('name and note limits count code points and reject missing or excessive data', () => {
  expect(leaveFormValidation({ ...fields(), name: '  ' })).toBe('invalidNames');
  expect(leaveFormValidation({ ...fields(), nameEn: 'a'.repeat(151) })).toBe('invalidNames');
  expect(leaveFormValidation({ ...fields(), name: '🌿'.repeat(150) })).toBeNull();
  expect(leaveFormValidation(fields({ notes: 'x'.repeat(1001) }))).toBe('invalidNotes');
  expect(leaveFormValidation(fields({ repetitionNotes: 'x'.repeat(201) }))).toBe('invalidNotes');
});

test('the screen identifies configuration-only state in both languages and does not offer activation or a payroll action', () => {
  for (const language of ['ar', 'en'] as const) {
    const labels = leaveCenterMessages[language];
    const html = renderToStaticMarkup(createElement(LeaveCenterScreen, { language, verificationPending: false, accessHandlers, foregroundActions, attemptScope: null, permissions: ['leave.types.read','leave.types.create','leave.types.update'] }));
    expect(html).toContain(labels.preparationNotice); expect(html).toContain(labels.empty);
    expect(html).toContain(labels.add); expect(html).not.toMatch(/activate|تفعيل|تطبيق الخصم|execute payroll/);
  }
});

test('leave editor actions and configuration shortcuts follow individual rights in both languages', () => {
  fixture.state.selected = definition();
  for (const language of ['ar','en'] as const) {
    const render = (...rights:string[]) => renderToStaticMarkup(createElement(LeaveCenterScreen, {
      language, verificationPending:false, accessHandlers, foregroundActions, attemptScope:null,
      permissions:['leave.types.read', ...rights],
    }));
    expect(render('settings.manage')).not.toMatch(/data-activity="(add|edit|annualPolicy|leaveRouting)"/);
    const hr = render('leave.types.create','leave.annual.read');
    expect(hr).toContain('data-activity="add"');
    expect(hr).toContain('data-activity="annualPolicy"');
    expect(hr).not.toMatch(/data-activity="(edit|leaveRouting)"/);
    const delegated = render('leave.types.update','leave.routing.manage');
    expect(delegated).toContain('data-activity="edit"');
    expect(delegated).toContain('data-activity="leaveRouting"');
    expect(delegated).not.toContain('data-activity="add"');
  }
});

test('a lost save response exposes the explicit same-attempt retry while blocking new saves and navigation', () => {
  fixture.state.reviewRequired = true; fixture.state.retryKind = 'create'; fixture.state.error = 'LEAVE_CENTER_UNCERTAIN';
  const labels = leaveCenterMessages.ar;
  const html = renderToStaticMarkup(createElement(LeaveCenterScreen, { language: 'ar', verificationPending: false, accessHandlers, foregroundActions, attemptScope: null, permissions: ['leave.types.read','leave.types.create','leave.types.update'] }));
  expect(html).toContain(labels.retryNotice);
  expect(html).toMatch(new RegExp(`<button[^>]*>(?:${labels.retry})<`));
  expect(html).toContain(`<button data-activity="add" type="button" class="primary-button" disabled="">${labels.add}</button>`);
  expect(html).toContain(`<button data-activity="refresh" type="button" class="control" disabled="">${labels.refresh}</button>`);
});

test('background session verification keeps the policy detail visible and locks its actions', () => {
  fixture.state.selected = definition(); fixture.state.leaveTypes = [fixture.state.selected];
  const labels = leaveCenterMessages.en;
  const html = renderToStaticMarkup(createElement(LeaveCenterScreen, { language: 'en', verificationPending: true, accessHandlers, foregroundActions, attemptScope: null, permissions: ['leave.types.read','leave.types.create','leave.types.update'] }));
  expect(html).toContain('Leave for review');
  expect(html).toContain(`<button data-activity="edit" type="button" class="primary-button mt-4" disabled="">${labels.edit}</button>`);
});

test('the saved definition uses the selected language and safely renders notes as text', () => {
  const value = definition({ payMode: 'deduction', payPercentage: '200', notes: '<script>alert(1)</script>' });
  expect(leaveTypeName(value, 'ar')).toBe(value.name); expect(leaveTypeName(value, 'en')).toBe(value.nameEn);
  for (const language of ['ar', 'en'] as const) {
    const html = renderToStaticMarkup(createElement(LeavePolicyDetails, { definition: value, language }));
    expect(html).toContain(leaveCenterMessages[language].draft); expect(html).toContain('200%');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;'); expect(html).not.toContain('<script>');
    expect(html).not.toContain('schemaVersion'); expect(html).not.toContain('payMode');
  }
});

test('audit events and saved before/after policy values are translated rather than showing JSON field codes', () => {
  const value = definition({ payMode: 'deduction', payPercentage: '100', repeatDeductionPercentage: '200', includeWorkerCosts: true, notes: 'Policy review note' });
  const event: AuditEventDetail = { eventId: value.id, occurredAt: '2026-12-09T00:00:00.000Z', actorUserId: value.id,
    actorRoleId: value.id, actorRoleCode: 'system_admin', module: 'leave_center', action: 'leave_center.update', entityId: value.id,
    entityVersion: 2, requestId: value.id, result: 'success', reasonCode: null, beforeValues: { name: value.name, nameEn: value.nameEn, state: 'draft', policy: emptyLeavePolicy(), version: 1 },
    afterValues: { name: value.name, nameEn: value.nameEn, state: 'draft', policy: value.policy, version: 2 }, metadata: { changed: true } };
  for (const language of ['ar', 'en'] as const) {
    const labels = auditMessages[language];
    expect(moduleLabel('leave_center', labels)).toBe(labels.moduleLeaveCenter);
    for (const action of ['list', 'detail', 'create', 'update', 'create.replay', 'update.replay']) expect(actionLabel(`leave_center.${action}`, labels)).not.toBe(labels.unknownAction);
    expect(reasonLabel('LEAVE_CENTER_OPERATION_CONFLICT', labels)).toBe(labels.reasonOperationConflict);
    const html = renderToStaticMarkup(createElement(AuditDetails, { event, language, labels, disabled: false, onClose: noop }));
    expect(html).toContain(labels.fieldLeavePolicy); expect(html).toContain(leaveCenterMessages[language].draft);
    expect(html).toContain(leaveCenterMessages[language].repeatPercentage); expect(html).toContain('200%');
    expect(html).not.toContain('repeatDeductionPercentage'); expect(html).not.toContain('schemaVersion');
  }
});

test('one trusted user keeps the same pending operation and UUID across route views', () => {
  const memory = createLeaveAttemptMemory();
  const scope = memory.forTrustedUser('ADMIN')!;
  const attempt = { kind: 'create' as const, input: { ...fields({ payMode: 'deduction', payPercentage: '200' }), operationId: '20000000-0000-4000-8000-000000000001' } };
  scope.store(attempt);
  const returnedScope = memory.forTrustedUser('ADMIN')!;
  expect(returnedScope).toBe(scope); expect(returnedScope.read()).toEqual(attempt);
  expect(returnedScope.read()?.input.operationId).toBe(attempt.input.operationId);
  scope.clear(); expect(returnedScope.read()).toBeNull(); expect(scope.isCurrent()).toBe(true);
});

test('logout or loss of trusted access clears the old operation even if the same username signs in again', () => {
  const memory = createLeaveAttemptMemory();
  const old = memory.forTrustedUser('ADMIN')!;
  const attempt = { kind: 'create' as const, input: { ...fields(), operationId: '20000000-0000-4000-8000-000000000001' } };
  old.store(attempt);
  expect(memory.forTrustedUser(null)).toBeNull(); expect(old.read()).toBeNull(); expect(old.isCurrent()).toBe(false);
  const next = memory.forTrustedUser('ADMIN')!;
  expect(next).not.toBe(old); expect(next.read()).toBeNull();
  old.store(attempt); expect(old.read()).toBeNull(); expect(next.read()).toBeNull();
});

test('changing users isolates pending operations and late work from the old scope cannot affect the new user', () => {
  const memory = createLeaveAttemptMemory();
  const first = memory.forTrustedUser('ADMIN')!;
  const attempt = { kind: 'create' as const, input: { ...fields(), operationId: '20000000-0000-4000-8000-000000000001' } };
  first.store(attempt);
  const second = memory.forTrustedUser('ANOTHER')!;
  const nextAttempt = { ...attempt, input: { ...attempt.input, operationId: '20000000-0000-4000-8000-000000000002' } };
  second.store(nextAttempt); first.clear(); first.store(attempt);
  expect(first.read()).toBeNull(); expect(second.read()).toEqual(nextAttempt);
});

test('separate application instances do not share pending leave operations', () => {
  const first = createLeaveAttemptMemory(), second = createLeaveAttemptMemory();
  first.forTrustedUser('ADMIN')!.store({ kind: 'create', input: { ...fields(), operationId: '20000000-0000-4000-8000-000000000001' } });
  expect(second.forTrustedUser('ADMIN')!.read()).toBeNull();
});
