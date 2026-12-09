import type { LeavePolicy } from './contracts.ts';
import { calculateEmployeeDailyOperatingCost, type EmployeeDailyOperatingCost, type WorkerOperatingCostInputs } from '../employees/operating-costs.ts';

export type LeaveWorkerCost = EmployeeDailyOperatingCost | { status: 'excluded'; dailyCost: '0.00' };

/**
 * Select the cost for an explicitly supplied occurrence; this does not count
 * occurrences, approve a deduction, calculate wages, or execute payroll.
 * Wage percentages never multiply the employee's daily operating cost.
 */
export function calculateLeaveWorkerDailyCost(
  policy: Pick<LeavePolicy, 'payMode' | 'includeWorkerCosts' | 'repeatIncludeWorkerCosts'>,
  input: WorkerOperatingCostInputs,
  occurrence: 'initial' | 'repeat',
): LeaveWorkerCost {
  const included = occurrence === 'initial' ? policy.includeWorkerCosts : policy.repeatIncludeWorkerCosts;
  if (policy.payMode !== 'deduction' || !included) return { status: 'excluded', dailyCost: '0.00' };
  return calculateEmployeeDailyOperatingCost(input);
}
