import type { AuditEmployeeFieldName, AuditValues } from '../../../shared/audit/contracts.ts';
import { employeeFieldKeys } from '../../../shared/employees/fields.ts';
import { safeLeavePolicy } from './leave-policy.ts';
import { isIP } from 'node:net';
import { activityActions, durationLimit, isControl, isPageId, sessionPattern, type Trace } from '../../../shared/audit/activity.ts';

export type { AuditValues };
export type AuditMetadata = Partial<{
  trace: Trace;
  count: number; changed: boolean; entityType: 'branch' | 'department'; filterTypes: string[];
  source: string; revokedSessions: number;
  operationId: string; replayed: boolean; changedFields: AuditEmployeeFieldName[];
}>;
export type NormalizedAuditEvent = {
  eventId: string; occurredAt: string; actorUserId: string | null; actorRoleId: string | null; actorRoleCode: string | null;
  module: string; action: string; entityId: string | null; entityVersion: number | null; requestId: string;
  result: 'success' | 'denied' | 'failed'; reasonCode: string | null;
  beforeValues: AuditValues | null; afterValues: AuditValues | null; metadata: AuditMetadata | null;
};

export class AuditEventValidationError extends Error {
  constructor() { super('AUDIT_UNSAFE_EVENT'); this.name = 'AuditEventValidationError'; }
}
export const auditEventMaximumBytes = 16 * 1024;
const maximumUnsignedInt = 4_294_967_295;
const eventKeys = ['eventId', 'occurredAt', 'actorUserId', 'actorRoleId', 'actorRoleCode', 'module', 'action',
  'entityId', 'entityVersion', 'requestId', 'result', 'reasonCode', 'beforeValues', 'afterValues', 'metadata'];
const valueKeys = ['roleId', 'accountStatus', 'mustChangePassword', 'authVersion', 'name', 'branchId', 'version',
  'code', 'prefix', 'format', 'paddingWidth', 'resetPolicy', 'enabled', 'overrides'];
const organizationValueKeys = [...valueKeys, 'nameEn'];
const leaveValueKeys = ['name', 'nameEn', 'state', 'policy', 'version'];
const leaveActions = new Set(['leave_center.list', 'leave_center.detail', 'leave_center.create', 'leave_center.update', 'leave_center.create.replay', 'leave_center.update.replay']);
const configActions = new Set(['ops_settings','ops_choices','ops_wages','ops_cases','ops_money','ops_configure','ops_salary','ops_file','ops_approve','ops_reject','ops_return','ops_withdraw','ops_resubmit','ops_extend','ops_reviewmoney','ops_approvemoney',
  'staff_read','staff_create','staff_decide','workspace','favorites','publish','inbox','file_upload','file_view','file_download','read','search','preview','link','prepare','activate','cancel','routing','holiday','exception','replay','balance','estimate','agreement','consent','posting','referral','requests','submit','approve','reject','return','resubmit','withdraw'].map(key=>'leave_config.'+key));
const timeActions = new Set(['time_settings.current', 'time_settings.history', 'time_settings.detail', 'time_settings.preview',
  'time_settings.save', 'time_settings.correct', 'time_settings.save.replay']);
const timeValueKeys = ['calendarKind', 'startMinute', 'endMinute', 'effectiveDate', 'version'];
const timeMetadataKeys = ['count', 'operationId', 'replayed'];
const metadataKeys = ['count', 'changed', 'entityType', 'filterTypes', 'source', 'revokedSessions', 'operationId', 'replayed'];
const filterTypes = new Set(['period', 'actorUserId', 'module', 'result']);
const employeeValueKeys = ['branchId', 'departmentId', 'employmentStatus', 'version'];
const employeeMetadataKeys = ['count', 'changed', 'filterTypes', 'operationId', 'replayed', 'changedFields'];
const employeeFilterTypes = new Set(['q', 'branchId', 'departmentId', 'employmentStatus']);
const employeeFieldNames: readonly AuditEmployeeFieldName[] = [...employeeFieldKeys, 'residencyNumber', 'residencyExpiresOn'];
const employeeActions = new Set(['employees.leave.preview', 'employees.leave.save', 'employees.leave.save.replay', 'employees.drafts.delete', 'employees.drafts.delete.replay', 'employees.drafts.complete', 'employees.drafts.list', 'employees.drafts.open', 'employees.drafts.save', 'employees.drafts.save.replay', 'employees.list', 'employees.detail', 'employees.create', 'employees.update', 'employees.change_status',
  'employees.create.replay', 'employees.update.replay', 'employees.change_status.replay', 'employees.update.no_change', 'employees.change_status.no_change']);

function invalid(): never { throw new AuditEventValidationError(); }
function object(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !keys.includes(key)
    || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'))) return invalid();
  return value as Record<string, unknown>;
}
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return invalid();
  return value;
}
function safeCode(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || value.length > maximum || !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)) return invalid();
  return value;
}
function integer(value: unknown, minimum = 0, maximum = maximumUnsignedInt): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) return invalid();
  return value;
}
function boolean(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid(); }
function text(value: unknown, maximum: number, ascii = false): string {
  if (typeof value !== 'string' || !value || value.length > maximum * 4 || Array.from(value).length > maximum
    || /[\u0000-\u001f\u007f]/.test(value) || (ascii && !/^[\x20-\x7e]+$/.test(value))) return invalid();
  return value;
}
function timestamp(value: unknown): string {
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value)) date = new Date(value.replace(' ', 'T') + 'Z');
  else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) date = new Date(value);
  else return invalid();
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1000 || date.getUTCFullYear() > 9999) return invalid();
  if (typeof value === 'string' && date.toISOString().slice(0, 19) !== value.replace(' ', 'T').slice(0, 19)) return invalid();
  return date.toISOString().slice(0, 23).replace('T', ' ');
}
function values(input: unknown, module: string): AuditValues | null {
  if (input === null || input === undefined) return null;
  if (module === 'leave_config') {
    const row = object(input, ['version']);
    return { version: integer(row.version, 1) };
  }
  if (module === 'time_settings') {
    // A basis reference belongs only to the time version, never to the audit trail.
    const row = object(input, timeValueKeys);
    const result: AuditValues = {};
    if (Object.hasOwn(row, 'calendarKind')) result.calendarKind = row.calendarKind === 'gregorian' || row.calendarKind === 'hijri' ? row.calendarKind : invalid();
    if (Object.hasOwn(row, 'startMinute')) result.startMinute = integer(row.startMinute, 0, 1439);
    if (Object.hasOwn(row, 'endMinute')) result.endMinute = integer(row.endMinute, 0, 1439);
    if (Object.hasOwn(row, 'version')) result.version = integer(row.version, 1);
    if (Object.hasOwn(row, 'effectiveDate')) {
      if (typeof row.effectiveDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.effectiveDate)) return invalid();
      result.effectiveDate = timestamp(row.effectiveDate + 'T00:00:00Z').slice(0, 10);
    }
    return result;
  }
  const value = object(input, module === 'leave_center' ? leaveValueKeys : module === 'employees' ? employeeValueKeys : module === 'organization' ? organizationValueKeys : valueKeys);
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === null) { result[key] = null; continue; }
    if (key === 'roleId' || key === 'branchId' || key === 'departmentId') result[key] = uuid(entry);
    else if (key === 'accountStatus') result[key] = entry === 'active' || entry === 'disabled' ? entry : invalid();
    else if (key === 'employmentStatus') result[key] = entry === 'active' || entry === 'inactive' ? entry : invalid();
    else if (key === 'mustChangePassword' || key === 'enabled') result[key] = boolean(entry);
    else if (key === 'authVersion' || key === 'version') result[key] = integer(entry, 1);
    else if (key === 'name' || key === 'nameEn') result[key] = text(entry, 150);
    else if (key === 'code') result[key] = text(entry, 64, true);
    else if (key === 'prefix') result[key] = text(entry, 16, true);
    else if (key === 'format') result[key] = text(entry, 100);
    else if (key === 'paddingWidth') result[key] = integer(entry, 1, 255);
    else if (key === 'resetPolicy') result[key] = entry === 'annual' || entry === 'continuous' ? entry : invalid();
    else if (key === 'state') result[key] = entry === 'draft' ? entry : invalid();
    else if (key === 'policy') result[key] = safeLeavePolicy(entry, invalid);
    else if (key === 'overrides') {
      if (!Array.isArray(entry) || entry.length > 128) return invalid();
      const seen = new Set<string>();
      result[key] = entry.map(item => {
        const override = object(item, ['permissionCode', 'effect']);
        const permissionCode = safeCode(override.permissionCode, 96);
        if (seen.has(permissionCode)
          || (override.effect !== 'grant' && override.effect !== 'deny')) return invalid();
        seen.add(permissionCode);
        return { permissionCode, effect: override.effect };
      });
    }
  }
  return result as AuditValues;
}
export function readTrace(value: unknown): Trace {
  const row = object(value, ['page', 'session', 'control', 'ip', 'device', 'browser', 'durationMs', 'reference']);
  if (row.page !== undefined && !isPageId(row.page)) return invalid();
  if (row.control !== undefined && !isControl(row.control)) return invalid();
  if (row.ip !== undefined && (typeof row.ip !== 'string' || row.ip.length > 45 || row.ip.includes('%') || !isIP(row.ip))) return invalid();
  if (row.session !== undefined && (typeof row.session !== 'string' || !sessionPattern.test(row.session))) return invalid();
  if (row.device !== undefined && !['Android','iOS','Desktop','Other'].some(v => v === row.device)) return invalid();
  if (row.browser !== undefined && !['Edge','Firefox','Safari','Chrome','Other'].some(v => v === row.browser)) return invalid();
  if (row.durationMs !== undefined) integer(row.durationMs, 0, durationLimit);
  if (row.reference !== undefined) uuid(row.reference);
  return { ...row } as Trace;
}
function metadata(input: unknown, module: string): AuditMetadata | null {
  if (input === null || input === undefined) return null;
  const keys = module === 'activity' ? [] : module === 'time_settings' || module === 'leave_config' ? timeMetadataKeys : module === 'employees' ? employeeMetadataKeys : metadataKeys;
  const value = object(input, [...keys, 'trace']);
  const result: AuditMetadata = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'trace') result.trace = readTrace(entry);
    else if (key === 'count' || key === 'revokedSessions') result[key] = integer(entry);
    else if (key === 'changed') result.changed = boolean(entry);
    else if (key === 'replayed') result.replayed = boolean(entry);
    else if (key === 'operationId') result.operationId = uuid(entry);
    else if (key === 'entityType') result.entityType = entry === 'branch' || entry === 'department' ? entry : invalid();
    else if (key === 'source') result.source = typeof entry === 'string' && /^[a-z][a-z0-9_.-]{0,63}$/.test(entry) ? entry : invalid();
    else if (key === 'filterTypes') {
      const allowed = module === 'employees' ? employeeFilterTypes : filterTypes;
      if (!Array.isArray(entry) || entry.length > allowed.size || new Set(entry).size !== entry.length
        || entry.some(item => typeof item !== 'string' || !allowed.has(item))) return invalid();
      result.filterTypes = entry as string[];
    } else if (key === 'changedFields') {
      if (!Array.isArray(entry) || entry.length > employeeFieldNames.length || new Set(entry).size !== entry.length
        || entry.some(item => typeof item !== 'string' || !(employeeFieldNames as readonly string[]).includes(item))) return invalid();
      result.changedFields = entry as AuditEmployeeFieldName[];
    }
  }
  return result;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

/** Validate before persistence and delivery. Never silently discard unexpected or secret-bearing fields. */
export function normalizeAuditEvent(input: unknown): NormalizedAuditEvent {
  const value = object(input, eventKeys);
  const module = safeCode(value.module, 64);
  const action = safeCode(value.action, 96);
  if (module === 'payroll' ? !['payroll.list','payroll.open','payroll.preview','payroll.configure','payroll.save','payroll.submit','payroll.review','payroll.return','payroll.approve','payroll.withdraw','payroll.beginMatching','payroll.record','payroll.confirm','payroll.recordReturn','payroll.reconcile','payroll.close','payroll.slip','payroll.print','payroll.download'].includes(action) : action.startsWith('payroll.')) return invalid();
  if (module === 'activity' ? !activityActions.includes(action) : action.startsWith('activity.')) return invalid();
  if (module === 'employees' ? !employeeActions.has(action) : action.startsWith('employees.')) return invalid();
  if (module === 'leave_center' ? !leaveActions.has(action) : action.startsWith('leave_center.')) return invalid();
  if (module === 'leave_config' ? !configActions.has(action) : action.startsWith('leave_config.')) return invalid();
  if (module === 'time_settings' ? !timeActions.has(action) : action.startsWith('time_settings.')) return invalid();
  const event: NormalizedAuditEvent = {
    eventId: uuid(value.eventId), occurredAt: timestamp(value.occurredAt),
    actorUserId: value.actorUserId == null ? null : uuid(value.actorUserId), actorRoleId: value.actorRoleId == null ? null : uuid(value.actorRoleId),
    actorRoleCode: value.actorRoleCode == null ? null : safeCode(value.actorRoleCode, 64),
    module, action, entityId: value.entityId == null ? null : uuid(value.entityId),
    entityVersion: value.entityVersion == null ? null : integer(value.entityVersion, 1), requestId: uuid(value.requestId),
    result: value.result === 'success' || value.result === 'denied' || value.result === 'failed' ? value.result : invalid(),
    reasonCode: value.reasonCode == null ? null : safeCode(value.reasonCode, 96), beforeValues: values(value.beforeValues, module),
    afterValues: values(value.afterValues, module), metadata: metadata(value.metadata, module),
  };
  if (Buffer.byteLength(JSON.stringify(event), 'utf8') > auditEventMaximumBytes) return invalid();
  return event;
}
export function canonicalAuditEvent(input: unknown): string { return JSON.stringify(canonical(normalizeAuditEvent(input))); }
export function auditEventsEqual(left: unknown, right: unknown): boolean { return canonicalAuditEvent(left) === canonicalAuditEvent(right); }
