import { describe, expect, it } from 'vitest';
import { calculateEmployeeDailyOperatingCost, normalizeWorkerCostAmount, workerOperatingCostFields, type WorkerOperatingCostInputs } from '../../../../shared/employees/operating-costs.ts';
import { calculateLeaveWorkerDailyCost } from '../../../../shared/leave-center/worker-costs.ts';
import { emptyLeavePolicy } from '../../../../shared/leave-center/contracts.ts';

const costs = (overrides: WorkerOperatingCostInputs = {}): WorkerOperatingCostInputs => ({
  medicalInsuranceAnnualCost: '3650', endOfServiceAnnualCost: '7300', residencyAnnualCost: '365',
  housingDailyCost: '12.50', socialInsuranceDailyCost: '7.25', ...overrides,
});

describe('employee operating cost amounts', () => {
  it('keeps empty amounts unknown and explicit zero complete', () => {
    for (const empty of [null, undefined, '', '  ']) expect(normalizeWorkerCostAmount(empty)).toBeNull();
    expect(normalizeWorkerCostAmount(' 000.0 ')).toBe('0.00');
    expect(normalizeWorkerCostAmount('00012.5')).toBe('12.50');
    expect(normalizeWorkerCostAmount('9999999999.99')).toBe('9999999999.99');
  });

  it.each(['-1', '-0.00', '1.001', '1e2', 'Infinity', 'NaN', '1,000', '1.', '.50', '10000000000', 10, true, {}, '0'.repeat(33)])(
    'rejects invalid or out-of-range monetary input %j', value => {
      expect(() => normalizeWorkerCostAmount(value)).toThrow(RangeError);
    },
  );

  it('allocates only the annual amounts over 365 and adds the two daily amounts directly', () => {
    expect(calculateEmployeeDailyOperatingCost(costs())).toEqual({ status: 'complete', dailyCost: '50.75' });
  });

  it('rounds the total once rather than each annual component', () => {
    expect(calculateEmployeeDailyOperatingCost(costs({ medicalInsuranceAnnualCost: '1', endOfServiceAnnualCost: '1',
      residencyAnnualCost: '1', housingDailyCost: '0', socialInsuranceDailyCost: '0' })))
      .toEqual({ status: 'complete', dailyCost: '0.01' });
    expect(calculateEmployeeDailyOperatingCost(costs({ medicalInsuranceAnnualCost: '1.82', endOfServiceAnnualCost: '0',
      residencyAnnualCost: '0', housingDailyCost: '0', socialInsuranceDailyCost: '0' })))
      .toEqual({ status: 'complete', dailyCost: '0.00' });
    expect(calculateEmployeeDailyOperatingCost(costs({ medicalInsuranceAnnualCost: '1.83', endOfServiceAnnualCost: '0',
      residencyAnnualCost: '0', housingDailyCost: '0', socialInsuranceDailyCost: '0' })))
      .toEqual({ status: 'complete', dailyCost: '0.01' });
  });

  it('returns missing fields rather than converting them to zero', () => {
    expect(calculateEmployeeDailyOperatingCost({})).toEqual({ status: 'incomplete', missingFields: [...workerOperatingCostFields] });
    expect(calculateEmployeeDailyOperatingCost(costs({ housingDailyCost: '', residencyAnnualCost: null })))
      .toEqual({ status: 'incomplete', missingFields: ['residencyAnnualCost', 'housingDailyCost'] });
    expect(calculateEmployeeDailyOperatingCost(Object.fromEntries(workerOperatingCostFields.map(field => [field, '0']))))
      .toEqual({ status: 'complete', dailyCost: '0.00' });
  });

  it('rejects an invalid supplied amount even when another field is missing', () => {
    expect(() => calculateEmployeeDailyOperatingCost({ medicalInsuranceAnnualCost: '-1' })).toThrow(RangeError);
  });

  it('handles totals above an individual input limit without floating point loss', () => {
    const maximums = Object.fromEntries(workerOperatingCostFields.map(field => [field, '9999999999.99']));
    expect(calculateEmployeeDailyOperatingCost(maximums)).toEqual({ status: 'complete', dailyCost: '20082191780.80' });
  });
});

describe('leave policy daily worker cost preparation', () => {
  it('does not charge a paid policy or a disabled cost option', () => {
    expect(calculateLeaveWorkerDailyCost({ ...emptyLeavePolicy(), includeWorkerCosts: true }, {}, 'initial'))
      .toEqual({ status: 'excluded', dailyCost: '0.00' });
    expect(calculateLeaveWorkerDailyCost({ ...emptyLeavePolicy(), payMode: 'deduction' }, {}, 'initial'))
      .toEqual({ status: 'excluded', dailyCost: '0.00' });
  });

  it('selects initial and repeat cost flags independently and never multiplies cost by wage rate', () => {
    const policy = { ...emptyLeavePolicy(), payMode: 'deduction' as const, includeWorkerCosts: true,
      repeatIncludeWorkerCosts: false, payPercentage: '200', repeatDeductionPercentage: '200' };
    expect(calculateLeaveWorkerDailyCost(policy, costs(), 'initial')).toEqual({ status: 'complete', dailyCost: '50.75' });
    expect(calculateLeaveWorkerDailyCost(policy, costs(), 'repeat')).toEqual({ status: 'excluded', dailyCost: '0.00' });
    expect(calculateLeaveWorkerDailyCost({ ...policy, includeWorkerCosts: false, repeatIncludeWorkerCosts: true }, costs(), 'repeat'))
      .toEqual({ status: 'complete', dailyCost: '50.75' });
  });

  it('keeps an included cost incomplete until the employee inputs are supplied', () => {
    expect(calculateLeaveWorkerDailyCost({ ...emptyLeavePolicy(), payMode: 'deduction', includeWorkerCosts: true }, {}, 'initial'))
      .toEqual({ status: 'incomplete', missingFields: [...workerOperatingCostFields] });
  });
});
