import { isRequestId } from '../../../shared/errors/contracts.ts';
import type { TimeFields, TimeHistoryInput, TimeSaveInput, TimeSaveResult } from '../../../shared/time-settings/contracts.ts';
import { TimeSettingsFault } from './errors.ts';

const fieldKeys = ['calendarKind', 'inputCalendar', 'inputDate', 'startMinute', 'endMinute', 'basisRef', 'basisVerified'];
function invalid(): never { throw new TimeSettingsFault('TIME_SETTINGS_INVALID_INPUT'); }
function record(input: unknown, keys: string[], optional = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !keys.includes(key))
    || (!optional && keys.some(key => !Object.hasOwn(input, key)))) invalid();
  return input as Record<string, unknown>;
}
function revision(value: unknown, minimum = 1) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > 0xffff_ffff) invalid();
  return value;
}
export function historyInput(input: unknown): TimeHistoryInput {
  const { beforeRevision, atRevision } = record(input, ['beforeRevision', 'atRevision'], true);
  return { ...(beforeRevision !== undefined && { beforeRevision: revision(beforeRevision) }),
    ...(atRevision !== undefined && { atRevision: revision(atRevision, 0) }) };
}
export function revisionInput(input: unknown) {
  return { revision: revision(record(input, ['revision']).revision) };
}
function minute(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1440;
}
function fields({ calendarKind, inputCalendar, inputDate, startMinute, endMinute, basisRef, basisVerified }: Record<string, unknown>): TimeFields {
  if ((calendarKind !== 'gregorian' && calendarKind !== 'hijri') || (inputCalendar !== 'gregorian' && inputCalendar !== 'hijri')
      || typeof inputDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(inputDate)
      || !minute(startMinute) || !minute(endMinute)
      || typeof basisVerified !== 'boolean'
      || (basisRef !== null && (typeof basisRef !== 'string' || Array.from(basisRef).length > 160
        || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(basisRef)))
      || (calendarKind === 'hijri' && (basisRef || basisVerified))) invalid();
  const reference = basisRef && /[\p{L}\p{N}]/u.test(basisRef) ? basisRef.trim() : null;
  return { calendarKind, inputCalendar, inputDate, startMinute, endMinute, basisRef: reference, basisVerified };
}
export function previewInput(input: unknown) { return fields(record(input, fieldKeys)); }
export function saveInput(input: unknown): TimeSaveInput {
  const value = record(input, [...fieldKeys, 'expectedRevision', 'previewHash', 'supersedesId', 'operationId']);
  const { expectedRevision, previewHash, supersedesId, operationId } = value;
  if (typeof previewHash !== 'string' || !/^[0-9a-f]{64}$/.test(previewHash) || !isRequestId(operationId)
    || (supersedesId !== null && !isRequestId(supersedesId))) invalid();
  return { ...fields(value), expectedRevision: revision(expectedRevision, 0), previewHash,
    supersedesId: supersedesId?.toLowerCase() ?? null, operationId: operationId.toLowerCase() };
}
export function readSaveResult(input: unknown): TimeSaveResult {
  if (input && typeof input === 'object' && Object.keys(input).length === 3) {
    const { id, revision, changed } = input as Partial<TimeSaveResult>;
    if (isRequestId(id) && typeof revision === 'number' && Number.isInteger(revision)
      && revision >= 1 && revision <= 0xffff_ffff && changed === true) return { id, revision, changed };
  }
  throw new Error('Invalid time settings receipt.');
}
