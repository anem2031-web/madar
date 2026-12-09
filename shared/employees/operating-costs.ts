/** Amounts entered for one employee. The first three annual amounts are allocated over 365 days. */
export const workerOperatingCostFields = [
  'medicalInsuranceAnnualCost', 'endOfServiceAnnualCost', 'residencyAnnualCost',
  'housingDailyCost', 'socialInsuranceDailyCost',
] as const;

export type WorkerOperatingCostField = typeof workerOperatingCostFields[number];
export type WorkerOperatingCostInputs = Partial<Record<WorkerOperatingCostField, unknown>>;
export type EmployeeDailyOperatingCost =
  | { status: 'complete'; dailyCost: string }
  | { status: 'incomplete'; missingFields: WorkerOperatingCostField[] };

/** Optional DECIMAL(12,2). Empty means unknown; an explicit zero is a supplied amount. */
export function normalizeWorkerCostAmount(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new RangeError('Invalid worker operating cost amount');
  const source = value.trim();
  if (!source) return null;
  if (source.length > 32 || !/^\d+(?:\.\d{1,2})?$/.test(source)) {
    throw new RangeError('Invalid worker operating cost amount');
  }
  const [whole, fraction = ''] = source.split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  if (integer.length > 10) throw new RangeError('Worker operating cost amount is out of range');
  return `${integer}.${fraction.padEnd(2, '0')}`;
}

function toMinorUnits(amount: string): bigint {
  const [whole, fraction] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(fraction);
}

function fromMinorUnits(amount: bigint): string {
  return `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`;
}

/**
 * Preparation only, not a payroll deduction or an entitlement calculation.
 * Add the exact annual fractions and daily inputs first; round the total once,
 * half up to two decimal places, without binary floating point arithmetic.
 */
export function calculateEmployeeDailyOperatingCost(input: WorkerOperatingCostInputs): EmployeeDailyOperatingCost {
  const amounts = workerOperatingCostFields.map(field => normalizeWorkerCostAmount(input[field]));
  const missingFields = workerOperatingCostFields.filter((_, index) => amounts[index] === null);
  if (missingFields.length) return { status: 'incomplete', missingFields };

  const [medical, endOfService, residency, housing, socialInsurance] = amounts.map(amount => toMinorUnits(amount!));
  const numerator = medical + endOfService + residency + (housing + socialInsurance) * 365n;
  const roundedDailyMinorUnits = (numerator * 2n + 365n) / (365n * 2n);
  return { status: 'complete', dailyCost: fromMinorUnits(roundedDailyMinorUnits) };
}
