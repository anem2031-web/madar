import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { auditModules } from '../../../../shared/audit/contracts.ts';
import { timeSettingsErrorCodes } from '../../../../shared/errors/contracts.ts';
import { actionLabel, auditMessages, moduleLabel, reasonLabel } from '../../../../client/src/modules/audit/locale.ts';
import { normalizeAuditEvent } from '../event.ts';
import { memoryAuditEvent } from './memory-store.ts';

function event() {
  return memoryAuditEvent({
    module: 'time_settings', action: 'time_settings.correct',
    beforeValues: { calendarKind: 'gregorian', startMinute: 0, endMinute: 1439, effectiveDate: '2024-02-29', version: 1 },
    afterValues: { calendarKind: 'hijri', startMinute: 1439, endMinute: 0, effectiveDate: '2024-02-29', version: 2 },
    metadata: { operationId: randomUUID(), replayed: false },
  });
}

test('only registered time actions are accepted and every action and failure has a label in both languages', () => {
  const source = event();
  expect(auditModules).toContain('time_settings');
  for (const suffix of ['current', 'history', 'detail', 'preview', 'save', 'correct', 'save.replay']) {
    const action = 'time_settings.' + suffix;
    expect(normalizeAuditEvent({ ...source, action })).toEqual({ ...source, action });
    for (const labels of Object.values(auditMessages)) expect(actionLabel(action, labels)).not.toBe(labels.unknownAction);
  }
  for (const labels of Object.values(auditMessages)) {
    expect(moduleLabel(source.module, labels)).toBe(labels.moduleTimeSettings);
    for (const code of timeSettingsErrorCodes) expect(reasonLabel(code, labels)).not.toBe(labels.unknownReason);
  }
  for (const change of [{ module: 'users' }, { action: 'users.create' }, { action: 'time_settings.delete' }]) {
    expect(() => normalizeAuditEvent({ ...source, ...change })).toThrow('AUDIT_UNSAFE_EVENT');
  }
});

test('time audit accepts only civil dates and permitted settings without contract references or preview data', () => {
  const source = event();
  for (const unsafe of [
    { basisRef: 'private' }, { previewHash: 'private' }, { name: 'private' }, { calendarKind: 'civil' },
    { startMinute: -1 }, { startMinute: 1440 }, { startMinute: 1.5 }, { startMinute: null }, { version: 0 },
    { endMinute: -1 }, { endMinute: 1440 }, { endMinute: 1.5 }, { endMinute: null }, { endMinute: '120' },
    { effectiveDate: '2026-02-29' }, { effectiveDate: '2026-12-01T00:00:00Z' }, { effectiveDate: '2026-2-3' },
  ]) {
    for (const key of ['beforeValues', 'afterValues']) {
      expect(() => normalizeAuditEvent({ ...source, [key]: unsafe })).toThrow('AUDIT_UNSAFE_EVENT');
    }
  }
  for (const metadata of [{ basisRef: 'private' }, { source: 'private' }, { operationId: 'private' }, { replayed: 0 }]) {
    expect(() => normalizeAuditEvent({ ...source, metadata })).toThrow('AUDIT_UNSAFE_EVENT');
  }
  expect(normalizeAuditEvent({ ...source, metadata: { count: 0 } }).metadata).toEqual({ count: 0 });
  expect(() => normalizeAuditEvent({ ...source, module: 'organization', action: 'organization.branches.rename' })).toThrow('AUDIT_UNSAFE_EVENT');
});
