import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, test } from 'vitest';
import { auditModules } from '../../../../shared/audit/contracts.ts';
import type { AuditEventDetail } from '../../../../shared/audit/contracts.ts';
import { employeesErrorCodes, isPublicErrorCode, messageKeyFor } from '../../../../shared/errors/contracts.ts';
import { employeeFieldKeys } from '../../../../shared/employees/fields.ts';
import { employeeMessages } from '../../../../client/src/modules/employees/locale.ts';
import { AuditDetails } from '../../../../client/src/modules/audit/AuditDetails.tsx';
import { actionLabel, auditMessages, moduleLabel, reasonLabel } from '../../../../client/src/modules/audit/locale.ts';
import { createAuthService } from '../../../modules/auth/service.ts';
import type { AuthRequest, AuthResult } from '../../../modules/auth/service.ts';
import type { AuthUser } from '../../../modules/auth/store.ts';
import { hashPassword } from '../../auth/password.ts';
import { createTechnicalLogger } from '../../errors/technical-log.ts';
import { safePublicError } from '../../errors/public-error.ts';
import { normalizeAuditEvent, AuditEventValidationError } from '../event.ts';
import { createAuditService } from '../service.ts';
import { createMemoryAuditStore } from './memory-store.ts';

function employeeEvent() {
  return { eventId: randomUUID(), occurredAt: new Date('2026-11-30T10:00:00.000Z'), actorUserId: randomUUID(), actorRoleId: randomUUID(),
    actorRoleCode: 'system_admin', module: 'employees', action: 'employees.update', entityId: randomUUID(), entityVersion: 2,
    requestId: randomUUID(), result: 'success', reasonCode: null,
    beforeValues: { branchId: randomUUID(), departmentId: randomUUID(), employmentStatus: 'active', version: 1 },
    afterValues: { branchId: randomUUID(), departmentId: randomUUID(), employmentStatus: 'inactive', version: 2 },
    metadata: { changedFields: ['fullName', 'residencyNumber', 'employmentStatus'], operationId: randomUUID(), changed: true } };
}

test('employee actions accept only safe record state and changed field names, including replay and no-change', () => {
  expect(auditModules).toContain('employees');
  const source = employeeEvent();
  expect(normalizeAuditEvent(source)).toMatchObject({ beforeValues: source.beforeValues, afterValues: source.afterValues, metadata: source.metadata });
  for (const action of ['employees.list', 'employees.detail', 'employees.create', 'employees.update', 'employees.change_status',
    'employees.create.replay', 'employees.update.replay', 'employees.change_status.replay', 'employees.update.no_change', 'employees.change_status.no_change']) {
    expect(normalizeAuditEvent({ ...source, action }).action).toBe(action);
  }
  const noChange = normalizeAuditEvent({ ...source, action: 'employees.change_status.no_change', entityVersion: 1,
    afterValues: source.beforeValues, metadata: { changed: false, changedFields: [], operationId: source.metadata.operationId } });
  expect(noChange.beforeValues).toEqual(noChange.afterValues);
  expect(noChange.metadata?.changed).toBe(false);
  expect(normalizeAuditEvent({ ...source, action: 'employees.update.replay', beforeValues: null, afterValues: null,
    metadata: { operationId: source.metadata.operationId, replayed: true } }).metadata).toEqual({ operationId: source.metadata.operationId, replayed: true });
  expect(normalizeAuditEvent({ ...source, action: 'employees.list', beforeValues: null, afterValues: null,
    metadata: { count: 25, filterTypes: ['q', 'branchId', 'departmentId', 'employmentStatus'] } }).metadata?.count).toBe(25);
});

test('employee audit refuses personal values and fields from other modules rather than dropping them', () => {
  const source = employeeEvent();
  const privateEmployeeFields = employeeFieldKeys.filter(key => !['branchId', 'departmentId', 'employmentStatus'].includes(key));
  for (const field of [...privateEmployeeFields, 'name', 'nameEn', 'residencyNumber', 'residencyExpiresOn', 'roleId', 'accountStatus', 'password', 'token', 'overrides']) {
    for (const side of ['beforeValues', 'afterValues']) {
      expect(() => normalizeAuditEvent({ ...source, [side]: { [field]: 'SYNTHETIC_PRIVATE_VALUE' } })).toThrow(AuditEventValidationError);
    }
  }
  for (const change of [
    { metadata: { changedFields: ['unknownField'] } }, { metadata: { changedFields: ['fullName', 'fullName'] } },
    { metadata: { changedFields: 'residencyNumber' } }, { metadata: { changedFields: ['residencyNumber'], value: 'SYNTHETIC_PRIVATE_VALUE' } },
    { metadata: { filterTypes: ['rawSearch'] } }, { metadata: { filterTypes: ['q', 'q'] } }, { metadata: { filterTypes: ['period'] } },
    { metadata: { source: 'unexpected_employee_source' } }, { metadata: { entityType: 'branch' } },
    { afterValues: { departmentId: 'not-a-uuid' } }, { afterValues: { employmentStatus: 'disabled' } },
    { action: 'employees.unknown' }, { module: 'organization' },
  ]) expect(() => normalizeAuditEvent({ ...source, ...change })).toThrow(AuditEventValidationError);
  const getter = Object.defineProperty({}, 'changedFields', { get() { throw new Error('Getter must not run'); } });
  expect(() => normalizeAuditEvent({ ...source, metadata: getter })).toThrow(AuditEventValidationError);
});

test('expanded changed-field names and historical identity names are readable without accepting their values', () => {
  const source = employeeEvent();
  const changedFields = [...employeeFieldKeys, 'residencyNumber', 'residencyExpiresOn'];
  expect(normalizeAuditEvent({ ...source, metadata: { changedFields } }).metadata?.changedFields).toEqual(changedFields);
  const organization = { ...source, module: 'organization', action: 'organization.branches.rename',
    beforeValues: { name: 'اسم الفرع', nameEn: null, version: 1 }, afterValues: { name: 'اسم محدث', nameEn: 'Updated name', version: 2 }, metadata: { changed: true } };
  expect(normalizeAuditEvent(organization).beforeValues?.nameEn).toBeNull();
  expect(normalizeAuditEvent(organization).afterValues?.nameEn).toBe('Updated name');
  for (const module of ['auth', 'users', 'permissions', 'numbering', 'audit', 'employees']) {
    const action = module === 'employees' ? 'employees.update' : `${module}.test`;
    expect(() => normalizeAuditEvent({ ...source, module, action, beforeValues: null, afterValues: { nameEn: 'Not permitted' }, metadata: null })).toThrow(AuditEventValidationError);
  }
});

test('new employee values and metadata do not broaden the historical module allowlists', () => {
  const legacy = { ...employeeEvent(), module: 'organization', action: 'organization.branches.rename',
    beforeValues: { name: 'Existing branch', version: 1 }, afterValues: { name: 'Renamed branch', version: 2 }, metadata: { changed: true, entityType: 'branch' } };
  expect(normalizeAuditEvent(legacy).beforeValues).toEqual(legacy.beforeValues);
  for (const extra of [{ afterValues: { departmentId: randomUUID() } }, { afterValues: { employmentStatus: 'active' } },
    { metadata: { changedFields: ['fullName'] } }, { metadata: { filterTypes: ['q'] } }]) {
    expect(() => normalizeAuditEvent({ ...legacy, ...extra })).toThrow(AuditEventValidationError);
  }
  expect(normalizeAuditEvent({ ...legacy, action: 'legacy.record.rename', metadata: { filterTypes: ['period', 'module'] } }).action).toBe('legacy.record.rename');
});

test('employee event labels, safe statuses and changed field names render in Arabic and English without raw codes', () => {
  const source = normalizeAuditEvent(employeeEvent());
  const event: AuditEventDetail = { ...source, occurredAt: '2026-11-30T10:00:00.000Z', metadata: {
    changed: true, operationId: source.metadata!.operationId, changedFields: ['fullName', 'residencyNumber', 'employmentStatus'],
  } };
  for (const language of ['ar', 'en'] as const) {
    const labels = auditMessages[language];
    expect(moduleLabel('employees', labels)).toBe(labels.moduleEmployees);
    for (const action of ['employees.list', 'employees.detail', 'employees.create', 'employees.update', 'employees.change_status',
      'employees.create.replay', 'employees.update.replay', 'employees.change_status.replay', 'employees.update.no_change', 'employees.change_status.no_change']) {
      expect(actionLabel(action, labels)).not.toBe(labels.unknownAction);
    }
    for (const reason of employeesErrorCodes) expect(reasonLabel(reason, labels)).not.toBe(labels.unknownReason);
    const html = renderToStaticMarkup(createElement(AuditDetails, { event, language, labels, disabled: false, onClose: () => {} }));
    for (const text of [labels.moduleEmployees, labels.employeesUpdate, labels.fieldDepartmentId, labels.fieldEmploymentStatus, labels.active, labels.inactive,
      labels.fieldChangedFields, employeeMessages[language].fullName, labels.fieldResidencyNumber]) expect(html).toContain(text);
    expect(html).not.toContain('employees.update'); expect(html).not.toContain('residencyNumber'); expect(html).not.toContain('SYNTHETIC_PRIVATE_VALUE');
    expect(html).toContain('dir="ltr"');
  }
});

test('employee public failures are allowlisted and technical logs retain no employee values', () => {
  const lines: string[] = []; const requestId = randomUUID();
  const log = createTechnicalLogger({ sink: line => lines.push(line) });
  log({ requestId, scope: 'employees', operation: 'request', code: 'EMPLOYEES_STORE_FAILURE',
    error: Object.assign(new Error('SYNTHETIC_PRIVATE_VALUE'), { code: 'ER_DUP_ENTRY', sql: 'SYNTHETIC_PRIVATE_SQL' }) });
  expect(JSON.parse(lines[0])).toMatchObject({ requestId, scope: 'employees', code: 'EMPLOYEES_STORE_FAILURE', category: 'transaction-conflict' });
  expect(lines[0]).not.toMatch(/SYNTHETIC_PRIVATE|ER_DUP_ENTRY|sql/);
  for (const code of employeesErrorCodes) {
    expect(isPublicErrorCode(code)).toBe(true);
    expect(safePublicError(code, requestId)).toEqual({ code, requestId, messageKey: messageKeyFor(code) });
  }
  expect(messageKeyFor('EMPLOYEES_DUPLICATE_NUMBER')).toBe('conflict');
  expect(messageKeyFor('EMPLOYEES_NOT_FOUND')).toBe('notFound');
});

let passwordHash = '';
beforeAll(async () => { passwordHash = await hashPassword('Synthetic employee audit reader password'); });
test('protected audit detail projects permitted employee values and metadata without changing legacy fields', async () => {
  const actor: AuthUser = { id: randomUUID(), username: 'AUDITREADER', passwordHash, roleId: randomUUID(), roleCode: 'system_admin', accountStatus: 'active',
    mustChangePassword: false, authVersion: 1, rolePermissions: ['audit.read'], overrides: [] };
  const source = normalizeAuditEvent(employeeEvent());
  const store = createMemoryAuditStore([actor], [source]);
  const now = () => new Date('2026-11-30T11:00:00.000Z');
  const auth = createAuthService(store, { origin: 'http://localhost:3000', secret: 'synthetic-employee-audit-secret-'.repeat(2), now });
  let request: AuthRequest = { origin: 'http://localhost:3000', peer: '127.0.0.1', requestId: randomUUID() };
  const accept = (result: AuthResult) => { request = { ...request, token: result.token ?? request.token, csrf: result.view.csrfToken }; };
  accept(await auth.session(request)); accept(await auth.login(request, { username: actor.username, password: 'Synthetic employee audit reader password' }));
  const service = createAuditService(store, auth, { now });
  const details = await service.detail(request, { eventId: source.eventId });
  expect(details.event.beforeValues).toEqual(source.beforeValues); expect(details.event.afterValues).toEqual(source.afterValues);
  expect(details.event.metadata).toEqual(source.metadata);
  expect((await service.list(request, { from: '2026-11-29T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', module: 'employees' })).events).toHaveLength(1);
  expect(JSON.stringify(details)).not.toMatch(/passwordHash|temporaryPassword|SYNTHETIC_PRIVATE_VALUE/);
});
