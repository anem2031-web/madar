import type { CreateLeaveType, LeavePolicy, LeaveTypeFields, UpdateLeaveType } from '../../../shared/leave-center/contracts.ts';
import { LeaveCenterFault } from './errors.ts';

function invalid(): never { throw new LeaveCenterFault('LEAVE_CENTER_INVALID_INPUT'); }
export function record(input: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const value = input as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) return invalid();
  return value;
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return invalid();
  return value.toLowerCase();
}
export function version(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 4_294_967_295) return invalid();
  return value;
}
function text(value: unknown, maximum: number, required = false, multiline = false): string {
  if (typeof value !== 'string' || value.length > maximum * 4) return invalid();
  const result = value.trim();
  if ((required && !result) || Array.from(result).length > maximum
    || (multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(result)) return invalid();
  return result;
}
function decimal(value: unknown, maximum: number, positive = false): string {
  if (typeof value !== 'string' || !/^\d{1,4}(?:\.\d{1,2})?$/.test(value)) return invalid();
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > BigInt(maximum) * 100n || (positive && cents === 0n)) return invalid();
  const major = (cents / 100n).toString(), minor = (cents % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return minor ? `${major}.${minor}` : major;
}
const policyKeys = ['schemaVersion', 'durationUnit', 'maximumDuration', 'annualEntitlementDays', 'annualEntitlementAfterFiveYearsDays',
  'balanceEffect', 'payMode', 'wageBasis', 'payPercentage', 'repeatDeductionPercentage', 'includeWorkerCosts',
  'repeatIncludeWorkerCosts', 'repetitionNotes', 'requiresEvidence', 'requiresApproval', 'notes'] as const;

/** The explicit field order is also the canonical receipt-hash representation. */
export function policyInput(input: unknown): LeavePolicy {
  const value = record(input, policyKeys);
  if (value.schemaVersion !== 1 || typeof value.durationUnit !== 'string' || !['days', 'weeks', 'months'].includes(value.durationUnit)
    || typeof value.balanceEffect !== 'string' || !['none', 'annual'].includes(value.balanceEffect)
    || typeof value.payMode !== 'string' || !['paid', 'unpaid', 'partial', 'deduction'].includes(value.payMode)
    || value.wageBasis !== 'gross' || ['includeWorkerCosts', 'repeatIncludeWorkerCosts', 'requiresEvidence', 'requiresApproval'].some(key => typeof value[key] !== 'boolean')) return invalid();
  const maximumDuration = value.maximumDuration === null ? null : decimal(value.maximumDuration, 3660, true);
  if (maximumDuration !== null && value.durationUnit !== 'days' && maximumDuration.includes('.')) return invalid();
  const annualEntitlementDays = value.annualEntitlementDays === null ? null : decimal(value.annualEntitlementDays, 3660);
  const annualEntitlementAfterFiveYearsDays = value.annualEntitlementAfterFiveYearsDays === null ? null : decimal(value.annualEntitlementAfterFiveYearsDays, 3660);
  let payPercentage: string | null = null;
  if (value.payMode === 'partial' || value.payMode === 'deduction') {
    payPercentage = decimal(value.payPercentage, value.payMode === 'partial' ? 100 : 200, true);
    if (value.payMode === 'partial' && payPercentage === '100') return invalid();
  } else if (value.payPercentage !== null) return invalid();
  const repetitionNotes = text(value.repetitionNotes, 200, false, true);
  let repeatDeductionPercentage: string | null = null;
  if (value.payMode === 'deduction') {
    repeatDeductionPercentage = value.repeatDeductionPercentage === null ? null : decimal(value.repeatDeductionPercentage, 200, true);
    if (value.repeatIncludeWorkerCosts && repeatDeductionPercentage === null) return invalid();
  } else if (value.repeatDeductionPercentage !== null || value.includeWorkerCosts || value.repeatIncludeWorkerCosts || repetitionNotes) return invalid();
  return {
    schemaVersion: 1, durationUnit: value.durationUnit as LeavePolicy['durationUnit'], maximumDuration,
    annualEntitlementDays, annualEntitlementAfterFiveYearsDays, balanceEffect: value.balanceEffect as LeavePolicy['balanceEffect'],
    payMode: value.payMode as LeavePolicy['payMode'], wageBasis: 'gross', payPercentage, repeatDeductionPercentage,
    includeWorkerCosts: value.includeWorkerCosts as boolean, repeatIncludeWorkerCosts: value.repeatIncludeWorkerCosts as boolean,
    repetitionNotes, requiresEvidence: value.requiresEvidence as boolean, requiresApproval: value.requiresApproval as boolean,
    notes: text(value.notes, 1000, false, true),
  };
}
export function fieldsInput(value: Record<string, unknown>): LeaveTypeFields {
  return { name: text(value.name, 150, true), nameEn: text(value.nameEn, 150, true), policy: policyInput(value.policy) };
}
export function listInput(input: unknown) {
  if (input === undefined) return {};
  const value = record(input, [], ['cursor']);
  return value.cursor === undefined ? {} : { cursor: identifier(value.cursor) };
}
export function detailInput(input: unknown) {
  const value = record(input, ['leaveTypeId']);
  return { leaveTypeId: identifier(value.leaveTypeId) };
}
export function createInput(input: unknown): CreateLeaveType {
  const value = record(input, ['operationId', 'name', 'nameEn', 'policy']);
  return { operationId: identifier(value.operationId), ...fieldsInput(value) };
}
export function updateInput(input: unknown): UpdateLeaveType {
  const value = record(input, ['operationId', 'leaveTypeId', 'expectedVersion', 'name', 'nameEn', 'policy']);
  return { operationId: identifier(value.operationId), leaveTypeId: identifier(value.leaveTypeId), expectedVersion: version(value.expectedVersion), ...fieldsInput(value) };
}
