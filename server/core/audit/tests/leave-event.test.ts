import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';
import { auditModules } from '../../../../shared/audit/contracts.ts';
import { normalizeAuditEvent } from '../event.ts';

function event() {
  return { eventId: randomUUID(), occurredAt: new Date(), actorUserId: randomUUID(), actorRoleId: randomUUID(), actorRoleCode: 'system_admin',
    module: 'leave_center', action: 'leave_center.create', entityId: randomUUID(), entityVersion: 1,
    requestId: randomUUID(), result: 'success', reasonCode: null,
    afterValues: { name: 'اختبار', nameEn: 'Test', state: 'draft', policy: emptyLeavePolicy(), version: 1 } };
}
test('leave policy snapshots and replays are accepted only for the registered module actions', () => {
  const source = event();
  expect(auditModules).toContain('leave_center');
  expect(normalizeAuditEvent(source).afterValues).toEqual(source.afterValues);
  for (const action of ['leave_center.list', 'leave_center.detail', 'leave_center.create', 'leave_center.update', 'leave_center.create.replay', 'leave_center.update.replay']) {
    expect(normalizeAuditEvent({ ...source, action }).action).toBe(action);
  }
  expect(() => normalizeAuditEvent({ ...source, module: 'organization' })).toThrow('AUDIT_UNSAFE_EVENT');
  expect(() => normalizeAuditEvent({ ...source, action: 'leave_center.unregistered' })).toThrow('AUDIT_UNSAFE_EVENT');
});
test('audit rejects unknown nested fields, active state and secret-like keys instead of dropping them', () => {
  const source = event();
  for (const policy of [{ ...emptyLeavePolicy(), password: 'never store' }, { ...emptyLeavePolicy(), wageBasis: 'basic' },
    { ...emptyLeavePolicy(), notes: 'bad\u0000text' }, { ...emptyLeavePolicy(), payMode: 'partial', payPercentage: '100' }]) {
    expect(() => normalizeAuditEvent({ ...source, afterValues: { ...source.afterValues, policy } })).toThrow('AUDIT_UNSAFE_EVENT');
  }
  expect(() => normalizeAuditEvent({ ...source, afterValues: { ...source.afterValues, state: 'active' } })).toThrow('AUDIT_UNSAFE_EVENT');
});
test('gross 200 percent and multiline notes survive normalized audit snapshots', () => {
  const policy = { ...emptyLeavePolicy(), payMode: 'deduction', payPercentage: '200', repeatDeductionPercentage: '200',
    includeWorkerCosts: true, notes: 'First line\nSecond line' };
  const source = event();
  expect(normalizeAuditEvent({ ...source, afterValues: { ...source.afterValues, policy } }).afterValues?.policy).toEqual(policy);
});
