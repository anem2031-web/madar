import { initialDraftKeys } from '../../../shared/employees/drafts.ts';
import { employeeFieldDefinitions, employeeFieldKeys, employeeFieldSchemaVersion } from '../../../shared/employees/fields.ts';
import { workerOperatingCostFields } from '../../../shared/employees/operating-costs.ts';
import type { EmployeeDraftFields } from '../../../shared/employees/drafts.ts';
import type { DeleteEmployeeDraftInput, DeleteEmployeeDraftReceipt, EmployeeDraftReceipt, EmployeeDraftReference, SaveEmployeeDraftInput } from '../../../shared/employees/drafts.ts';
import { EmployeesFault } from './errors.ts';
import { identifier } from './validation.ts';

function invalid(): never { throw new EmployeesFault('EMPLOYEES_INVALID_INPUT'); }
export function draftRecord(value: unknown, required: string[], optional: string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  const row = value as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(row, key)) || Object.keys(row).some(key => ![...required, ...optional].includes(key))) return invalid();
  return row;
}
export function draftVersion(value: unknown, zero = false): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= (zero ? 0 : 1) && value <= 4_294_967_295 ? value : invalid();
}
export function draftListInput(value: unknown): { cursor?: string } {
  const row = draftRecord(value ?? {}, [], ['cursor']);
  return row.cursor === undefined ? {} : { cursor: identifier(row.cursor) };
}
export function draftDetailInput(value: unknown) { return { draftId: identifier(draftRecord(value, ['draftId']).draftId) }; }
export function draftReference(value: unknown): EmployeeDraftReference {
  const row = draftRecord(value, ['draftId', 'draftVersion']);
  return { draftId: identifier(row.draftId), draftVersion: draftVersion(row.draftVersion) };
}
function initialDraft(data: Record<string,unknown>) {
  return Object.fromEntries(initialDraftKeys.filter(k=>Object.hasOwn(data,k)).map(k=>{
    const value = data[k];
    if(typeof value!=='string' || value.length > 160 || /[\u0000-\u001f\u007f]/u.test(value)) return invalid();
    return [k,value];
  }));
}
/** Expand the previous saved draft shape on read without rewriting its data. */
export function readStoredDraftFields(value: unknown): EmployeeDraftFields {
  const added = new Set<string>(workerOperatingCostFields);
  const data = draftRecord(value, employeeFieldKeys.filter(key => !added.has(key)), [...workerOperatingCostFields,...initialDraftKeys]);
  return { ...initialDraft(data), ...Object.fromEntries(employeeFieldKeys.map(key => {
    const definition = employeeFieldDefinitions[key], text = Object.hasOwn(data, key) ? data[key] : added.has(key) ? '' : undefined;
    const maximum = 'max' in definition ? definition.max : 64;
    if (typeof text !== 'string' || text.length > maximum * 2 || Array.from(text).length > maximum || /[\u0000-\u001f\u007f]/u.test(text)) return invalid();
    return [key, text];
  })) } as EmployeeDraftFields;
}
export function saveDraftInput(value: unknown): SaveEmployeeDraftInput {
  const row = draftRecord(value, ['schemaVersion', 'operationId', 'draftId', 'expectedVersion', 'employeeId', 'baseEmployeeVersion', 'step', 'fields']);
  if (row.schemaVersion !== employeeFieldSchemaVersion) throw new EmployeesFault('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
  if (typeof row.step !== 'number' || !Number.isInteger(row.step) || row.step < 0 || row.step > 2) return invalid();
  const data = draftRecord(row.fields, [...employeeFieldKeys], [...initialDraftKeys]);
  const fields = Object.fromEntries(employeeFieldKeys.map(key => {
    const definition = employeeFieldDefinitions[key], text = data[key], maximum = 'max' in definition ? definition.max : 64;
    // A draft may contain an incomplete date, email or number; final submission uses full business validation.
    if (typeof text !== 'string' || text.length > maximum * 2 || Array.from(text).length > maximum || /[\u0000-\u001f\u007f]/u.test(text)) return invalid();
    return [key, text];
  })) as SaveEmployeeDraftInput['fields'];
  const employeeId = row.employeeId === null ? null : identifier(row.employeeId);
  if ((employeeId === null) !== (row.baseEmployeeVersion === null)) return invalid();
  return { schemaVersion: employeeFieldSchemaVersion, operationId: identifier(row.operationId), draftId: identifier(row.draftId),
    expectedVersion: draftVersion(row.expectedVersion, true), employeeId,
    baseEmployeeVersion: employeeId ? draftVersion(row.baseEmployeeVersion) : null, step: row.step, fields: { ...fields, ...initialDraft(data) } };
}
export function readDraftReceipt(value: unknown): EmployeeDraftReceipt {
  const row = draftRecord(value, ['draftId', 'version']);
  return { draftId: identifier(row.draftId), version: draftVersion(row.version) };
}
function draftKind(value: unknown): 'create' | 'update' { return value === 'create' || value === 'update' ? value : invalid(); }
export function deleteDraftInput(value: unknown): DeleteEmployeeDraftInput {
  const row = draftRecord(value, ['schemaVersion', 'operationId', 'draftId', 'expectedVersion', 'kind']);
  if (row.schemaVersion !== employeeFieldSchemaVersion) throw new EmployeesFault('EMPLOYEES_CLIENT_UPDATE_REQUIRED');
  return { schemaVersion: employeeFieldSchemaVersion, operationId: identifier(row.operationId), draftId: identifier(row.draftId),
    expectedVersion: draftVersion(row.expectedVersion), kind: draftKind(row.kind) };
}
export function readDeleteDraftReceipt(value: unknown): DeleteEmployeeDraftReceipt {
  const row = draftRecord(value, ['draftId', 'version', 'kind', 'deleted']);
  if (row.deleted !== true) return invalid();
  return { draftId: identifier(row.draftId), version: draftVersion(row.version), kind: draftKind(row.kind), deleted: true };
}
