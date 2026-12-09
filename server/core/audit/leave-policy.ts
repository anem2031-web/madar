import type { LeavePolicy } from '../../../shared/leave-center/contracts.ts';

// Audit persistence is a second, module-scoped allow-list; do not allow arbitrary JSON or secrets.
export function safeLeavePolicy(input: unknown, invalid: () => never): LeavePolicy {
  const keys: readonly (keyof LeavePolicy)[] = ['schemaVersion', 'durationUnit', 'maximumDuration', 'annualEntitlementDays',
    'annualEntitlementAfterFiveYearsDays', 'balanceEffect', 'payMode', 'wageBasis', 'payPercentage', 'repeatDeductionPercentage',
    'includeWorkerCosts', 'repeatIncludeWorkerCosts', 'repetitionNotes', 'requiresEvidence', 'requiresApproval', 'notes'];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))
    || Reflect.ownKeys(input).length !== keys.length
    || Reflect.ownKeys(input).some(key => typeof key !== 'string' || !keys.includes(key as keyof LeavePolicy)
      || !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, 'value'))) return invalid();
  const row = input as Record<string, unknown>;
  if (row.schemaVersion !== 1 || row.wageBasis !== 'gross'
    || typeof row.durationUnit !== 'string' || !['days', 'weeks', 'months'].includes(row.durationUnit)
    || typeof row.balanceEffect !== 'string' || !['none', 'annual'].includes(row.balanceEffect)
    || typeof row.payMode !== 'string' || !['paid', 'unpaid', 'partial', 'deduction'].includes(row.payMode)) return invalid();
  for (const key of ['includeWorkerCosts', 'repeatIncludeWorkerCosts', 'requiresEvidence', 'requiresApproval']) {
    if (typeof row[key] !== 'boolean') return invalid();
  }
  for (const [key, max] of [['maximumDuration', 3660], ['annualEntitlementDays', 3660],
    ['annualEntitlementAfterFiveYearsDays', 3660], ['payPercentage', 200], ['repeatDeductionPercentage', 200]] as const) {
    const value = row[key];
    if (value === null) continue;
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,3})(?:\.\d?[1-9])?$/.test(value) || Number(value) > max) return invalid();
  }
  if (row.maximumDuration !== null && (Number(row.maximumDuration) <= 0
    || (row.durationUnit !== 'days' && !Number.isInteger(Number(row.maximumDuration))))) return invalid();
  if (row.payMode === 'partial' && (row.payPercentage === null || Number(row.payPercentage) <= 0 || Number(row.payPercentage) >= 100)) return invalid();
  if (row.payMode === 'deduction') {
    if (row.payPercentage === null || Number(row.payPercentage) <= 0
      || (row.repeatDeductionPercentage !== null && Number(row.repeatDeductionPercentage) <= 0)
      || (row.repeatIncludeWorkerCosts && row.repeatDeductionPercentage === null)) return invalid();
  } else if (row.repeatDeductionPercentage !== null || row.includeWorkerCosts || row.repeatIncludeWorkerCosts || row.repetitionNotes) return invalid();
  if ((row.payMode === 'paid' || row.payMode === 'unpaid') && row.payPercentage !== null) return invalid();
  for (const [key, max] of [['repetitionNotes', 200], ['notes', 1000]] as const) {
    const value = row[key];
    if (typeof value !== 'string' || value.length > max * 4 || Array.from(value).length > max
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return invalid();
  }
  return Object.fromEntries(keys.map(key => [key, row[key]])) as LeavePolicy;
}
